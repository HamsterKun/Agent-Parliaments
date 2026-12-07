import { randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import path from 'node:path';
import type { ModeratorDecision } from '../../shared/protocol';
import type {
  CreateParliamentInput, MemberConfig, MemberVote, ParliamentMessage, ParliamentPhase, ParliamentSession,
  ParliamentStreamEvent,
} from '../../shared/types';
import type { HarnessRegistry } from '../harnesses/registry';
import type { HarnessAgentSession } from '../harnesses/types';
import type { ParliamentStore } from '../storage/store';
import { parseMemberVote, parseModeratorDecision } from './parser';
import { blindDraftPrompt, critiquePrompt, finalizePrompt, moderatorPrompt, systemInstructions, votePrompt } from './prompts';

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
  work: Promise<void>;
  userRevision: number;
  pause?: Pause;
  cleanup?: Promise<void>;
  terminal?: Promise<void>;
}

const terminalPhases = new Set<ParliamentPhase>(['completed', 'stopped', 'error']);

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

  constructor(
    private readonly registry: HarnessRegistry,
    private readonly store: ParliamentStore,
    private readonly emit: (event: ParliamentStreamEvent) => void,
    private readonly defaultWorkspaceDir = process.cwd(),
  ) {}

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
    const topic = input.topic.trim();
    if (!title || !topic) throw new Error('A parliament needs a title and topic');
    if (input.members.length < 2 || !input.members[input.moderatorIndex]) {
      throw new Error('A parliament needs a moderator and at least one voting member');
    }
    const maxRounds = input.maxRounds ?? 5;
    if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new Error('maxRounds must be a positive integer');
    const members = input.members.map((member, index): MemberConfig => ({
      ...member, id: randomUUID(), isModerator: index === input.moderatorIndex,
    }));
    const now = Date.now();
    const session: ParliamentSession = {
      id: randomUUID(), title, topic, members, moderatorId: members[input.moderatorIndex].id,
      acceptanceCriteria: input.acceptanceCriteria?.trim() ?? '',
      workspaceDir: path.resolve(input.workspaceDir?.trim() || this.defaultWorkspaceDir),
      phase: 'idle', currentRound: 0, maxRounds, messages: [], votes: {}, deliverable: null,
      deliverableHistory: [], createdAt: now, updatedAt: now,
    };
    this.sync(session);
    return input.autoStart ? this.startSession(session.id) : structuredClone(session);
  }

  async startSession(sessionId: string): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    if (!this.runs.has(sessionId) && session.phase !== 'paused' && !terminalPhases.has(session.phase)) {
      this.launch(session);
    }
    return structuredClone(session);
  }

  async pauseSession(sessionId: string): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    const run = this.runs.get(sessionId);
    if (run && !run.abort.signal.aborted && !run.pause && !terminalPhases.has(session.phase)) this.pause(run, false);
    return structuredClone(session);
  }

  async resumeSession(sessionId: string): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    if (session.phase === 'paused') {
      const run = this.runs.get(sessionId);
      if (run) this.resume(run);
      else this.launch(session);
    }
    return structuredClone(session);
  }

  async stopSession(sessionId: string, reason = 'stopped_by_user'): Promise<ParliamentSession> {
    return this.endEarly(sessionId, false, reason);
  }

  async forceFinalizeSession(sessionId: string): Promise<ParliamentSession> {
    return this.endEarly(sessionId, true, 'force_finalized');
  }

  async interjectSession(sessionId: string, message: string): Promise<ParliamentSession> {
    const session = this.requireSession(sessionId);
    const content = message.trim();
    if (!content) throw new Error('An interjection cannot be empty');
    const run = this.runs.get(sessionId);
    if (terminalPhases.has(session.phase) || run?.abort.signal.aborted) return structuredClone(session);
    if (run) run.userRevision++;
    this.addMessage(session, 'user', content);
    if (run?.pause?.waitingForUser) this.resume(run);
    else if (!run && session.phase === 'paused') this.launch(session);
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

  private launch(session: ParliamentSession): void {
    for (const message of session.messages.filter(message => message.streaming)) {
      message.streaming = false;
      message.error = 'Turn interrupted by a previous shutdown';
      message.completedAt = Date.now();
    }
    const run: Run = { session, abort: new AbortController(), agents: new Map(), userRevision: 0, work: Promise.resolve() };
    setMaxListeners(0, run.abort.signal);
    this.runs.set(session.id, run);
    run.work = Promise.resolve().then(() => this.run(run)).catch(async error => {
      if (run.abort.signal.aborted) return;
      await this.releaseAgents(run);
      if (run.abort.signal.aborted) return;
      session.error = error instanceof Error ? error.message : String(error);
      session.completedAt = Date.now();
      this.setPhase(session, 'error', session.error);
      this.publish(session, { type: 'session_error', sessionId: session.id, error: session.error });
      this.sync(session);
    }).finally(() => {
      if (!run.terminal) this.runs.delete(session.id);
    });
    if (session.currentRound === 0) this.setPhase(session, 'briefing');
    else this.setPhase(session, 'critique_refine');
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
    run.pause = undefined;
    this.setPhase(run.session, pause.from);
    pause.release();
  }

  private async checkpoint(run: Run): Promise<void> {
    while (run.pause && !run.abort.signal.aborted) await run.pause.resumed;
    run.abort.signal.throwIfAborted();
  }

  private async run(run: Run): Promise<void> {
    const { session } = run;
    const moderator = session.members.find(member => member.id === session.moderatorId);
    if (!moderator) throw new Error('Session moderator is missing');
    const voters = session.members.filter(member => member.id !== moderator.id);
    if (!voters.length) throw new Error('Session has no voting members');

    await this.checkpoint(run);
    if (session.currentRound === 0) {
      this.addMessage(session, 'system', session.topic);
      session.currentRound = 1;
    }
    if (session.currentRound === 1) {
      const drafted = new Set(session.messages.filter(message => message.phase === 'blind_draft' && message.completedAt && !message.error)
        .map(message => message.memberId));
      const remaining = voters.filter(member => !drafted.has(member.id));
      if (remaining.length) {
        this.setPhase(session, 'blind_draft');
        const prompt = blindDraftPrompt(session);
        await Promise.all(remaining.map(member => this.turn(run, member, 'blind_draft', prompt)));
        await this.checkpoint(run);
      }
    }

    let nextSpeakers: ModeratorDecision['nextSpeakers'] = [];
    while (session.currentRound <= session.maxRounds) {
      this.setPhase(session, 'critique_refine');
      if (session.currentRound > 1) {
        const selected = new Map(nextSpeakers.map(speaker => [speaker.memberId, speaker.focusPrompt]));
        const critics = voters.filter(member => selected.has(member.id));
        await Promise.all((critics.length ? critics : voters).map(member =>
          this.turn(run, member, 'critique_refine', critiquePrompt(session, selected.get(member.id)))));
        await this.checkpoint(run);
      }

      const { decision, revision } = await this.moderate(run, moderator);
      await this.checkpoint(run);
      nextSpeakers = decision.nextSpeakers;

      if (session.deliverable && (decision.action === 'CALL_VOTE' || decision.action === 'FINALIZE')) {
        const approved = await this.vote(run, voters);
        await this.checkpoint(run);
        if (approved && revision === run.userRevision) {
          this.setPhase(session, 'finalizing');
          let summary = decision.finalReason?.trim() || decision.summary;
          if (decision.action === 'CALL_VOTE') {
            const message = await this.turn(run, moderator, 'finalizing', finalizePrompt(session));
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
      const message = await this.turn(run, moderator, 'critique_refine', moderatorPrompt(session, feedback, afterUserReply));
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
    session.votes = {};
    this.setPhase(session, 'consensus_gate');
    this.sync(session);
    const prompt = votePrompt(session);
    const votes = await Promise.all(voters.map(async member => {
      const message = await this.turn(run, member, 'consensus_gate', prompt);
      run.abort.signal.throwIfAborted();
      const payload = (message.error ? null : parseMemberVote(message.content)) ?? {
        verdict: 'abstain', summary: 'No valid structured vote was received.', blockingObjections: [],
      };
      const vote: MemberVote = { ...payload, memberId: member.id, round: session.currentRound, updatedAt: Date.now() };
      message.vote = vote;
      session.votes[member.id] = vote;
      this.sync(session);
      this.publish(session, { type: 'vote_recorded', sessionId: session.id, vote });
      return vote;
    }));
    return votes.every(vote => vote.verdict === 'approve' && vote.blockingObjections.length === 0);
  }

  private getAgent(run: Run, member: MemberConfig): Promise<HarnessAgentSession> {
    let pending = run.agents.get(member.id);
    if (!pending) {
      const { session } = run;
      pending = this.registry.getAdapter(member.harnessId).createSession({
        sessionKey: session.id, memberId: member.id, memberName: member.displayName, modelId: member.modelId,
        effort: member.effort, cwd: session.workspaceDir, sandbox: member.sandbox, systemInstructions: systemInstructions(member),
      });
      run.agents.set(member.id, pending);
    }
    return pending;
  }

  private async turn(run: Run, member: MemberConfig, phase: ParliamentPhase, prompt: string): Promise<ParliamentMessage> {
    await this.checkpoint(run);
    const { session } = run;
    const signal = run.abort.signal;
    const message: ParliamentMessage = {
      id: randomUUID(), sessionId: session.id, round: session.currentRound, phase, senderType: 'agent',
      memberId: member.id, senderName: member.displayName, harnessId: member.harnessId, modelId: member.modelId,
      effort: member.effort, isModerator: member.isModerator, content: '', thinking: '', toolEvents: [],
      createdAt: Date.now(), streaming: true,
    };
    session.messages.push(message);
    this.save(session);
    this.publish(session, { type: 'message_started', sessionId: session.id, message });

    let agent: Promise<HarnessAgentSession> | undefined;
    const streaming = () => message.streaming && !signal.aborted;
    try {
      signal.throwIfAborted();
      agent = this.getAgent(run, member);
      const operation = agent.then(handle => {
        signal.throwIfAborted();
        return handle.sendTurn(prompt, {
          onDelta: delta => {
            if (!streaming()) return;
            message.content += delta;
            this.publish(session, { type: 'message_delta', sessionId: session.id, messageId: message.id, delta });
          },
          onThinking: delta => {
            if (!streaming()) return;
            message.thinking += delta;
            this.publish(session, { type: 'thinking_delta', sessionId: session.id, messageId: message.id, delta });
          },
          onToolActivity: activity => {
            if (!streaming()) return;
            message.toolEvents.push(activity);
            this.publish(session, { type: 'tool_activity', sessionId: session.id, messageId: message.id, activity });
          },
        }, signal);
      });
      const result = await withAbort(operation, signal);
      message.content = result.text || message.content;
      message.thinking = result.thinking || message.thinking;
      if (result.toolEvents.length) message.toolEvents = result.toolEvents;
      if (result.aborted) throw new Error('Turn interrupted');
    } catch (error) {
      message.error = signal.aborted ? 'Turn interrupted' : (error instanceof Error ? error.message : String(error));
      if (!signal.aborted && agent) {
        await Promise.allSettled([agent.then(handle => handle.dispose())]);
        if (run.agents.get(member.id) === agent) run.agents.delete(member.id);
      }
    } finally {
      message.streaming = false;
      message.completedAt = Date.now();
      this.save(session);
      this.publish(session, { type: 'message_completed', sessionId: session.id, message });
    }
    return message;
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
    const finish = () => {
      if (finalize) {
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
        }).finally(() => this.runs.delete(sessionId));
        run.abort.abort();
        run.pause?.release();
      }
      await run.terminal;
    }
    return structuredClone(session);
  }

  private addMessage(session: ParliamentSession, senderType: 'system' | 'user', content: string): void {
    const now = Date.now();
    const message: ParliamentMessage = {
      id: randomUUID(), sessionId: session.id, phase: session.phase, round: session.currentRound,
      senderType, senderName: senderType === 'user' ? 'User' : 'Parliament', content, thinking: '',
      toolEvents: [], streaming: false, createdAt: now, completedAt: now,
    };
    session.messages.push(message);
    this.save(session);
    this.publish(session, { type: 'message_started', sessionId: session.id, message });
    this.publish(session, { type: 'message_completed', sessionId: session.id, message });
  }

  private ensureDeliverable(session: ParliamentSession): void {
    if (session.deliverable) return;
    const drafts = session.messages.filter(message => message.phase === 'blind_draft' && !message.error && message.content.trim())
      .map(message => `## ${message.senderName}\n\n${message.content.trim()}`);
    this.updateDeliverable(session, [`# ${session.title}`, session.topic, ...drafts].join('\n\n'), session.moderatorId);
  }

  private updateDeliverable(session: ParliamentSession, value: string | undefined, memberId: string): void {
    if (!value?.trim() || value === session.deliverable?.markdown) return;
    const deliverable = {
      version: (session.deliverable?.version ?? 0) + 1, round: session.currentRound,
      title: session.title, markdown: value, updatedBy: memberId, updatedAt: Date.now(),
    };
    session.deliverable = deliverable;
    session.deliverableHistory.push(deliverable);
    this.save(session);
    this.publish(session, { type: 'deliverable_updated', sessionId: session.id, deliverable });
  }

  private complete(session: ParliamentSession, summary: string, stopReason: string): void {
    session.finalSummary = summary;
    session.stopReason = stopReason;
    session.completedAt = Date.now();
    this.setPhase(session, 'completed', stopReason);
    this.publish(session, { type: 'session_completed', sessionId: session.id, summary, stopReason });
    this.sync(session);
  }

  private setPhase(session: ParliamentSession, phase: ParliamentPhase, detail?: string): void {
    session.phase = phase;
    this.save(session);
    this.publish(session, { type: 'phase_changed', sessionId: session.id, phase, round: session.currentRound, detail });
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
