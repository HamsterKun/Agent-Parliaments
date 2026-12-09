import type { MemberConfig, MemberVote, ParliamentMessage, ParliamentPhase, ParliamentSession } from '../../shared/types';
import {
  DEFAULT_RED_TEAM_KEYWORDS,
  type ApprovalRule, type HumanGateDecision, type WorkflowEdge, type WorkflowNode,
  type WorkflowPreset, type WorkflowSourceHandle,
} from '../../shared/workflow';
import { parseModeratorDecision } from './parser';
import { t } from '../../shared/i18n';
import {
  blindDraftStagePrompt, customStagePrompt, debateBluePrompt, debateRedPrompt, expandWorkflowPrompt,
  finalizeStagePrompt, moderatorSynthesizeStagePrompt, peerCritiqueStagePrompt, roundRobinPrompt, voteStagePrompt,
} from './prompts';

interface WorkflowExecution {
  checkpoint(): Promise<void>;
  enter(node: WorkflowNode, phase?: ParliamentPhase): void;
  brief(): void;
  turn(member: MemberConfig, phase: ParliamentPhase, prompt: string): Promise<ParliamentMessage>;
  vote(members: MemberConfig[], prompt: string): Promise<MemberVote[]>;
  humanGate(node: WorkflowNode): Promise<HumanGateDecision>;
  updateDeliverable(markdown: string | undefined, memberId: string): void;
}

function matchMembers(members: MemberConfig[], keywords: string): MemberConfig[] {
  const terms = keywords.toLowerCase().split(',').map(term => term.trim()).filter(Boolean);
  return members.filter(member => terms.some(term =>
    member.role.toLowerCase().includes(term) || member.displayName.toLowerCase().includes(term)));
}

export function ensureDeliverableFromMessages(session: ParliamentSession, messages: ParliamentMessage[]): string {
  const drafts = messages.filter(message => !message.error && message.content.trim())
    .map(message => `## ${message.senderName}\n\n${message.content.trim()}`);
  return [`# ${session.title}`, session.topic, ...drafts].join('\n\n');
}

function passes(votes: MemberVote[], rule: ApprovalRule): boolean {
  const approvals = votes.filter(vote => vote.verdict === 'approve');
  if (rule === 'majority') return approvals.length > votes.length / 2;
  if (rule === 'supermajority') return votes.length > 0 && approvals.length * 3 >= votes.length * 2;
  return votes.length > 0 && votes.every(vote => vote.verdict === 'approve' && !vote.blockingObjections.length);
}

const phases = {
  start: 'briefing', blind_draft: 'blind_draft', round_robin: 'critique_refine', peer_critique: 'critique_refine',
  adversarial_debate: 'critique_refine', custom_stage: 'critique_refine', moderator_synthesize: 'critique_refine',
  consensus_vote: 'consensus_gate', human_gate: undefined, finalize: 'finalizing',
} as const satisfies Record<WorkflowNode['type'], ParliamentPhase | undefined>;

export class WorkflowRunner {
  private lastStageMessages: ParliamentMessage[] = [];
  private lastCollaborationMessages: ParliamentMessage[] = [];
  private fallbackMarkdown?: string;
  private gateApproved = false;
  private readonly voters: MemberConfig[];

  constructor(
    private readonly session: ParliamentSession,
    private readonly preset: WorkflowPreset,
    private readonly moderator: MemberConfig,
    private readonly execution: WorkflowExecution,
  ) {
    this.voters = session.members.filter(member => !member.isModerator);
  }

  async run(): Promise<{ summary: string; stopReason: string }> {
    const { session, preset, execution } = this;
    const visited = new Set<string>();
    const traversals = new Map<string, number>();
    const outgoing = new Map<string, WorkflowEdge[]>();
    for (const edge of preset.edges) {
      const links = outgoing.get(edge.source) ?? [];
      links.push(edge);
      outgoing.set(edge.source, links);
    }
    const nodes = new Map(preset.nodes.map(node => [node.id, node]));
    const stepLimit = Math.max(20, session.maxRounds * 8);
    let node = preset.nodes.find(node => node.type === 'start');
    session.currentRound = 1;

    for (let step = 0; node && step < stepLimit; step++) {
      await execution.checkpoint();
      visited.add(node.id);
      execution.enter(node, phases[node.type]);
      if (node.type === 'finalize') {
        return { summary: await this.finalize(node), stopReason: this.gateApproved ? 'consensus' : 'workflow_completed' };
      }

      const handle = await this.execute(node);
      await execution.checkpoint();
      const links = outgoing.get(node.id) ?? [];
      const edge = handle === 'default'
        ? links.find(link => (link.sourceHandle ?? 'default') === 'default') ?? links[0]
        : links.find(link => link.sourceHandle === handle);
      if (!edge) {
        this.ensureCandidate();
        return { summary: t('workflow.run.noNextNode'), stopReason: 'workflow_completed' };
      }

      // Count loop edges separately from their first forward pass.
      const loop = visited.has(edge.target);
      if (loop) {
        const count = traversals.get(edge.id) ?? 0;
        if (count >= (edge.maxTraversals ?? session.maxRounds)) break;
        traversals.set(edge.id, count + 1);
        session.currentRound++;
      }
      node = nodes.get(edge.target);
    }

    this.ensureCandidate();
    return { summary: t('workflow.run.limitReached'), stopReason: 'max_rounds' };
  }

  private participants(node: WorkflowNode): MemberConfig[] {
    switch (node.config.participants) {
      case 'all': return this.session.members;
      case 'moderator': return [this.moderator];
      case 'role_match': {
        const matched = matchMembers(this.session.members, node.config.roleKeyword ?? '');
        return matched.length ? matched : this.voters;
      }
      default: return this.voters;
    }
  }

  private async speak(members: MemberConfig[], phase: ParliamentPhase, prompt: string, sequential: boolean): Promise<ParliamentMessage[]> {
    const { execution } = this;
    if (!sequential) return Promise.all(members.map(member => execution.turn(member, phase, prompt)));
    const messages: ParliamentMessage[] = [];
    for (const member of members) messages.push(await execution.turn(member, phase, prompt));
    return messages;
  }

  private async collaborate(node: WorkflowNode): Promise<ParliamentMessage[]> {
    const { session, execution, moderator, lastStageMessages: last } = this;
    const { config } = node;
    const custom = expandWorkflowPrompt(config.promptTemplate, session, last);
    const sequential = config.executionMode === 'sequential';
    switch (node.type) {
      case 'blind_draft':
        return this.speak(this.participants(node), 'blind_draft', blindDraftStagePrompt(session, last, custom), sequential);
      case 'peer_critique':
        return this.speak(this.participants(node), 'critique_refine', peerCritiqueStagePrompt(session, last, { ...config, promptTemplate: custom }), sequential);
      case 'round_robin': {
        const messages: ParliamentMessage[] = [];
        for (const member of this.participants(node)) {
          messages.push(await execution.turn(member, 'critique_refine', roundRobinPrompt(session, messages, last, custom)));
        }
        return messages;
      }
      case 'adversarial_debate':
        return this.debate(node, custom);
      case 'custom_stage':
        return this.speak(this.participants(node), 'critique_refine', customStagePrompt(session, last, node), sequential);
      case 'moderator_synthesize':
        return [await execution.turn(moderator, 'critique_refine', moderatorSynthesizeStagePrompt(session, last, custom, config.updateDeliverable))];
      default:
        throw new Error(t('error.workflow.nodeCannotSpeak', { label: node.label }));
    }
  }

  private async debate(node: WorkflowNode, custom?: string): Promise<ParliamentMessage[]> {
    const { session, lastStageMessages: last } = this;
    const red = matchMembers(this.voters, node.config.redTeamKeyword?.trim() || node.config.roleKeyword?.trim() || DEFAULT_RED_TEAM_KEYWORDS);
    if (!red.length && this.voters.length) red.push(this.voters[this.voters.length - 1]);
    const blue = this.voters.filter(member => !red.includes(member));
    if (!blue.length) blue.push(this.moderator);

    const messages: ParliamentMessage[] = [];
    for (let exchange = 0; exchange < (node.config.debateExchanges ?? 1); exchange++) {
      const challenges = await this.speak(red, 'critique_refine', debateRedPrompt(session, last, messages, custom), false);
      const replies = await this.speak(blue, 'critique_refine', debateBluePrompt(session, challenges, last, custom), false);
      messages.push(...challenges, ...replies);
    }
    return messages;
  }

  private async execute(node: WorkflowNode): Promise<WorkflowSourceHandle> {
    const { session, execution } = this;
    switch (node.type) {
      case 'start':
        execution.brief();
        return 'default';
      case 'consensus_vote': {
        const markdown = this.ensureCandidate();
        const rule = node.config.approvalRule ?? 'unanimous';
        const start = session.messages.length;
        const votes = await execution.vote(this.voters, voteStagePrompt(session, markdown, rule));
        this.lastStageMessages = session.messages.slice(start).filter(message => message.vote);
        this.gateApproved = passes(votes, rule);
        return this.gateApproved ? 'approved' : 'rejected';
      }
      case 'human_gate':
        this.ensureCandidate();
        this.gateApproved = await execution.humanGate(node) === 'approve';
        return this.gateApproved ? 'approved' : 'rejected';
      default: {
        const messages = await this.collaborate(node);
        await execution.checkpoint();
        if (messages.length) this.lastStageMessages = messages;
        if (messages.some(message => !message.error && message.content.trim())) this.lastCollaborationMessages = messages;
        if (node.config.updateDeliverable ?? node.type === 'moderator_synthesize') {
          for (const message of messages) {
            const draft = message.error ? undefined : parseModeratorDecision(message.content)?.deliverableMarkdown;
            if (!draft?.trim()) continue;
            this.fallbackMarkdown = undefined;
            execution.updateDeliverable(draft, message.memberId ?? this.moderator.id);
            break;
          }
        }
        return 'default';
      }
    }
  }

  private ensureCandidate(): string {
    const { session } = this;
    const current = session.deliverable?.markdown;
    if (current && current !== this.fallbackMarkdown) return current;
    const markdown = ensureDeliverableFromMessages(session, this.lastCollaborationMessages);
    this.fallbackMarkdown = markdown;
    this.execution.updateDeliverable(markdown, this.moderator.id);
    return markdown;
  }

  private async finalize(node: WorkflowNode): Promise<string> {
    this.ensureCandidate();
    if (node.config.runModeratorSignoff !== false) {
      const message = await this.execution.turn(this.moderator, 'finalizing', finalizeStagePrompt(this.session, this.lastStageMessages));
      await this.execution.checkpoint();
      const decision = message.error ? null : parseModeratorDecision(message.content);
      if (decision) {
        this.execution.updateDeliverable(decision.deliverableMarkdown, this.moderator.id);
        return decision.finalReason?.trim() || decision.summary;
      }
    }
    return t('workflow.run.completed');
  }
}
