import { randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import path from 'node:path';
import type { ModeratorDecision } from '../../shared/protocol';
import type {
  ChatAttachment, CreateParliamentInput, DispatchPromptInput, FloorMarker, MemberConfig, MemberVote, ParliamentMessage, ParliamentPhase,
  ParliamentSession, ParliamentStreamEvent, UpdateParliamentInput,
} from '../../shared/types';
import { builtInWorkflowPresets, DEFAULT_WORKFLOW_ID, type HumanGateDecision, type WorkflowNode, type WorkflowNodeType, type WorkflowPreset } from '../../shared/workflow';
import { t } from '../../shared/i18n';
import { logger } from '../logger';
import type { HarnessRegistry } from '../harnesses/registry';
import type { HarnessAgentSession } from '../harnesses/types';
import type { ParliamentStore } from '../storage/store';
import type { WorkflowStore } from '../storage/workflow-store';
import { hasCompleteProtocolBlock, hasProtocolBlock, parseMemberVote, parseModeratorDecision } from './parser';
import { groupToolEvents } from '../../shared/tool-activity';
import { addUsage } from '../../shared/usage';
import { ensureDeliverableFromMessages, WorkflowRunner } from './workflow-runner';
import {
  blindDraftPrompt, collectSessionAttachments, critiquePrompt, DIRECT_REPLY_HISTORY, directReplyPrompt, finalizePrompt, moderatorPrompt,
  systemInstructions, votePrompt, PROTOCOL_FENCE, protocolRepairPrompt, type ProtocolKind,
} from './prompts';
import { findMentionedMember } from '../../shared/mentions';
import { stripProtocolBlocks } from '../../shared/protocol-text';

interface Pause {
  from: ParliamentPhase;
  waitingForUser: boolean;
  resumed: Promise<void>;
  release: () => void;
}

interface Run {
  session: ParliamentSession;
  abort: AbortController;
  agents: Map<string, Promise<HarnessAgentSession>>;
  /** What each member's agent session was created with: an edited seat gets a fresh session */
  agentConfigs: Map<string, string>;
  sentAttachments: Map<string, Set<string>>;
  work: Promise<void>;
  userRevision: number;
  messageOffset: number;
  freshStandard: boolean;
  humanDecision?: (decision: HumanGateDecision) => void;
  pause?: Pause;
  cleanup?: Promise<void>;
  terminal?: Promise<void>;
  /** A direct reply outside the council; when it ends the session returns to this phase */
  direct?: { restore: ParliamentPhase };
}

const terminalPhases = new Set<ParliamentPhase>(['completed', 'stopped', 'error']);

/** Turns skipped because the member's seat was removed while the discussion was paused: never shown or counted */
const vacatedTurns = new WeakSet<ParliamentMessage>();

/** Everything an agent session is created from; when it changes the session has to be replaced */
function agentSignature(member: MemberConfig): string {
  return JSON.stringify([member.harnessId, member.modelId, member.effort, member.sandbox,
    member.apiConfig?.baseUrl ?? '', member.apiConfig?.apiKey ?? '', systemInstructions(member)]);
}

/**
 * Some CLIs finish writing a reply, protocol block included, and then never report the end of the turn.
 * Once a complete block has been written and the agent has gone quiet this long, the turn is taken as done.
 */
export const TURN_SETTLE_MS = 15_000;
/** A turn with no output of any kind (text, thinking or tool activity) for this long is treated as stalled. */
export const TURN_STALL_MS = 5 * 60_000;
/**
 * A reply that has written text, has no tool still running, and has gone silent this long is taken as finished
 * even without its protocol block (the block is then asked for), rather than waiting out TURN_STALL_MS.
 */
export const TURN_UNFINISHED_MS = 90_000;

function withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export class ParliamentOrchestrator {
  private readonly runs = new Map<string, Run>();
  /** How long a quiet turn is given before it is accepted (complete block) or abandoned (no output at all). */
  readonly timing = { settleMs: TURN_SETTLE_MS, stallMs: TURN_STALL_MS, unfinishedMs: TURN_UNFINISHED_MS };

  constructor(
    private readonly registry: HarnessRegistry,
    private readonly store: ParliamentStore,
    private readonly emit: (event: ParliamentStreamEvent) => void,
    private readonly defaultWorkspaceDir = process.cwd(),
    private readonly workflowStore?: WorkflowStore,
  ) {
    for (const session of store.listSessions()) {
      if (session.phase === 'direct_reply') {
        // A direct reply cut short by a shutdown: the run it followed had already ended.
        session.phase = session.finalSummary || session.deliverable ? 'completed' : 'stopped';
        this.closeInterruptedMessages(session);
        this.save(session);
        continue;
      }
      const preset = session.workflowSnapshot;
      if (!preset || this.isStandard(preset) || session.phase === 'idle' || terminalPhases.has(session.phase)) continue;
      session.pendingHumanGate = null;
      session.stopReason = 'interrupted_by_shutdown';
      session.completedAt = Date.now();
      session.phase = 'stopped';
      this.closeInterruptedMessages(session);
      this.save(session);
    }
  }

  private resolvePreset(id?: string): WorkflowPreset {
    const builtIns = builtInWorkflowPresets();
    return this.workflowStore?.resolvePreset(id) ?? (builtIns.find(preset => preset.id === id) ?? builtIns[0]);
  }

  private isStandard(preset: WorkflowPreset): boolean {
    return preset.isBuiltIn && preset.id === DEFAULT_WORKFLOW_ID;
  }

  listSessions(): ParliamentSession[] {
    return this.store.listSessions().map(session => structuredClone(this.runs.get(session.id)?.session ?? session))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getSession(sessionId: string): ParliamentSession | null {
    const session = this.runs.get(sessionId)?.session ?? this.store.getSession(sessionId);
    return session ? structuredClone(session) : null;
  }

  private requireSession(sessionId: string): ParliamentSession {
    const session = this.runs.get(sessionId)?.session ?? this.store.getSession(sessionId);
    if (!session) throw new Error(`Parliament session not found: ${sessionId}`);
    return session;
  }

  async createSession(input: CreateParliamentInput): Promise<ParliamentSession> {
    const title = input.title.trim();
    const topic = (input.topic ?? '').trim();
    if (!title) throw new Error(t('error.session.titleRequired'));
    const rawMembers = input.members ?? [];
    const maxRounds = input.maxRounds ?? 5;
    if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new Error('maxRounds must be a positive integer');
    if (input.autoStart) {
      if (!topic) throw new Error(t('error.session.topicRequiredForAutoStart'));
      if (rawMembers.length < 2) throw new Error(t('error.session.needTwoMembersWithModerator'));
    }
    const modIndex =
      rawMembers.length > 0
        ? Math.min(Math.max(input.moderatorIndex ?? 0, 0), rawMembers.length - 1)
        : -1;
    const members = rawMembers.map((member, index): MemberConfig => ({
      ...member,
      id: randomUUID(),
      isModerator: index === modIndex,
    }));
    const now = Date.now();
    const id = randomUUID();
    // Without a chosen folder, each discussion gets its own folder in the app's data, so whatever the agents
    // write stays together, is counted under Storage, and is removed with the discussion.
    const chosenDir = input.workspaceDir?.trim();
    const managedDir = chosenDir ? undefined : this.store.managedWorkspace(id) ?? undefined;
    const session: ParliamentSession = {
      id,
      title,
      topic,
      members,
      moderatorId: modIndex >= 0 ? members[modIndex].id : '',
      acceptanceCriteria: input.acceptanceCriteria?.trim() ?? '',
      workspaceDir: path.resolve(chosenDir || managedDir || this.defaultWorkspaceDir),
      ...(managedDir ? { workspaceManaged: true } : {}),
      phase: 'idle',
      workflowId: input.workflowId ? this.resolvePreset(input.workflowId).id : DEFAULT_WORKFLOW_ID,
      currentRound: 0,
      maxRounds,
      messages: [],
      votes: {},
      deliverable: null,
      deliverableHistory: [],
      createdAt: now,
      updatedAt: now,
    };
    if (input.autoStart) {
      try {
        this.validateMembersForRun(session);
        await this.registry.requireAuthenticated(session.members, session.workspaceDir);
      } catch (error) {
        if (managedDir) {
          try { this.store.deleteSession(id); } catch { /* Keep the original preflight error. */ }
        }
        throw error;
      }
      this.launch(session);
    } else {
      this.sync(session);
    }
    return structuredClone(session);
  }

  async updateSession(sessionId: string, patch: UpdateParliamentInput): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    const activeRun = this.runs.get(sessionId);
    const isRunning = Boolean(activeRun && !activeRun.pause && !activeRun.abort.signal.aborted);
    if (patch.workflowId !== undefined && isRunning) throw new Error(t('error.session.pauseBeforePreset'));

    if (patch.title !== undefined) {
      const nextTitle = patch.title.trim();
      if (!nextTitle) throw new Error(t('error.session.titleEmpty'));
      session.title = nextTitle;
    }
    if (patch.topic !== undefined) {
      session.topic = patch.topic.trim();
    }
    if (patch.acceptanceCriteria !== undefined) {
      session.acceptanceCriteria = patch.acceptanceCriteria.trim();
    }
    if (patch.workspaceDir !== undefined && patch.workspaceDir.trim()) {
      session.workspaceDir = path.resolve(patch.workspaceDir.trim());
      session.workspaceManaged = session.workspaceDir === this.store.managedWorkspacePath(session.id) || undefined;
    }
    if (patch.maxRounds !== undefined) {
      if (!Number.isSafeInteger(patch.maxRounds) || patch.maxRounds < 1) {
        throw new Error(t('error.session.maxRoundsInvalid'));
      }
      session.maxRounds = patch.maxRounds;
    }
    if (patch.members !== undefined) {
      if (isRunning) {
        throw new Error(t('error.session.pauseBeforeMembers'));
      }
      const nextMembers: MemberConfig[] = patch.members.map((m) => ({
        id: m.id?.trim() || randomUUID(),
        displayName: m.displayName.trim() || t('member.unnamed'),
        harnessId: m.harnessId,
        modelId: m.modelId,
        effort: m.effort,
        role: m.role.trim() || t('member.defaultRole'),
        isModerator: Boolean(m.isModerator),
        sandbox: m.sandbox,
        apiConfig: m.apiConfig
          ? {
              baseUrl: m.apiConfig.baseUrl.trim(),
              apiKey: m.apiConfig.apiKey.trim(),
            }
          : undefined,
        customInstructions: m.customInstructions?.trim() || undefined,
      }));

      let resolvedModId = patch.moderatorId?.trim() || '';
      if (!resolvedModId || !nextMembers.some((m) => m.id === resolvedModId)) {
        resolvedModId =
          nextMembers.find((m) => m.isModerator)?.id ??
          (nextMembers.some((m) => m.id === session.moderatorId) ? session.moderatorId : '') ??
          nextMembers[0]?.id ??
          '';
      }
      if (!resolvedModId && nextMembers.length > 0) {
        resolvedModId = nextMembers[0].id;
      }

      session.members = nextMembers.map((m) => ({
        ...m,
        isModerator: m.id === resolvedModId,
      }));
      session.moderatorId = resolvedModId;
    } else if (patch.moderatorId !== undefined) {
      if (isRunning) {
        throw new Error(t('error.session.pauseBeforeModerator'));
      }
      if (session.members.some((m) => m.id === patch.moderatorId)) {
        session.moderatorId = patch.moderatorId;
        session.members = session.members.map((m) => ({
          ...m,
          isModerator: m.id === patch.moderatorId,
        }));
      }
    }

    if (patch.workflowId !== undefined) {
      session.workflowId = this.resolvePreset(patch.workflowId).id;
      session.conversationMode = 'council';
    }
    if (patch.conversationMode !== undefined) session.conversationMode = patch.conversationMode;
    this.sync(session);
    return structuredClone(session);
  }

  async dispatchPrompt(sessionId: string, input: DispatchPromptInput): Promise<ParliamentSession> {
    let session = this.requireSession(sessionId);
    const content = input.message.trim();
    const attachments = input.attachments?.length ? input.attachments : undefined;
    if (!content && !attachments?.length) throw new Error(t('error.session.emptyPrompt'));
    const newWorkflow = input.workflowId === undefined ? undefined : this.resolvePreset(input.workflowId).id;
    if (newWorkflow && session.phase !== 'idle' && session.phase !== 'paused' && !terminalPhases.has(session.phase)
      && newWorkflow !== (session.workflowId ?? DEFAULT_WORKFLOW_ID)) {
      throw new Error(t('error.session.pauseBeforePreset'));
    }

    const directReply = terminalPhases.has(session.phase) && session.conversationMode === 'direct' && !newWorkflow;
    const startsCouncil = session.phase === 'idle' || (terminalPhases.has(session.phase) && !directReply);
    const restartsCouncil = session.phase === 'paused' && !session.pendingHumanGate && !this.runs.has(sessionId);
    const workspaceDir = input.workspaceDir?.trim() ? path.resolve(input.workspaceDir.trim()) : undefined;
    if (startsCouncil && session.members.length < 2) {
      throw new Error(t(session.phase === 'idle' ? 'error.session.membersBeforeDispatch' : 'error.session.membersBeforeRefine'));
    }
    if (startsCouncil || restartsCouncil) session = await this.checkLaunch(session, workspaceDir);

    if (input.acceptanceCriteria !== undefined) {
      session.acceptanceCriteria = input.acceptanceCriteria.trim();
    }
    if (workspaceDir) {
      session.workspaceDir = workspaceDir;
      session.workspaceManaged = session.workspaceDir === this.store.managedWorkspacePath(session.id) || undefined;
    }
    if (input.maxRounds !== undefined && Number.isSafeInteger(input.maxRounds) && input.maxRounds >= 1) {
      session.maxRounds = input.maxRounds;
    }

    if (session.phase === 'direct_reply') throw new Error(t('error.session.directBusy'));

    const effectiveTopic =
      content || t('session.analyzeAttachments', { names: attachments!.map((att) => att.name).join(t('session.listSeparator')) });

    // Case 1: Idle room -> set topic, append user prompt, validate roster, and start council!
    if (session.phase === 'idle') {
      if (newWorkflow) session.workflowId = newWorkflow;
      if (!session.members.some((m) => m.id === session.moderatorId)) {
        session.moderatorId = session.members[0].id;
        session.members = session.members.map((m, i) => ({ ...m, isModerator: i === 0 }));
      }
      session.topic = effectiveTopic;
      this.addMessage(session, 'user', content, attachments);
      this.launch(session);
      return structuredClone(session);
    }

    // Case 2a: Direct chat after a run -> the moderator, or the member addressed with @Name, answers on its own
    if (directReply) {
      const member = findMentionedMember(content, session.members)
        ?? session.members.find(candidate => candidate.id === session.moderatorId) ?? session.members[0];
      if (!member) throw new Error(t('error.session.membersBeforeRefine'));
      this.validateMembersForRun({ ...session, members: [member] });
      this.launchDirect(session, member, content, attachments);
      return structuredClone(session);
    }

    // Case 2: Completed / Stopped / Error -> start a follow-up refinement wave on the same chamber!
    if (terminalPhases.has(session.phase)) {
      if (newWorkflow) session.workflowId = newWorkflow;
      if (!session.topic) session.topic = effectiveTopic;
      session.error = undefined;
      session.stopReason = undefined;
      session.completedAt = undefined;
      session.runStartedAt = undefined;
      session.finalSummary = undefined;
      session.currentNodeId = undefined;
      session.currentNodeLabel = undefined;
      session.votes = {};
      const preset = this.resolvePreset(session.workflowId);
      if (this.isStandard(preset) && (!session.workflowSnapshot || this.isStandard(session.workflowSnapshot))) {
        if (session.currentRound >= session.maxRounds) session.maxRounds = session.currentRound + 3;
        else if (session.currentRound > 0) session.currentRound += 1;
      }
      this.addMessage(session, 'user', content, attachments);
      this.sync(session);
      this.launch(session, preset);
      return structuredClone(session);
    }

    // Case 3: Running or Paused -> standard live interjection
    if (newWorkflow && session.phase === 'paused') {
      session.workflowId = newWorkflow;
      this.sync(session);
    }
    const result = this.applyInterjection(session, content, attachments);
    this.sync(session);
    return result;
  }

  async startSession(sessionId: string): Promise<ParliamentSession> {
    let session = this.requireSession(sessionId);
    if (!session.topic.trim()) {
      throw new Error(t('error.session.topicBeforeStart'));
    }
    if (session.members.length < 2 || !session.members.some((m) => m.id === session.moderatorId)) {
      throw new Error(t('error.session.membersBeforeStart'));
    }
    this.validateMembersForRun(session);
    if (!this.runs.has(sessionId) && session.phase !== 'paused' && !terminalPhases.has(session.phase)) {
      session = await this.checkLaunch(session, undefined, true);
      if (!this.runs.has(sessionId)) this.launch(session);
    }
    return structuredClone(session);
  }

  async pauseSession(sessionId: string): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    const run = this.runs.get(sessionId);
    if (run && !run.direct && !run.abort.signal.aborted && !run.pause && !terminalPhases.has(session.phase)) this.pause(run, false);
    return structuredClone(session);
  }

  async resumeSession(sessionId: string): Promise<ParliamentSession> {
    let session = this.requireSession(sessionId);
    if (session.phase === 'paused') {
      if (session.pendingHumanGate) return structuredClone(session);
      const run = this.runs.get(sessionId);
      if (run) this.resume(run);
      else {
        session = await this.checkLaunch(session);
        this.launch(session);
      }
    }
    return structuredClone(session);
  }

  async stopSession(sessionId: string, reason = 'stopped_by_user'): Promise<ParliamentSession> {
    return this.endEarly(sessionId, false, reason);
  }

  async forceFinalizeSession(sessionId: string): Promise<ParliamentSession> {
    return this.endEarly(sessionId, true, 'force_finalized');
  }

  async interjectSession(
    sessionId: string,
    message: string,
    attachments?: ChatAttachment[],
  ): Promise<ParliamentSession> {
    let session = this.requireSession(sessionId);
    const content = message.trim();
    const list = attachments?.length ? attachments : undefined;
    if (!content && !list?.length) throw new Error('An interjection cannot be empty');
    if (session.phase === 'paused' && !session.pendingHumanGate && !this.runs.has(sessionId)) {
      session = await this.checkLaunch(session);
    }
    return this.applyInterjection(session, content, list);
  }

  private applyInterjection(session: ParliamentSession, content: string, list?: ChatAttachment[]): ParliamentSession {
    const run = this.runs.get(session.id);
    if (terminalPhases.has(session.phase) || run?.abort.signal.aborted) return structuredClone(session);
    if (session.pendingHumanGate) return this.decideHumanGate(session.id, 'reject', content, list);
    if (run) run.userRevision++;
    this.addMessage(session, 'user', content, list);
    if (run?.pause?.waitingForUser) this.resume(run);
    else if (!run && session.phase === 'paused') this.launch(session);
    return structuredClone(session);
  }

  async resolveHumanGate(sessionId: string, decision: HumanGateDecision, feedback?: string): Promise<ParliamentSession> {
    return this.decideHumanGate(sessionId, decision, feedback?.trim());
  }

  private decideHumanGate(sessionId: string, decision: HumanGateDecision, feedback?: string, attachments?: ChatAttachment[]): ParliamentSession {
    if (decision !== 'approve' && decision !== 'reject') throw new Error(t('error.humanGate.invalidDecision'));
    const run = this.runs.get(sessionId);
    if (!run?.session.pendingHumanGate || !run.pause || !run.humanDecision || run.abort.signal.aborted) {
      throw new Error(t('error.humanGate.nonePending'));
    }
    const { session } = run;
    const resolve = run.humanDecision;
    run.humanDecision = undefined;
    session.pendingHumanGate = null;
    if (feedback || decision === 'reject' || attachments?.length) {
      this.addMessage(session, 'user', feedback || (attachments?.length ? '' : t('session.defaultRejectFeedback')), attachments);
      run.userRevision++;
    }
    resolve(decision);
    this.resume(run);
    this.sync(session);
    return structuredClone(session);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    if (!this.getSession(sessionId)) return false;
    await this.stopSession(sessionId, 'deleted');
    return this.store.deleteSession(sessionId);
  }

  async disposeAll(): Promise<void> {
    try {
      await Promise.allSettled([...this.runs.keys()].map(id => this.stopSession(id, 'shutdown')));
    } finally {
      await this.registry.disposeAll();
    }
  }

  private closeInterruptedMessages(session: ParliamentSession): void {
    for (const message of session.messages.filter(message => message.streaming)) {
      message.streaming = false;
      message.error = 'Turn interrupted by a previous shutdown';
      message.completedAt = Date.now();
    }
  }

  private launch(session: ParliamentSession, preset = this.resolvePreset(session.workflowId)): void {
    this.closeInterruptedMessages(session);
    const freshStandard = this.isStandard(preset) && Boolean(session.workflowSnapshot && !this.isStandard(session.workflowSnapshot));
    if (!this.isStandard(preset) || freshStandard) session.currentRound = 0;
    session.workflowId = preset.id;
    session.workflowSnapshot = structuredClone(preset);
    session.pendingHumanGate = null;
    // A resumed run keeps its start; a first start or a refinement (which clears it) begins timing here.
    session.runStartedAt ??= Date.now();
    const run: Run = {
      session, abort: new AbortController(), agents: new Map(), agentConfigs: new Map(), sentAttachments: new Map(), userRevision: 0, work: Promise.resolve(),
      messageOffset: session.messages.length, freshStandard,
    };
    setMaxListeners(0, run.abort.signal);
    this.runs.set(session.id, run);
    run.work = Promise.resolve().then(() => this.isStandard(preset) ? this.runStandardCouncil(run) : this.runWorkflow(run, preset)).catch(async error => {
      if (run.abort.signal.aborted) return;
      await this.releaseAgents(run);
      if (run.abort.signal.aborted) return;
      session.error = error instanceof Error ? error.message : String(error);
      logger.error('session', `Discussion "${session.title}" stopped with an error`, error);
      session.pendingHumanGate = null;
      session.completedAt = Date.now();
      this.setPhase(session, 'error', session.error);
      this.publish(session, { type: 'session_error', sessionId: session.id, error: session.error });
      this.sync(session);
    }).finally(() => {
      if (!run.terminal && this.runs.get(session.id) === run) this.runs.delete(session.id);
    });
    this.selectWorkflowNode(session, session.currentRound === 0 ? 'start' : 'peer_critique');
    this.setPhase(session, session.currentRound === 0 ? 'briefing' : 'critique_refine');
    this.sync(session);
  }

  private launchDirect(session: ParliamentSession, member: MemberConfig, content: string, attachments?: ChatAttachment[]): void {
    const restore = session.phase;
    const run: Run = {
      session, abort: new AbortController(), agents: new Map(), agentConfigs: new Map(), sentAttachments: new Map(), userRevision: 0, work: Promise.resolve(),
      messageOffset: session.messages.length, freshStandard: false, direct: { restore },
    };
    setMaxListeners(0, run.abort.signal);
    this.runs.set(session.id, run);
    session.currentNodeId = undefined;
    session.currentNodeLabel = undefined;
    this.setPhase(session, 'direct_reply');
    // Recorded in the direct phase, so the chat can tell follow-up questions apart from the run they followed
    this.addMessage(session, 'user', content, attachments);
    this.sync(session);
    const recent = session.messages
      .filter(message => message.senderType !== 'system' && !message.error)
      .map(message => ({ ...message, content: stripProtocolBlocks(message.content) }))
      .filter(message => message.content.trim())
      .slice(-DIRECT_REPLY_HISTORY);
    run.work = this.turn(run, member, 'direct_reply', directReplyPrompt(session, member, recent))
      .then(() => undefined, () => undefined)
      .finally(async () => {
        await this.releaseAgents(run);
        if (this.runs.get(session.id) === run) this.runs.delete(session.id);
        this.setPhase(session, restore);
        this.sync(session);
      });
  }

  private pause(run: Run, waitingForUser: boolean): void {
    const { session } = run;
    let release!: () => void;
    const resumed = new Promise<void>(resolve => { release = resolve; });
    run.pause = { from: session.phase, waitingForUser, resumed, release };
    this.setPhase(session, 'paused', waitingForUser ? 'Waiting for user input' : 'Paused by user');
  }

  private resume(run: Run): void {
    const pause = run.pause;
    if (!pause || run.abort.signal.aborted) return;
    const seated = new Set(run.session.members.map(member => member.id));
    const removed = [...run.agents.keys()].filter(id => !seated.has(id));
    if (removed.length) void this.resetAgents(run, removed.map(id => ({ id }) as MemberConfig));
    run.pause = undefined;
    this.setPhase(run.session, pause.from);
    pause.release();
  }

  private async checkpoint(run: Run): Promise<void> {
    while (run.pause && !run.abort.signal.aborted) await run.pause.resumed;
    run.abort.signal.throwIfAborted();
  }

  private selectWorkflowNode(session: ParliamentSession, type: WorkflowNodeType): void {
    const node = session.workflowSnapshot?.nodes.find(candidate => candidate.type === type);
    session.currentNodeId = node?.id;
    session.currentNodeLabel = node?.label;
  }

  private async runWorkflow(run: Run, preset: WorkflowPreset): Promise<void> {
    const { session } = run;
    const moderator = session.members.find(member => member.id === session.moderatorId);
    if (!moderator) throw new Error('Session moderator is missing');
    const runner = new WorkflowRunner(session, preset, moderator, {
      checkpoint: () => this.checkpoint(run),
      enter: (node, phase) => {
        session.currentNodeId = node.id;
        session.currentNodeLabel = node.label;
        if (phase) this.setPhase(session, phase);
      },
      brief: () => {
        if (!session.messages.some(message => message.senderType === 'user')) this.addMessage(session, 'system', session.topic);
      },
      turn: (member, phase, prompt, protocol) => this.turn(run, member, phase, prompt, protocol),
      vote: (members, prompt, kind) => this.recordVotes(run, members, prompt, kind),
      annotate: (message, floor) => {
        message.floor = floor;
        this.save(session);
        this.publish(session, { type: 'message_completed', sessionId: session.id, message });
      },
      floorMemo: (content, floor) => this.addMessage(session, 'system', content, undefined, floor),
      resetContext: members => this.resetAgents(run, members),
      humanGate: node => this.waitForHumanGate(run, node),
      updateDeliverable: (markdown, memberId) => this.updateDeliverable(session, markdown, memberId),
    });
    const result = await runner.run();
    await this.releaseAgents(run);
    await this.checkpoint(run);
    this.complete(session, result.summary, result.stopReason);
  }

  private async waitForHumanGate(run: Run, node: WorkflowNode): Promise<HumanGateDecision> {
    const { session } = run;
    const prompt = node.config.humanPrompt?.trim() || t('session.defaultHumanGatePrompt');
    const decision = new Promise<HumanGateDecision>(resolve => { run.humanDecision = resolve; });
    session.pendingHumanGate = { nodeId: node.id, nodeLabel: node.label, prompt, requestedAt: Date.now() };
    this.pause(run, true);
    this.addMessage(session, 'system', prompt);
    this.sync(session);
    return withAbort(decision, run.abort.signal);
  }

  /** The moderator and voters as seated right now: seats can be removed, added or edited while paused */
  private seats(session: ParliamentSession): { moderator: MemberConfig; voters: MemberConfig[] } {
    const moderator = session.members.find(member => member.id === session.moderatorId);
    if (!moderator) throw new Error('Session moderator is missing');
    const voters = session.members.filter(member => member.id !== moderator.id);
    if (!voters.length) throw new Error('Session has no voting members');
    return { moderator, voters };
  }

  private async runStandardCouncil(run: Run): Promise<void> {
    const { session } = run;
    this.seats(session);

    await this.checkpoint(run);
    if (session.currentRound === 0) {
      const hasUserBrief = session.messages.some(m => m.senderType === 'user');
      if (!hasUserBrief) {
        this.addMessage(session, 'system', session.topic);
      }
      session.currentRound = 1;
    }
    if (session.currentRound === 1) {
      const history = run.freshStandard ? session.messages.slice(run.messageOffset) : session.messages;
      const drafted = new Set(history.filter(message => message.phase === 'blind_draft' && message.completedAt && !message.error)
        .map(message => message.memberId));
      const remaining = this.seats(session).voters.filter(member => !drafted.has(member.id));
      if (remaining.length) {
        this.selectWorkflowNode(session, 'blind_draft');
        this.setPhase(session, 'blind_draft');
        const prompt = blindDraftPrompt(session);
        await Promise.all(remaining.map(member => this.turn(run, member, 'blind_draft', prompt)));
        await this.checkpoint(run);
      }
    }

    let nextSpeakers: ModeratorDecision['nextSpeakers'] = [];
    while (session.currentRound <= session.maxRounds) {
      this.selectWorkflowNode(session, session.currentRound > 1 ? 'peer_critique' : 'moderator_synthesize');
      this.setPhase(session, 'critique_refine');
      if (session.currentRound > 1) {
        const selected = new Map(nextSpeakers.map(speaker => [speaker.memberId, speaker.focusPrompt]));
        const { voters } = this.seats(session);
        const critics = voters.filter(member => selected.has(member.id));
        await Promise.all((critics.length ? critics : voters).map(member =>
          this.turn(run, member, 'critique_refine', critiquePrompt(session, selected.get(member.id)))));
        await this.checkpoint(run);
      }

      if (session.currentRound > 1) {
        this.selectWorkflowNode(session, 'moderator_synthesize');
        this.sync(session);
      }
      const { decision, revision } = await this.moderate(run, this.seats(session).moderator);
      await this.checkpoint(run);
      nextSpeakers = decision.nextSpeakers;

      if (session.deliverable && (decision.action === 'CALL_VOTE' || decision.action === 'FINALIZE')) {
        const approved = await this.vote(run, this.seats(session).voters);
        await this.checkpoint(run);
        if (approved && revision === run.userRevision) {
          this.selectWorkflowNode(session, 'finalize');
          this.setPhase(session, 'finalizing');
          let summary = decision.finalReason?.trim() || decision.summary;
          if (decision.action === 'CALL_VOTE') {
            const message = await this.turn(run, this.seats(session).moderator, 'finalizing', finalizePrompt(session), 'control');
            const signoff = message.error ? null : parseModeratorDecision(message.content);
            if (signoff?.action === 'FINALIZE') summary = signoff.finalReason?.trim() || signoff.summary;
          }
          await this.checkpoint(run);
          if (revision === run.userRevision) {
            await this.releaseAgents(run);
            await this.checkpoint(run);
            if (revision === run.userRevision) {
              this.complete(session, summary, 'consensus');
              return;
            }
          }
        }
      }

      if (session.currentRound >= session.maxRounds) break;
      session.currentRound++;
    }

    this.selectWorkflowNode(session, 'finalize');
    this.setPhase(session, 'finalizing');
    this.ensureDeliverable(session);
    await this.releaseAgents(run);
    await this.checkpoint(run);
    this.complete(session, `Reached the ${session.maxRounds}-round limit before unanimous approval.`, 'max_rounds');
  }

  private async moderate(run: Run, moderator: MemberConfig): Promise<{ decision: ModeratorDecision; revision: number }> {
    const { session } = run;
    let afterUserReply = false;
    for (;;) {
      await this.checkpoint(run);
      const revision = run.userRevision;
      const feedback = session.messages.filter(message => message.senderType === 'agent' && !message.isModerator
        && (message.phase === 'blind_draft' || message.round === session.currentRound));
      const message = await this.turn(run, moderator, 'critique_refine', moderatorPrompt(session, feedback, afterUserReply), 'control');
      await this.checkpoint(run);
      const decision = (message.error ? null : parseModeratorDecision(message.content)) ?? {
        action: 'CONTINUE', summary: 'No valid moderator control block was received.', nextSpeakers: [],
      } satisfies ModeratorDecision;
      this.updateDeliverable(session, decision.deliverableMarkdown, moderator.id);
      if (decision.action !== 'ASK_USER') return { decision, revision };
      if (revision === run.userRevision) {
        // Set the wait before emitting the question so an immediate reply can resume it.
        this.pause(run, true);
        this.addMessage(session, 'system', decision.questionForUser?.trim() || decision.summary);
      }
      afterUserReply = true;
    }
  }

  private async vote(run: Run, voters: MemberConfig[]): Promise<boolean> {
    const { session } = run;
    this.selectWorkflowNode(session, 'consensus_vote');
    this.setPhase(session, 'consensus_gate');
    const votes = await this.recordVotes(run, voters, votePrompt(session));
    return votes.every(vote => vote.verdict === 'approve' && vote.blockingObjections.length === 0);
  }

  private async recordVotes(run: Run, voters: MemberConfig[], prompt: string, kind?: MemberVote['kind']): Promise<MemberVote[]> {
    const { session } = run;
    session.votes = {};
    this.sync(session);
    const votes = await Promise.all(voters.map(async (member): Promise<MemberVote | undefined> => {
      const message = await this.turn(run, member, 'consensus_gate', prompt, 'vote');
      run.abort.signal.throwIfAborted();
      if (vacatedTurns.has(message)) return undefined;
      const payload = (message.error ? null : parseMemberVote(message.content)) ?? {
        verdict: 'abstain', summary: 'No valid structured vote was received.', blockingObjections: [],
      };
      const vote: MemberVote = { ...payload, memberId: member.id, round: session.currentRound, updatedAt: Date.now(), ...(kind ? { kind } : {}) };
      message.vote = vote;
      session.votes[member.id] = vote;
      this.sync(session);
      this.publish(session, { type: 'vote_recorded', sessionId: session.id, vote });
      return vote;
    }));
    return votes.filter((vote): vote is MemberVote => vote !== undefined);
  }

  private validateMembersForRun(session: ParliamentSession): void {
    for (const member of session.members) {
      if (member.harnessId === 'custom-api') {
        if (!member.apiConfig?.baseUrl?.trim()) {
          throw new Error(t('error.member.customApiUrlMissing', { name: member.displayName }));
        }
        if (!member.modelId?.trim()) {
          throw new Error(t('error.member.modelMissing', { name: member.displayName }));
        }
      }
    }
  }

  private async checkLaunch(session: ParliamentSession, cwd = session.workspaceDir, allowConcurrentStart = false): Promise<ParliamentSession> {
    this.validateMembersForRun(session);
    await this.registry.requireAuthenticated(session.members, cwd);
    const current = this.requireSession(session.id);
    if (allowConcurrentStart && this.runs.has(session.id)) return current;
    if (current.phase !== session.phase || current.updatedAt !== session.updatedAt ||
        current.workspaceDir !== session.workspaceDir || JSON.stringify(current.members) !== JSON.stringify(session.members)) {
      throw new Error(t('authCheck.sessionChanged'));
    }
    return current;
  }

  private getAgent(run: Run, member: MemberConfig): Promise<HarnessAgentSession> {
    let pending = run.agents.get(member.id);
    const signature = agentSignature(member);
    if (pending && run.agentConfigs.get(member.id) !== signature) {
      // The seat was edited while paused (model, engine, effort, role...): its old CLI session is out of date
      const stale = pending;
      run.agents.delete(member.id);
      run.sentAttachments.delete(member.id);
      void Promise.allSettled([stale.then(handle => handle.dispose())]);
      pending = undefined;
    }
    if (!pending) {
      const { session } = run;
      pending = this.registry.getAdapter(member.harnessId).createSession({
        sessionKey: session.id, memberId: member.id, memberName: member.displayName, modelId: member.modelId,
        effort: member.effort, cwd: session.workspaceDir, sandbox: member.sandbox, apiConfig: member.apiConfig,
        systemInstructions: systemInstructions(member),
      });
      run.agents.set(member.id, pending);
      run.agentConfigs.set(member.id, signature);
    }
    return pending;
  }

  private async turn(run: Run, seat: MemberConfig, phase: ParliamentPhase, prompt: string, protocol?: ProtocolKind): Promise<ParliamentMessage> {
    await this.checkpoint(run);
    const { session } = run;
    // Seats can change while paused: a removed member does not speak, an edited one speaks as edited
    const member = session.members.find(candidate => candidate.id === seat.id);
    if (!member) {
      const vacated: ParliamentMessage = {
        id: randomUUID(), sessionId: session.id, round: session.currentRound, phase, senderType: 'agent',
        memberId: seat.id, senderName: seat.displayName, harnessId: seat.harnessId, modelId: seat.modelId,
        effort: seat.effort, isModerator: false, content: '', thinking: '', toolEvents: [],
        createdAt: Date.now(), completedAt: Date.now(), streaming: false, error: 'Seat removed',
      };
      vacatedTurns.add(vacated);
      return vacated;
    }
    const signal = run.abort.signal;
    const message: ParliamentMessage = {
      id: randomUUID(), sessionId: session.id, round: session.currentRound, phase, senderType: 'agent',
      nodeId: session.currentNodeId, nodeLabel: session.currentNodeLabel,
      memberId: member.id, senderName: member.displayName, harnessId: member.harnessId, modelId: member.modelId,
      effort: member.effort, isModerator: member.isModerator, content: '', thinking: '', toolEvents: [],
      createdAt: Date.now(), streaming: true,
    };
    session.messages.push(message);
    this.save(session);
    this.publish(session, { type: 'message_started', sessionId: session.id, message });

    const allAttachments = collectSessionAttachments(session);
    const sentSet = run.sentAttachments.get(member.id) ?? new Set<string>();
    const unsentAttachments = allAttachments.filter(att => !sentSet.has(att.id));
    try {
      await this.agentReply(run, member, message, prompt, unsentAttachments, false);
      for (const att of unsentAttachments) sentSet.add(att.id);
      run.sentAttachments.set(member.id, sentSet);

      // A convergent turn that ended without its block (forgotten in a long or compacted context): ask for the block
      // alone, right away, rather than recording an abstention or a bare CONTINUE.
      if (protocol && !signal.aborted && !hasProtocolBlock(protocol, message.content)) {
        const fence = PROTOCOL_FENCE[protocol];
        logger.warn('turn', `${member.displayName} ended without its ${fence} block; asking for it`, { session: session.id, phase });
        try {
          await this.agentReply(run, member, message, protocolRepairPrompt(protocol, prompt, message.content), [], true);
          if (!hasProtocolBlock(protocol, message.content)) {
            logger.warn('turn', `${member.displayName} still sent no ${fence} block after being asked`, { session: session.id, phase });
          }
        } catch (error) {
          // The reply itself stands; only the follow-up failed
          if (signal.aborted) throw error;
          logger.warn('turn', `Asking ${member.displayName} for the ${fence} block failed`, error);
        }
      }
    } catch (error) {
      message.error = signal.aborted ? 'Turn interrupted' : (error instanceof Error ? error.message : String(error));
      if (!signal.aborted) {
        logger.error('turn', `${member.displayName} (${member.harnessId} / ${member.modelId || 'default model'}) failed in "${session.title}"`, {
          session: session.id, node: session.currentNodeLabel ?? phase, round: session.currentRound, error: message.error,
        });
      }
    } finally {
      message.streaming = false;
      message.completedAt = Date.now();
      this.save(session);
      this.publish(session, { type: 'message_completed', sessionId: session.id, message });
    }
    return message;
  }

  /**
   * Runs one prompt on the member's CLI session and streams it into the message (after what it already holds when
   * `append`, as for a block requested after the reply).
   *
   * Quiet watchdog: every bit of output re-arms it. While the agent is silent it settles the reply as done when:
   * - a complete protocol block has been written (TURN_SETTLE_MS): some CLIs never report the end of a turn;
   * - text has been written, no tool is still running, and nothing more has come for TURN_UNFINISHED_MS: the reply
   *   is over, just without its block (the follow-up asks for it) instead of waiting out the stall limit;
   * and gives up once there has been no output at all for TURN_STALL_MS.
   */
  private async agentReply(
    run: Run, member: MemberConfig, message: ParliamentMessage, prompt: string, attachments: ChatAttachment[], append: boolean,
  ): Promise<void> {
    const { session } = run;
    const signal = run.abort.signal;
    const streaming = () => message.streaming && !signal.aborted;
    const base = append && message.content ? `${message.content}\n\n` : '';
    const baseThinking = append ? message.thinking : '';
    const baseTools = append ? message.toolEvents : [];
    if (base) {
      message.content = base;
      this.publish(session, { type: 'message_delta', sessionId: session.id, messageId: message.id, delta: '\n\n' });
    }

    let lastActivity = Date.now();
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTurn!: (outcome: 'settled' | Error) => void;
    const watchdog = new Promise<'settled'>((resolve, reject) => {
      settleTurn = outcome => (outcome instanceof Error ? reject(outcome) : resolve(outcome));
    });
    const toolRunning = () => groupToolEvents(message.toolEvents.slice(baseTools.length)).some(run => run.state === 'running');
    const checkQuiet = () => {
      const quiet = Date.now() - lastActivity;
      if (hasCompleteProtocolBlock(message.content)) settleTurn('settled');
      else if (quiet >= this.timing.stallMs) {
        settleTurn(new Error(t('error.turn.stalled', {
          name: member.displayName, minutes: Math.max(1, Math.round(this.timing.stallMs / 60_000)),
        })));
      } else if (quiet >= this.timing.unfinishedMs && message.content.slice(base.length).trim() && !toolRunning()) {
        settleTurn('settled');
      } else armQuiet();
    };
    const armQuiet = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(checkQuiet, Math.min(this.timing.settleMs, this.timing.stallMs));
    };
    const touch = () => {
      lastActivity = Date.now();
      armQuiet();
    };

    let agent: Promise<HarnessAgentSession> | undefined;
    try {
      signal.throwIfAborted();
      agent = this.getAgent(run, member);
      const operation = agent.then(handle => {
        signal.throwIfAborted();
        return handle.sendTurn(prompt, {
          onDelta: delta => {
            if (!streaming()) return;
            touch();
            message.content += delta;
            this.publish(session, { type: 'message_delta', sessionId: session.id, messageId: message.id, delta });
          },
          onThinking: delta => {
            if (!streaming()) return;
            touch();
            message.thinking += delta;
            this.publish(session, { type: 'thinking_delta', sessionId: session.id, messageId: message.id, delta });
          },
          onToolActivity: activity => {
            if (!streaming()) return;
            touch();
            message.toolEvents.push(activity);
            this.publish(session, { type: 'tool_activity', sessionId: session.id, messageId: message.id, activity });
          },
          onActivity: () => {
            if (streaming()) touch();
          },
        }, signal, attachments);
      });
      // The harness may still settle after the watchdog has; that late outcome is not wanted.
      operation.catch(() => undefined);
      armQuiet();
      const result = await withAbort(Promise.race([operation, watchdog]), signal);
      if (result === 'settled') {
        // The CLI never closed its turn: drop that session so the member's next turn starts on a clean one.
        // Prompts are self-contained, so nothing the member needs is lost.
        await this.dropAgent(run, member, agent);
      } else {
        if (result.text) message.content = base + result.text;
        if (result.thinking) message.thinking = baseThinking + result.thinking;
        if (result.toolEvents.length) message.toolEvents = [...baseTools, ...result.toolEvents];
        if (result.usage) message.usage = append ? addUsage(message.usage, result.usage) : result.usage;
        if (result.aborted) throw new Error('Turn interrupted');
      }
    } catch (error) {
      if (!signal.aborted && agent) await this.dropAgent(run, member, agent);
      throw error;
    } finally {
      clearTimeout(quietTimer);
    }
  }

  /** Closes one member's harness session after a failed or unfinished turn, if it is still the member's current one. */
  private async dropAgent(run: Run, member: MemberConfig, agent: Promise<HarnessAgentSession>): Promise<void> {
    if (run.agents.get(member.id) === agent) {
      run.agents.delete(member.id);
      run.sentAttachments.delete(member.id);
    }
    await Promise.allSettled([agent.then(handle => handle.dispose())]);
  }

  /** Ends the given members' harness sessions; their next turn starts a fresh one from a self-contained prompt. */
  private async resetAgents(run: Run, members: MemberConfig[]): Promise<void> {
    const agents = members.flatMap(member => {
      const agent = run.agents.get(member.id);
      run.agents.delete(member.id);
      run.sentAttachments.delete(member.id);
      return agent ? [agent] : [];
    });
    await Promise.allSettled(agents.map(agent => agent.then(handle => handle.dispose())));
  }

  private releaseAgents(run: Run): Promise<void> {
    if (run.cleanup) return run.cleanup;
    const agents = [...run.agents.values()];
    run.agents.clear();
    const cleanup = Promise.allSettled(agents.map(agent => agent.then(handle => handle.dispose()))).then(() => undefined);
    run.cleanup = cleanup;
    void cleanup.finally(() => { run.cleanup = undefined; });
    return cleanup;
  }

  private async endEarly(sessionId: string, finalize: boolean, reason: string): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    if (terminalPhases.has(session.phase)) return structuredClone(session);
    const run = this.runs.get(sessionId);
    if (run?.direct) {
      // Stopping a direct reply only interrupts the answer; the finished run it followed stays as it was.
      run.abort.abort();
      await run.work;
      return structuredClone(session);
    }
    const finish = () => {
      session.pendingHumanGate = null;
      if (finalize) {
        const graph = session.workflowSnapshot && !this.isStandard(session.workflowSnapshot);
        if (graph && !session.deliverable) {
          const stages = session.messages.slice(run?.messageOffset ?? 0).filter(message =>
            message.senderType === 'agent' && message.nodeId && message.phase !== 'consensus_gate' && !message.error && message.content.trim());
          const latest = stages.at(-1);
          const messages = latest ? stages.filter(message => message.nodeId === latest.nodeId && message.round === latest.round) : [];
          this.updateDeliverable(session, ensureDeliverableFromMessages(session, messages), session.moderatorId);
        }
        this.selectWorkflowNode(session, 'finalize');
        this.setPhase(session, 'finalizing');
        this.ensureDeliverable(session);
        this.complete(session, 'The user finalized the available draft.', reason);
      } else {
        session.stopReason = reason;
        session.completedAt = Date.now();
        this.setPhase(session, 'stopped', reason);
        this.sync(session);
      }
    };
    if (!run) finish();
    else {
      if (!run.terminal) {
        run.terminal = Promise.resolve().then(async () => {
          await Promise.allSettled([run.work, this.releaseAgents(run)]);
          finish();
        }).finally(() => {
          if (this.runs.get(sessionId) === run) this.runs.delete(sessionId);
        });
        run.abort.abort();
        run.pause?.release();
      }
      await run.terminal;
    }
    return structuredClone(session);
  }

  private addMessage(
    session: ParliamentSession,
    senderType: 'system' | 'user',
    content: string,
    attachments?: ChatAttachment[],
    floor?: FloorMarker,
  ): ParliamentMessage {
    const now = Date.now();
    const message: ParliamentMessage = {
      id: randomUUID(), sessionId: session.id, phase: session.phase, round: session.currentRound,
      nodeId: session.currentNodeId, nodeLabel: session.currentNodeLabel,
      senderType, senderName: senderType === 'user' ? 'User' : floor?.kind === 'memo' ? t('chat.floor.memo') : 'Parliament', content, thinking: '',
      toolEvents: [], attachments: attachments?.length ? attachments : undefined, streaming: false, createdAt: now, completedAt: now,
      ...(floor ? { floor } : {}),
    };
    session.messages.push(message);
    this.save(session);
    this.publish(session, { type: 'message_started', sessionId: session.id, message });
    this.publish(session, { type: 'message_completed', sessionId: session.id, message });
    return message;
  }

  private ensureDeliverable(session: ParliamentSession): void {
    if (session.deliverable) return;
    const drafts = session.messages.filter(message => message.phase === 'blind_draft' && !message.error && message.content.trim())
      .map(message => `## ${message.senderName}\n\n${message.content.trim()}`);
    this.updateDeliverable(session, [`# ${session.title}`, session.topic, ...drafts].join('\n\n'), session.moderatorId);
  }

  private updateDeliverable(session: ParliamentSession, value: string | undefined, memberId: string): void {
    if (!value?.trim() || value === session.deliverable?.markdown) return;
    const authorName = session.members.find((m) => m.id === memberId)?.displayName || memberId;
    const deliverable = {
      version: (session.deliverable?.version ?? 0) + 1, round: session.currentRound,
      title: session.title, markdown: value, updatedBy: authorName, updatedAt: Date.now(),
    };
    session.deliverable = deliverable;
    session.deliverableHistory.push(deliverable);
    this.save(session);
    this.publish(session, { type: 'deliverable_updated', sessionId: session.id, deliverable });
  }

  private complete(session: ParliamentSession, summary: string, stopReason: string): void {
    session.pendingHumanGate = null;
    session.finalSummary = summary;
    session.stopReason = stopReason;
    session.completedAt = Date.now();
    // The first delivery hands the chamber over to direct chat, so follow-up questions do not rerun the council.
    // A mode the user has chosen before (including switching back to the council) is left alone.
    session.conversationMode ??= 'direct';
    this.setPhase(session, 'completed', stopReason);
    this.publish(session, { type: 'session_completed', sessionId: session.id, summary, stopReason });
    this.sync(session);
  }

  private setPhase(session: ParliamentSession, phase: ParliamentPhase, detail?: string): void {
    session.phase = phase;
    this.save(session);
    this.publish(session, { type: 'phase_changed', sessionId: session.id, phase, round: session.currentRound, detail,
      nodeId: session.currentNodeId, nodeLabel: session.currentNodeLabel });
  }

  private sync(session: ParliamentSession): void {
    this.save(session);
    this.publish(session, { type: 'session_updated', session });
  }

  private save(session: ParliamentSession): void {
    session.updatedAt = Date.now();
    this.store.saveSession(session);
  }

  private publish(session: ParliamentSession, event: ParliamentStreamEvent): void {
    this.store.appendEvent(session.id, event);
    this.emit(structuredClone(event));
  }
}
