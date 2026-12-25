import type { FloorMarker, MemberConfig, MemberVote, ParliamentMessage, ParliamentPhase, ParliamentSession } from '../../shared/types';
import { stripProtocolBlocks } from '../../shared/protocol-text';
import {
  DEFAULT_RED_TEAM_KEYWORDS, FREE_DISCUSSION_DEFAULT_MAX_PASSES,
  type ApprovalRule, type HumanGateDecision, type WorkflowEdge, type WorkflowNode,
  type WorkflowPreset, type WorkflowSourceHandle,
} from '../../shared/workflow';
import { parseFloorTurn, parseModeratorDecision } from './parser';
import { t } from '../../shared/i18n';
import { canEditWorkspace, codePartOf } from '../../shared/code-seats';
import {
  advanceVotePrompt, blindDraftStagePrompt, customStagePrompt, freeDiscussionPrompt, type OpenFloorState, debateBluePrompt, debateRedPrompt, expandWorkflowPrompt,
  finalizeStagePrompt, implementStagePrompt, moderatorSynthesizeStagePrompt, peerCritiqueStagePrompt, roundRobinPrompt, voteStagePrompt, type CodeTeam, type ProtocolKind,
} from './prompts';

interface WorkflowExecution {
  checkpoint(): Promise<void>;
  /** Before each step: refresh what its prompts know of the workspace (code sessions) */
  prepare?(): Promise<void>;
  /** Code sessions: run the project's checks and post the result */
  runChecks?(node: WorkflowNode): Promise<{ passed: boolean; message: ParliamentMessage }>;
  enter(node: WorkflowNode, phase?: ParliamentPhase): void;
  brief(): void;
  /** `protocol`: the block this turn must end with; a reply without it is asked for the block once */
  turn(member: MemberConfig, phase: ParliamentPhase, prompt: string, protocol?: ProtocolKind): Promise<ParliamentMessage>;
  vote(members: MemberConfig[], prompt: string, kind?: MemberVote['kind']): Promise<MemberVote[]>;
  /** Attach open-floor bookkeeping to a finished message and republish it */
  annotate(message: ParliamentMessage, floor: FloorMarker): void;
  /** Post the memo that closes an open floor */
  floorMemo(content: string, floor: FloorMarker): ParliamentMessage;
  /** Drop these members' harness sessions, so what was said in a stage does not linger in their context */
  resetContext(members: MemberConfig[]): Promise<void>;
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
  start: 'briefing', blind_draft: 'blind_draft', round_robin: 'critique_refine', free_discussion: 'critique_refine', peer_critique: 'critique_refine',
  adversarial_debate: 'critique_refine', custom_stage: 'critique_refine', moderator_synthesize: 'critique_refine',
  consensus_vote: 'consensus_gate', advance_vote: 'consensus_gate', human_gate: undefined, finalize: 'finalizing',
  implement: 'critique_refine', run_checks: 'critique_refine',
} as const satisfies Record<WorkflowNode['type'], ParliamentPhase | undefined>;

export class WorkflowRunner {
  private lastStageMessages: ParliamentMessage[] = [];
  private lastCollaborationMessages: ParliamentMessage[] = [];
  private fallbackMarkdown?: string;
  private gateApproved = false;

  constructor(
    private readonly session: ParliamentSession,
    private readonly preset: WorkflowPreset,
    private readonly initialModerator: MemberConfig,
    private readonly execution: WorkflowExecution,
  ) {}

  /** Read from the seats every time: members can be removed, added or edited while the run is paused */
  private get moderator(): MemberConfig {
    return this.session.members.find(member => member.id === this.session.moderatorId) ?? this.initialModerator;
  }

  private get voters(): MemberConfig[] {
    return this.session.members.filter(member => member.id !== this.moderator.id);
  }

  /** Drops turns that never happened: a seat removed during a pause returns a placeholder kept out of the transcript */
  private spoken(messages: ParliamentMessage[]): ParliamentMessage[] {
    return messages.filter(message => this.session.messages.includes(message));
  }

  async run(): Promise<{ summary: string; stopReason: string }> {
    const { session, preset, execution } = this;
    const visited = new Set<string>();
    // Steps run in the current round: coming back to one of them starts the next round, once per pass however
    // many steps that pass repeats
    let roundSteps = new Set<string>();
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
      roundSteps.add(node.id);
      execution.enter(node, phases[node.type]);
      if (node.type !== 'start') await execution.prepare?.();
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
      if (visited.has(edge.target)) {
        const count = traversals.get(edge.id) ?? 0;
        if (count >= (edge.maxTraversals ?? session.maxRounds)) break;
        traversals.set(edge.id, count + 1);
      }
      if (roundSteps.has(edge.target)) {
        session.currentRound++;
        roundSteps = new Set();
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
      // With none of the kind, every voter takes it
      case 'writers': {
        const writers = this.voters.filter(member => this.writes(member));
        return writers.length ? writers : this.voters;
      }
      // Except that developers never review their own code: without a reviewer, the architect does it
      case 'reviewers': {
        const reviewers = this.voters.filter(member => !this.writes(member));
        if (reviewers.length) return reviewers;
        return this.session.kind === 'code' ? [this.moderator] : this.voters;
      }
      default: return this.voters;
    }
  }

  /** In a code session a seat's part decides, not its file access: a reviewer may have write access to run the tests */
  private writes(member: MemberConfig): boolean {
    return this.session.kind === 'code' ? codePartOf(member) === 'developer' : member.sandbox === 'workspace-write';
  }

  /**
   * The team the architect plans for: the developers of the workflow's (first) implementation step, in the order they
   * take it, so the plan's "Developer 1, 2, …" match the seats; everyone else who votes reviews.
   */
  private codeTeam(): CodeTeam | undefined {
    const implement = this.session.kind === 'code' ? this.preset.nodes.find(node => node.type === 'implement') : undefined;
    if (!implement) return undefined;
    const developers = this.participants(implement);
    return { architect: this.moderator, developers, reviewers: this.voters.filter(member => !developers.includes(member)) };
  }

  /** Who votes at a gate: the voters, unless the gate names a narrower group */
  private electorate(node: WorkflowNode): MemberConfig[] {
    return node.config.participants ? this.participants(node) : this.voters;
  }

  private async speak(members: MemberConfig[], phase: ParliamentPhase, prompt: string, sequential: boolean, protocol?: ProtocolKind): Promise<ParliamentMessage[]> {
    const { execution } = this;
    if (!sequential) return this.spoken(await Promise.all(members.map(member => execution.turn(member, phase, prompt, protocol))));
    const messages: ParliamentMessage[] = [];
    for (const member of members) messages.push(await execution.turn(member, phase, prompt, protocol));
    return this.spoken(messages);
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
          messages.push(...this.spoken([await execution.turn(member, 'critique_refine', roundRobinPrompt(session, messages, last, custom))]));
        }
        return messages;
      }
      case 'adversarial_debate':
        return this.debate(node, custom);
      case 'implement': {
        // One after another: developers share one working tree, so each builds on what the previous one left
        const messages: ParliamentMessage[] = [];
        const developers = this.participants(node);
        for (const [index, member] of developers.entries()) {
          const prompt = implementStagePrompt(session, last, messages, canEditWorkspace(member), custom, { index, count: developers.length });
          messages.push(...this.spoken([await execution.turn(member, 'critique_refine', prompt)]));
          await execution.prepare?.();
        }
        return messages;
      }
      case 'custom_stage':
        return this.speak(this.participants(node), 'critique_refine', customStagePrompt(session, last, node), sequential,
          config.updateDeliverable ? 'control' : undefined);
      case 'moderator_synthesize':
        return this.spoken([await execution.turn(moderator, 'critique_refine', moderatorSynthesizeStagePrompt(session, last, custom, config.updateDeliverable, this.codeTeam()),
          (config.updateDeliverable ?? true) ? 'control' : undefined)]);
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
        const votes = await execution.vote(this.electorate(node), voteStagePrompt(session, markdown, rule));
        this.lastStageMessages = session.messages.slice(start).filter(message => message.vote);
        this.gateApproved = passes(votes, rule);
        return this.gateApproved ? 'approved' : 'rejected';
      }
      case 'advance_vote': {
        const rule = node.config.approvalRule ?? 'majority';
        const start = session.messages.length;
        const votes = await execution.vote(this.electorate(node), advanceVotePrompt(session, this.lastStageMessages, rule), 'advance');
        // Votes ride along with what was voted on, so the next stage sees both the material and the gaps named.
        this.lastStageMessages = [...this.lastStageMessages, ...session.messages.slice(start).filter(message => message.vote)];
        return passes(votes, rule) ? 'approved' : 'rejected';
      }
      case 'free_discussion':
        await this.openFloor(node);
        return 'default';
      case 'run_checks': {
        if (!execution.runChecks) return 'approved';
        const { passed, message } = await execution.runChecks(node);
        // The result travels with the developers' reports: reviewers see both, a failure goes back with both
        this.lastStageMessages = [...this.lastStageMessages.filter(item => !item.vote), message];
        return passed ? 'approved' : 'rejected';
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

  /**
   * Open floor: members take turns, each either passing or speaking freely (and optionally rewriting the input
   * or the shared memo). The floor closes after a full pass with no speaker, or at the pass cap. Only the input
   * and the memo flow on; the conversation itself stays here.
   */
  private async openFloor(node: WorkflowNode): Promise<void> {
    const { session, execution } = this;
    const last = this.lastStageMessages;
    const members = this.participants(node);
    const custom = expandWorkflowPrompt(node.config.promptTemplate, session, last);
    const plain = (messages: ParliamentMessage[]) => messages
      .map(message => ({ ...message, content: stripProtocolBlocks(message.content) }))
      .filter(message => !message.error && message.content.trim());
    const floor: OpenFloorState = {
      input: session.deliverable?.markdown
        ?? plain(last).map(message => `## ${message.senderName}\n\n${message.content.trim()}`).join('\n\n'),
      memo: '', speeches: [], pass: 0, maxPasses: node.config.maxPasses ?? FREE_DISCUSSION_DEFAULT_MAX_PASSES,
    };
    let inputEditor: string | undefined;
    let speeches = 0;

    while (floor.pass < floor.maxPasses) {
      floor.pass++;
      let spoke = false;
      for (const member of members) {
        const message = await execution.turn(member, 'critique_refine', freeDiscussionPrompt(session, floor, custom));
        await execution.checkpoint();
        if (message.error) continue;
        const turn = parseFloorTurn(message.content);
        const input = turn?.input?.trim() ? turn.input : undefined;
        const memo = turn?.memo !== undefined && turn.memo !== floor.memo ? turn.memo : undefined;
        const speaks = turn ? turn.speak || input !== undefined || memo !== undefined : Boolean(stripProtocolBlocks(message.content));
        if (!speaks) {
          execution.annotate(message, { kind: 'pass' });
          continue;
        }
        spoke = true;
        speeches++;
        floor.speeches = plain([...floor.speeches, message]);
        if (input !== undefined && input !== floor.input) {
          floor.input = input;
          inputEditor = member.id;
        }
        if (memo !== undefined) floor.memo = memo;
      }
      if (!spoke) break;
    }

    if (inputEditor) {
      this.fallbackMarkdown = undefined;
      execution.updateDeliverable(floor.input, inputEditor);
    }
    const memo = execution.floorMemo(floor.memo.trim() || t('chat.floor.emptyMemo'), {
      kind: 'memo', passes: floor.pass, speeches, inputChanged: Boolean(inputEditor),
    });
    // With a deliverable the input lives there; without one, the previous stage's output is the input and passes through.
    this.lastStageMessages = session.deliverable ? [memo] : [...last, memo];
    this.lastCollaborationMessages = this.lastStageMessages;
    await execution.resetContext(members);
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
      const message = await this.execution.turn(this.moderator, 'finalizing', finalizeStagePrompt(this.session, this.lastStageMessages), 'control');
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
