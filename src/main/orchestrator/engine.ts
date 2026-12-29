import { createHash, randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ModeratorDecision } from '../../shared/protocol';
import type {
  TextReference, ChatAttachment, CodeChangesResult, CodeCheckResult, CreateParliamentInput, DispatchPromptInput, MemberConfig, MemberVote, ParliamentMessage,
  AgentThread, GroupCall, ParliamentPhase, ParliamentSession, ParliamentStreamEvent, SessionKind, UpdateParliamentInput,
} from '../../shared/types';
import {
  builtInWorkflowPresets, CHECK_DEFAULT_TIMEOUT_MINUTES, DEFAULT_WORKFLOW_ID, defaultWorkflowId, workflowKind,
  type HumanGateDecision, type WorkflowNode, type WorkflowNodeType, type WorkflowPreset,
} from '../../shared/workflow';
import { detectCheckCommand, runCheckCommand, WorkspaceGit } from '../code/workspace-git';
import { getLocale, t } from '../../shared/i18n';
import { canEditWorkspace } from '../../shared/code-seats';
import { availableAgainAt } from '../../shared/quota';
import { quotaProblem } from '../harnesses/quota';
import { GROUP_RELAY_LIMIT, isGroup, ownFolderOf, tracksChanges, withOwnFolders, withUniqueNames } from '../../shared/group';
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
  blindDraftPrompt, collectSessionAttachments, critiquePrompt, DIRECT_REPLY_HISTORY, directReplyPrompt, finalizePrompt, formatCodeContext,
  moderatorPrompt, setCodeContext, systemInstructions, votePrompt, PROTOCOL_FENCE, protocolRepairPrompt, type ProtocolKind,
} from './prompts';
import { validAvatar } from '../../shared/avatars';
import { groupPrompt, type ReadMark } from './group-prompts';
import { findMentionedMember, findMentionedMembers, mentionsEveryone } from '../../shared/mentions';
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
  /** Group chat: turns members have passed among themselves since the user last spoke */
  relays?: number;
  /** Group chat: has the group look again at who can speak */
  wake?: () => void;
  /** Turns in a row each member has failed, for whatever reason */
  failures: Map<string, number>;
}

/**
 * A group's open CLI conversations. They outlive a run (which ends whenever nobody is left to speak), so the next
 * message only has to carry what is new, also for the engines that cannot reopen a conversation later.
 */
interface GroupAgents {
  agents: Run['agents'];
  agentConfigs: Run['agentConfigs'];
  /** What each open conversation has been given of the chat */
  seen: Map<string, ReadMark>;
  /** Members whose engine has nothing left, with the settings it was found under: they are not called until something changes */
  spent: Map<string, string>;
  idle?: ReturnType<typeof setTimeout>;
}

/** How long a quiet group keeps its CLIs open */
const GROUP_IDLE_MS = 30 * 60_000;
/** A member's conversation is given up for a new one once this many turns in a row have failed in it */
const GROUP_THREAD_FAILURES = 3;

/** A council waits for the user once a member has failed this many turns in a row: calling it again and again helps nobody */
const MEMBER_FAILURES = 3;

/** How long the notice that a quota is used up waits for the engine to say when it comes back */
const QUOTA_WAIT_MS = 8_000;

/** "18:20", or with the date when that is not today */
function clockTime(at: number): string {
  const today = new Date(at).toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(getLocale(), {
    ...(today ? {} : { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit',
  }).format(at);
}

/** How a turn's prompt is delivered, where it is not the self-contained kind a council uses */
interface Delivery {
  attachments: ChatAttachment[];
  /** What to send if the seat's conversation turns out to be gone (see `TurnCallbacks.restartPrompt`) */
  restartPrompt?: string;
}

const terminalPhases = new Set<ParliamentPhase>(['completed', 'stopped', 'error']);

/** Turns skipped because the member's seat was removed while the discussion was paused: never shown or counted */
const vacatedTurns = new WeakSet<ParliamentMessage>();

/** Everything an agent session is created from; when it changes the session has to be replaced */
/** Where a member works: the workspace, or its own folder inside it */
function memberDir(session: ParliamentSession, member: MemberConfig): string {
  const folder = ownFolderOf(member);
  return folder ? path.join(session.workspaceDir, folder) : session.workspaceDir;
}

/** Whether a member's files are everyone's: only one such member works at a time */
const writesToShared = (member: MemberConfig) => canEditWorkspace(member) && !ownFolderOf(member);

/** Makes a member's own folder where it is missing. Not the workspace around it: that one being gone is a problem to report. */
function openOwnFolder(session: ParliamentSession, member: MemberConfig): void {
  const folder = ownFolderOf(member);
  if (!folder) return;
  const dir = memberDir(session, member);
  try {
    mkdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!statSync(dir).isDirectory()) throw new Error(t('error.group.folderTaken', { name: folder }));
  }
}

function agentSignature(session: ParliamentSession, member: MemberConfig): string {
  return JSON.stringify([member.harnessId, member.modelId, member.effort, member.contextWindow, member.sandbox,
    member.apiConfig?.baseUrl ?? '', member.apiConfig?.apiKey ?? '', systemInstructions(member, session.kind),
    // A group's conversations stay open between runs, during which its folder can change
    ...(isGroup(session) ? [memberDir(session, member)] : [])]);
}

/** Under which name a seat's CLI conversation is kept. A group member has one per engine, for as long as the group exists. */
function threadSlot(session: ParliamentSession, member: Pick<MemberConfig, 'id' | 'harnessId'>): string {
  return isGroup(session) ? `${member.id}:${member.harnessId}` : member.id;
}

/**
 * What a seat's CLI conversation depends on: a conversation started under other settings is not continued. In a group
 * it always is, so the engine's own history holds one entry per member; the member is told what has changed instead.
 */
function threadKey(session: ParliamentSession, member: MemberConfig): string {
  if (isGroup(session)) return 'group';
  return JSON.stringify([agentSignature(session, member), session.kind ?? 'discussion', session.workspaceDir]);
}

function defaultRole(isModerator: boolean): string {
  return t(isModerator ? 'member.defaultModeratorRole' : 'member.defaultRole');
}

function withModerator(member: MemberConfig, isModerator: boolean): MemberConfig {
  const role = member.role.trim();
  return {
    ...member,
    isModerator,
    role: !role || (isModerator !== member.isModerator && role === defaultRole(member.isModerator))
      ? defaultRole(isModerator)
      : role,
  };
}

function validateContextWindow(window: number | undefined): number | undefined {
  if (window !== undefined && (!Number.isSafeInteger(window) || window < 1)) {
    throw new Error(t('error.member.contextWindowInvalid'));
  }
  return window;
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
/**
 * Code sessions wait longer on silence: a build, an install or a test run can go minutes without a line of output.
 * These multiply the limits above.
 */
const CODE_STALL_FACTOR = 3;
const CODE_UNFINISHED_FACTOR = 2;

/** Starting any program in a folder that is gone fails as if the program were missing ("spawn node.exe ENOENT") */
function missingWorkspace(text: string, dir: string): string | undefined {
  return /ENOENT/.test(text) && !existsSync(dir) ? t('error.workspace.missing', { dir }) : undefined;
}

/** A short reason for the UI and prompts when git cannot track a workspace */
function gitProblem(error: unknown, dir: string): string {
  const text = error instanceof Error ? error.message : String(error);
  const missing = missingWorkspace(text, dir);
  if (missing) return missing;
  if (/ENOENT|not recognized|not found/i.test(text) && /git/i.test(text)) return t('code.unavailable.noGit');
  return text.split('\n')[0].slice(0, 240);
}

/** A check run as the members read it (the chat shows it from the structured result) */
function describeCheck(check: CodeCheckResult): string {
  if (check.error === 'no_command') return 'Checks: skipped, no test or build command was found for this project. Add one in the workflow\'s checks step.';
  const seconds = Math.round(check.durationMs / 100) / 10;
  const verdict = check.passed ? `passed (${seconds} s)`
    : check.timedOut ? `timed out after ${seconds} s`
    : check.error ? `could not run (${check.error})`
    : `failed with exit code ${check.exitCode} (${seconds} s)`;
  const output = check.output.length > 4_000 ? `…${check.output.slice(-4_000)}` : check.output;
  return [`Checks \`${check.command}\`: ${verdict}`, output ? `\`\`\`text\n${output}\n\`\`\`` : ''].filter(Boolean).join('\n\n');
}

function withAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export class ParliamentOrchestrator {
  private pendingOperations = 0;

  get busy(): boolean {
    return this.runs.size > 0 || this.pendingOperations > 0;
  }

  private readonly runs = new Map<string, Run>();
  /** Code sessions' change tracking, one per session and workspace */
  private readonly gits = new Map<string, { dir: string; git: WorkspaceGit }>();
  /** Baselines being taken, by session */
  private readonly baselines = new Map<string, Promise<void>>();
  private readonly groups = new Map<string, GroupAgents>();
  /** Engines a group has used without a sign-in problem, so messages do not wait for the check every time */
  private readonly groupReady = new Set<string>();
  /** How long a quiet turn is given before it is accepted (complete block) or abandoned (no output at all). */
  readonly timing = { settleMs: TURN_SETTLE_MS, stallMs: TURN_STALL_MS, unfinishedMs: TURN_UNFINISHED_MS };

  constructor(
    private readonly registry: HarnessRegistry,
    private readonly store: ParliamentStore,
    private readonly emit: (event: ParliamentStreamEvent) => void,
    private readonly defaultWorkspaceDir = process.cwd(),
    private readonly workflowStore?: WorkflowStore,
    /** Tells the user, wherever they are, that a session has stopped and waits for them */
    private readonly notify?: (session: ParliamentSession, text: string) => void,
  ) {
    for (const session of store.listSessions()) {
      if (session.phase === 'group_chat') {
        // Members cut short by a shutdown: whoever was waiting is not called up again unasked
        session.phase = 'idle';
        session.groupQueue = [];
        this.closeInterruptedMessages(session);
        this.save(session);
        continue;
      }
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

  /** The preset with this id; a missing one (deleted since) falls back to the default for the session's kind */
  private resolvePreset(id?: string, kind?: SessionKind): WorkflowPreset {
    const fallback = defaultWorkflowId(kind === 'code' ? 'code' : 'discussion');
    const builtIns = builtInWorkflowPresets();
    return this.workflowStore?.resolvePreset(id, fallback)
      ?? (builtIns.find(preset => preset.id === id) ?? builtIns.find(preset => preset.id === fallback) ?? builtIns[0]);
  }

  /** A preset the session can run: code workflows (they edit and check files) belong to code sessions, the rest to discussions */
  private presetFor(session: Pick<ParliamentSession, 'kind'>, id?: string): WorkflowPreset {
    const kind = session.kind ?? 'discussion';
    const preset = this.resolvePreset(id, kind);
    if (workflowKind(preset) !== kind) {
      throw new Error(t(kind === 'code' ? 'error.workflow.discussionInCode' : 'error.workflow.codeInDiscussion', { name: preset.name }));
    }
    return preset;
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
    const kind: SessionKind = input.kind === 'code' || input.kind === 'group' ? input.kind : 'discussion';
    const maxRounds = input.maxRounds ?? (kind === 'group' ? GROUP_RELAY_LIMIT : 5);
    // A group has nothing to start: it answers when somebody speaks
    const autoStart = input.autoStart && kind !== 'group';
    if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new Error('maxRounds must be a positive integer');
    if (autoStart) {
      if (!topic) throw new Error(t('error.session.topicRequiredForAutoStart'));
      if (rawMembers.length < 2) throw new Error(t('error.session.needTwoMembersWithModerator'));
    }
    const modIndex =
      rawMembers.length > 0
        ? Math.min(Math.max(input.moderatorIndex ?? 0, 0), rawMembers.length - 1)
        : -1;
    const seated = rawMembers.map((member, index): MemberConfig => ({
      ...member,
      id: randomUUID(),
      isModerator: index === modIndex,
      role: member.role.trim() || (kind === 'group' ? t('group.position.member') : defaultRole(index === modIndex)),
      contextWindow: validateContextWindow(member.contextWindow),
      avatar: validAvatar(member.avatar),
      ownFolder: kind === 'group' ? member.ownFolder : undefined,
    }));
    const members = kind === 'group' ? withOwnFolders(withUniqueNames(seated)) : seated;
    const now = Date.now();
    const id = randomUUID();
    // Without a chosen folder, each discussion gets its own folder in the app's data, so whatever the agents
    // write stays together, is counted under Storage, and is removed with the discussion.
    const chosenDir = input.workspaceDir?.trim();
    const managedDir = chosenDir ? undefined : this.store.managedWorkspace(id) ?? undefined;
    const session: ParliamentSession = {
      id,
      kind,
      title,
      topic,
      members,
      moderatorId: modIndex >= 0 ? members[modIndex].id : '',
      acceptanceCriteria: input.acceptanceCriteria?.trim() ?? '',
      workspaceDir: path.resolve(chosenDir || managedDir || this.defaultWorkspaceDir),
      ...(managedDir ? { workspaceManaged: true } : {}),
      phase: 'idle',
      ...(kind === 'group' ? {} : { workflowId: this.presetFor({ kind }, input.workflowId ?? defaultWorkflowId(kind)).id }),
      currentRound: 0,
      maxRounds,
      messages: [],
      votes: {},
      deliverable: null,
      deliverableHistory: [],
      createdAt: now,
      updatedAt: now,
    };
    if (autoStart) {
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
    const group = isGroup(session);
    // A group takes changes while it talks; only a member who is speaking right now is left as they are
    const isRunning = !group && Boolean(activeRun && !activeRun.pause && !activeRun.abort.signal.aborted);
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
      this.moveWorkspace(session, path.resolve(patch.workspaceDir.trim()));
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
        contextWindow: validateContextWindow(m.contextWindow),
        role: m.role,
        isModerator: Boolean(m.isModerator),
        sandbox: m.sandbox,
        ...(m.codePart ? { codePart: m.codePart } : {}),
        ...(group && m.ownFolder ? { ownFolder: m.ownFolder } : {}),
        apiConfig: m.apiConfig
          ? {
              baseUrl: m.apiConfig.baseUrl.trim(),
              apiKey: m.apiConfig.apiKey.trim(),
            }
          : undefined,
        customInstructions: m.customInstructions?.trim() || undefined,
        // Only changed through `avatars`, so an edit based on an older member list cannot undo it
        avatar: session.members.find(current => current.id === m.id)?.avatar,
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

      if (group) {
        this.updateGroupMembers(session, nextMembers, resolvedModId);
        activeRun?.wake?.();
      } else session.members = nextMembers.map(m => withModerator(m, m.id === resolvedModId));
      session.moderatorId = resolvedModId;
    } else if (patch.moderatorId !== undefined) {
      if (isRunning) {
        throw new Error(t('error.session.pauseBeforeModerator'));
      }
      if (session.members.some((m) => m.id === patch.moderatorId)) {
        session.moderatorId = patch.moderatorId;
        // In a group the lead only takes unaddressed messages: nobody's position changes with it
        session.members = session.members.map(m => group
          ? { ...m, isModerator: m.id === patch.moderatorId } : withModerator(m, m.id === patch.moderatorId));
      }
    }

    for (const member of session.members) {
      const avatar = patch.avatars?.[member.id];
      if (avatar !== undefined) member.avatar = validAvatar(avatar);
    }

    if (patch.workflowId !== undefined && !group) {
      session.workflowId = this.presetFor(session, patch.workflowId).id;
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
    if (isGroup(session)) return this.dispatchToGroup(session, content, attachments, input.references);
    const newWorkflow = input.workflowId === undefined ? undefined : this.presetFor(session, input.workflowId).id;
    if (newWorkflow && session.phase !== 'idle' && session.phase !== 'paused' && !terminalPhases.has(session.phase)
      && newWorkflow !== (session.workflowId ?? defaultWorkflowId(session.kind === 'code' ? 'code' : 'discussion'))) {
      throw new Error(t('error.session.pauseBeforePreset'));
    }

    const directReply = terminalPhases.has(session.phase) && session.conversationMode === 'direct' && !newWorkflow;
    const startsCouncil = session.phase === 'idle' || (terminalPhases.has(session.phase) && !directReply);
    const restartsCouncil = session.phase === 'paused' && !session.pendingHumanGate && !this.runs.has(sessionId);
    const workspaceDir = input.workspaceDir?.trim() ? path.resolve(input.workspaceDir.trim()) : undefined;
    if (startsCouncil && session.members.length < 2) {
      throw new Error(t(session.phase === 'idle' ? 'error.session.membersBeforeDispatch' : 'error.session.membersBeforeRefine'));
    }
    // A preset edited since it was chosen may no longer suit this session: say so before anything starts
    if (startsCouncil || restartsCouncil) this.presetFor(session, newWorkflow ?? session.workflowId);
    if (startsCouncil || restartsCouncil) session = await this.checkLaunch(session, workspaceDir);

    if (input.acceptanceCriteria !== undefined) {
      session.acceptanceCriteria = input.acceptanceCriteria.trim();
    }
    if (workspaceDir) this.moveWorkspace(session, workspaceDir);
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
        session.members = session.members.map((m, i) => withModerator(m, i === 0));
      }
      session.topic = effectiveTopic;
      this.addUserMessage(session, content, attachments, input.references);
      this.launch(session);
      return structuredClone(session);
    }

    // Case 2a: Direct chat after a run -> the moderator, or the member addressed with @Name, answers on its own
    if (directReply) {
      const member = findMentionedMember(content, session.members)
        ?? session.members.find(candidate => candidate.id === session.moderatorId) ?? session.members[0];
      if (!member) throw new Error(t('error.session.membersBeforeRefine'));
      this.validateMembersForRun({ ...session, members: [member] });
      this.launchDirect(session, member, content, attachments, input.references);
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
      const preset = this.resolvePreset(session.workflowId, session.kind);
      if (this.isStandard(preset) && (!session.workflowSnapshot || this.isStandard(session.workflowSnapshot))) {
        if (session.currentRound >= session.maxRounds) session.maxRounds = session.currentRound + 3;
        else if (session.currentRound > 0) session.currentRound += 1;
      }
      this.addUserMessage(session, content, attachments, input.references);
      this.sync(session);
      this.launch(session, preset);
      return structuredClone(session);
    }

    // Case 3: Running or Paused -> standard live interjection
    if (newWorkflow && session.phase === 'paused') {
      session.workflowId = newWorkflow;
      this.sync(session);
    }
    const result = this.applyInterjection(session, content, attachments, input.references);
    this.sync(session);
    return result;
  }

  async startSession(sessionId: string): Promise<ParliamentSession> {
    let session = this.requireSession(sessionId);
    if (isGroup(session)) return structuredClone(session);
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
      else if (isGroup(session)) this.launchGroup(session);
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
    if (isGroup(session)) return this.dispatchToGroup(session, content, list);
    if (session.phase === 'paused' && !session.pendingHumanGate && !this.runs.has(sessionId)) {
      session = await this.checkLaunch(session);
    }
    return this.applyInterjection(session, content, list);
  }

  private applyInterjection(session: ParliamentSession, content: string, list?: ChatAttachment[], references?: TextReference[]): ParliamentSession {
    const run = this.runs.get(session.id);
    if (terminalPhases.has(session.phase) || run?.abort.signal.aborted) return structuredClone(session);
    if (session.pendingHumanGate) return this.decideHumanGate(session.id, 'reject', content, list, references);
    if (run) run.userRevision++;
    this.addUserMessage(session, content, list, references);
    if (run?.pause?.waitingForUser) this.resume(run);
    else if (!run && session.phase === 'paused') this.launch(session);
    return structuredClone(session);
  }

  async resolveHumanGate(sessionId: string, decision: HumanGateDecision, feedback?: string, references?: TextReference[]): Promise<ParliamentSession> {
    return this.decideHumanGate(sessionId, decision, feedback?.trim(), undefined, references);
  }

  private decideHumanGate(sessionId: string, decision: HumanGateDecision, feedback?: string, attachments?: ChatAttachment[], references?: TextReference[]): ParliamentSession {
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
      this.addUserMessage(session, feedback || (attachments?.length ? '' : t('session.defaultRejectFeedback')), attachments, references);
      run.userRevision++;
    }
    resolve(decision);
    this.resume(run);
    this.sync(session);
    return structuredClone(session);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const session = this.getSession(sessionId);
    if (!session) return false;
    await this.stopSession(sessionId, 'deleted');
    if (isGroup(session)) await this.releaseGroup(sessionId);
    if (tracksChanges(session)) await this.gitFor(session).forget(session.id).catch(() => undefined);
    this.gits.delete(sessionId);
    return this.store.deleteSession(sessionId);
  }

  private moveWorkspace(session: ParliamentSession, dir: string): void {
    // Changes are measured within one folder: another folder starts from a fresh baseline
    if (tracksChanges(session) && dir !== session.workspaceDir && session.code) session.code = {};
    session.workspaceDir = dir;
    session.workspaceManaged = session.workspaceDir === this.store.managedWorkspacePath(session.id) || undefined;
  }

  private gitFor(session: ParliamentSession): WorkspaceGit {
    const known = this.gits.get(session.id);
    if (known?.dir === session.workspaceDir) return known.git;
    const git = new WorkspaceGit(session.workspaceDir, this.store.codeHistoryPath(session.id));
    this.gits.set(session.id, { dir: session.workspaceDir, git });
    return git;
  }

  /**
   * The snapshot a code session's changes are measured from, taken once, when its first run begins. Members with their
   * own folders start side by side: they all wait for the same one.
   */
  private ensureBaseline(session: ParliamentSession): Promise<void> {
    let taking = this.baselines.get(session.id);
    if (!taking) {
      taking = this.takeBaseline(session).finally(() => this.baselines.delete(session.id));
      this.baselines.set(session.id, taking);
    }
    return taking;
  }

  private async takeBaseline(session: ParliamentSession): Promise<void> {
    const code = session.code ??= {};
    if (code.baseline) return;
    try {
      code.baseline = await this.gitFor(session).baseline(session.id);
      code.unavailable = undefined;
    } catch (error) {
      code.unavailable = gitProblem(error, session.workspaceDir);
      logger.warn('code', `Cannot track changes in ${session.workspaceDir}`, error);
    }
    this.sync(session);
  }

  /** Refreshes the diff and check results the next prompts carry */
  private async refreshCodeContext(session: ParliamentSession): Promise<void> {
    if (session.kind !== 'code') return;
    await this.ensureBaseline(session);
    const code = session.code ?? {};
    if (!code.baseline) {
      setCodeContext(session, formatCodeContext(undefined, code.lastCheck, code.unavailable));
      return;
    }
    try {
      const changes = await this.gitFor(session).changes(code.baseline);
      setCodeContext(session, formatCodeContext(changes, code.lastCheck));
    } catch (error) {
      setCodeContext(session, formatCodeContext(undefined, code.lastCheck, gitProblem(error, session.workspaceDir)));
    }
  }

  private async runChecks(run: Run, node: WorkflowNode): Promise<{ passed: boolean; message: ParliamentMessage }> {
    const { session } = run;
    const command = node.config.command?.trim() || detectCheckCommand(session.workspaceDir);
    let check: CodeCheckResult;
    if (!command) {
      check = { command: '', exitCode: null, passed: true, output: '', durationMs: 0, error: 'no_command', finishedAt: Date.now() };
    } else {
      const minutes = node.config.timeoutMinutes ?? CHECK_DEFAULT_TIMEOUT_MINUTES;
      this.setPhase(session, session.phase, command);
      check = await runCheckCommand(session.workspaceDir, command, minutes * 60_000, run.abort.signal);
      run.abort.signal.throwIfAborted();
    }
    (session.code ??= {}).lastCheck = check;
    const message = this.addMessage(session, 'system', describeCheck(check), { check });
    await this.refreshCodeContext(session);
    return { passed: check.passed, message };
  }

  /** What changed in a code session's workspace since its baseline */
  async codeChanges(sessionId: string): Promise<CodeChangesResult> {
    const session = this.requireSession(sessionId);
    if (!tracksChanges(session)) return { state: 'unavailable', reason: 'not_code' };
    if (session.code?.unavailable && !session.code.baseline) return { state: 'unavailable', reason: session.code.unavailable };
    if (!session.code?.baseline) return { state: 'no_baseline' };
    try {
      return { state: 'ready', changes: await this.gitFor(session).changes(session.code.baseline) };
    } catch (error) {
      return { state: 'unavailable', reason: gitProblem(error, session.workspaceDir) };
    }
  }

  /** Puts the workspace back as it was before the session's first run; refused while members are at work */
  async revertCodeChanges(sessionId: string): Promise<number> {
    const session = this.requireSession(sessionId);
    if (!tracksChanges(session) || !session.code?.baseline) throw new Error(t('error.code.noBaseline'));
    if (this.runs.has(sessionId) && session.phase !== 'paused') throw new Error(t('error.code.revertWhileRunning'));
    this.pendingOperations++;
    let count: number;
    try {
      count = await this.gitFor(session).revert(session.code.baseline);
    } finally {
      this.pendingOperations--;
    }
    logger.info('code', `Reverted ${count} file(s) in ${session.workspaceDir} for "${session.title}"`);
    return count;
  }

  async disposeAll(): Promise<void> {
    try {
      await Promise.allSettled([...this.runs.keys()].map(id => this.stopSession(id, 'shutdown')));
      await this.releaseIdleGroups();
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

  private launch(session: ParliamentSession, preset = this.resolvePreset(session.workflowId, session.kind)): void {
    this.closeInterruptedMessages(session);
    const freshStandard = this.isStandard(preset) && Boolean(session.workflowSnapshot && !this.isStandard(session.workflowSnapshot));
    if (!this.isStandard(preset) || freshStandard) session.currentRound = 0;
    session.workflowId = preset.id;
    session.workflowSnapshot = structuredClone(preset);
    session.pendingHumanGate = null;
    // A resumed run keeps its start; a first start or a refinement (which clears it) begins timing here.
    session.runStartedAt ??= Date.now();
    const run: Run = {
      session, abort: new AbortController(), agents: new Map(), agentConfigs: new Map(), sentAttachments: new Map(), failures: new Map(), userRevision: 0, work: Promise.resolve(),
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

  private launchDirect(session: ParliamentSession, member: MemberConfig, content: string, attachments?: ChatAttachment[], references?: TextReference[]): void {
    const restore = session.phase;
    const run: Run = {
      session, abort: new AbortController(), agents: new Map(), agentConfigs: new Map(), sentAttachments: new Map(), failures: new Map(), userRevision: 0, work: Promise.resolve(),
      messageOffset: session.messages.length, freshStandard: false, direct: { restore },
    };
    setMaxListeners(0, run.abort.signal);
    this.runs.set(session.id, run);
    session.currentNodeId = undefined;
    session.currentNodeLabel = undefined;
    this.setPhase(session, 'direct_reply');
    // Recorded in the direct phase, so the chat can tell follow-up questions apart from the run they followed
    this.addUserMessage(session, content, attachments, references);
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

  // ---------- Group chat ----------

  /**
   * A message to the group: the members it calls speak at once, or ahead of anyone already waiting. A message that calls
   * nobody goes to the lead. Members at work are not interrupted; they see it on their next turn.
   */
  private async dispatchToGroup(
    session: ParliamentSession, content: string, attachments?: ChatAttachment[], references?: TextReference[],
  ): Promise<ParliamentSession> {
    if (!session.members.length) throw new Error(t('error.group.noMembers'));
    const called = mentionsEveryone(content) ? session.members : findMentionedMembers(content, session.members);
    const lead = session.members.find(member => member.id === session.moderatorId) ?? session.members[0];
    const targets = called.length ? called : [lead];
    this.validateMembersForRun({ ...session, members: targets });
    const unchecked = targets.filter(member => !this.groupReady.has(this.engineKey(session, member)));
    if (unchecked.length) {
      this.pendingOperations++;
      try {
        await this.registry.requireAuthenticated(unchecked, session.workspaceDir);
      } finally {
        this.pendingOperations--;
      }
      for (const member of unchecked) this.groupReady.add(this.engineKey(session, member));
      // The group may have moved on while the check ran
      session = this.requireSession(session.id);
    }
    await this.runs.get(session.id)?.terminal;

    const batch = randomUUID();
    const calls: GroupCall[] = targets.map(member => ({ memberId: member.id, batch, ...(called.length ? {} : { unaddressed: true }) }));
    const asked = new Set(targets.map(member => member.id));
    session.groupQueue = [...calls, ...(session.groupQueue ?? []).filter(call => !asked.has(call.memberId))];
    session.topic ||= content || attachments?.map(att => att.name).join(t('session.listSeparator')) || '';
    const run = this.runs.get(session.id);
    if (!run) {
      this.launchGroup(session, () => this.addUserMessage(session, content, attachments, references));
      return structuredClone(session);
    }
    run.relays = 0;
    if (run.pause) this.resume(run);
    this.addUserMessage(session, content, attachments, references);
    this.sync(session);
    run.wake?.();
    return structuredClone(session);
  }

  private engineKey(session: ParliamentSession, member: MemberConfig): string {
    return JSON.stringify([member.harnessId, member.modelId, session.workspaceDir]);
  }

  private launchGroup(session: ParliamentSession, announce?: () => void): void {
    this.closeInterruptedMessages(session);
    const open: GroupAgents = this.groups.get(session.id) ?? { agents: new Map(), agentConfigs: new Map(), seen: new Map(), spent: new Map() };
    clearTimeout(open.idle);
    this.groups.set(session.id, open);
    const run: Run = {
      session, abort: new AbortController(), agents: open.agents, agentConfigs: open.agentConfigs, sentAttachments: new Map(), failures: new Map(),
      userRevision: 0, work: Promise.resolve(), messageOffset: session.messages.length, freshStandard: false, relays: 0,
    };
    setMaxListeners(0, run.abort.signal);
    this.runs.set(session.id, run);
    session.runStartedAt = Date.now();
    session.completedAt = undefined;
    this.setPhase(session, 'group_chat');
    // Recorded once the group is active, so the chat can tell its messages apart from a council's
    announce?.();
    this.sync(session);
    run.work = Promise.resolve().then(() => this.runGroup(run, open)).catch(error => {
      if (run.abort.signal.aborted) return;
      logger.error('session', `Group "${session.title}" stopped with an error`, error);
      this.addMessage(session, 'system', t('session.group.failed', { error: error instanceof Error ? error.message : String(error) }));
      this.settleGroup(run);
    });
  }

  /**
   * Lets the called members speak until nobody is left to call. Those called by the same message speak at the same
   * time, except that members who can write to the shared folder take turns. Those with folders of their own need not.
   */
  private async runGroup(run: Run, open: GroupAgents): Promise<void> {
    const { session } = run;
    const speaking = new Map<string, { call: GroupCall; shares: boolean; turn: Promise<void> }>();
    let failed: { error: unknown } | undefined;
    try {
      while (session.groupQueue?.length || speaking.size) {
        if (failed) throw failed.error;
        if (session.groupQueue?.length) await this.checkpoint(run);
        const call = this.nextCall(session, [...speaking.values()]);
        const atLimit = Boolean(call?.by) && (run.relays ?? 0) >= session.maxRounds;
        if (!call || (atLimit && speaking.size)) {
          if (speaking.size) {
            await Promise.race([...[...speaking.values()].map(({ turn }) => turn), new Promise<void>(resolve => { run.wake = resolve; })]);
          }
          continue;
        }
        if (atLimit) {
          // Set the wait before saying so, so an immediate reply can resume it
          this.pause(run, true);
          this.addMessage(session, 'system', t('session.group.limitReached', { count: session.maxRounds }));
          await this.checkpoint(run);
          run.relays = 0;
          continue;
        }
        session.groupQueue = session.groupQueue?.filter(waiting => waiting !== call);
        const member = session.members.find(candidate => candidate.id === call.memberId);
        if (!member) continue;
        // The user calling someone whose quota was used up is worth a try: it may be back
        if (!call.by) open.spent.delete(member.id);
        else run.relays = (run.relays ?? 0) + 1;
        const turn = this.answerCall(run, open, call)
          .catch(error => { failed ??= { error }; })
          .finally(() => { speaking.delete(member.id); });
        speaking.set(member.id, { call, shares: writesToShared(member), turn });
      }
    } catch (error) {
      await Promise.all([...speaking.values()].map(({ turn }) => turn));
      throw error;
    }
    if (failed) throw failed.error;
    // No await between the last look at the queue and this: a message sent meanwhile starts a new run
    this.settleGroup(run);
  }

  /** The first waiting call that can be answered now, given who is speaking */
  private nextCall(session: ParliamentSession, speaking: { call: GroupCall; shares: boolean }[]): GroupCall | undefined {
    const queue = session.groupQueue ?? [];
    const writing = speaking.some(({ shares }) => shares);
    const unfinished = new Set([...speaking.map(({ call }) => call), ...queue].map(({ batch }) => batch));
    return queue.find(call => {
      if (speaking.some(other => other.call.memberId === call.memberId)) return false;
      if (call.after && unfinished.has(call.after)) return false;
      const member = session.members.find(candidate => candidate.id === call.memberId);
      return !(writing && member && writesToShared(member));
    });
  }

  private async answerCall(run: Run, open: GroupAgents, call: GroupCall): Promise<void> {
    const { session } = run;
    const called = () => session.members.find(candidate => candidate.id === call.memberId);
    // The first member who can write sets what the group's changes are measured from
    const before = called();
    if (before && canEditWorkspace(before)) await this.ensureBaseline(session);
    run.abort.signal.throwIfAborted();
    // They may have been edited or removed while that was recorded
    const member = called();
    if (!member) return;
    // Shows them as speaking rather than still waiting
    this.sync(session);
    const message = await this.groupTurn(run, open, member, call);
    run.abort.signal.throwIfAborted();
    if (!message.error) this.queueMentions(session, open, message, call);
    if (message.quota) {
      open.spent.set(member.id, this.engineKey(session, member));
      const notice = await this.quotaNotice(run, message, 'session.quota.group');
      this.addMessage(session, 'system', notice, { attention: true });
      this.notify?.(session, notice);
    }
    this.sync(session);
  }

  private async groupTurn(run: Run, open: GroupAgents, member: MemberConfig, call: GroupCall): Promise<ParliamentMessage> {
    const { session } = run;
    const signature = agentSignature(session, member);
    const setup = createHash('sha256').update(signature).digest('hex').slice(0, 16);
    const live = run.agents.has(member.id) && run.agentConfigs.get(member.id) === signature;
    const slot = threadSlot(session, member);
    const thread = live ? undefined : session.agentThreads?.[slot];
    // A CLI may keep its conversations by folder: after a move the member may have to begin another
    const since = live ? open.seen.get(member.id)
      : thread?.seen && thread.dir === memberDir(session, member) ? { upTo: thread.seen, unread: thread.unread } : undefined;

    const spent = new Set(session.members.filter(candidate => this.isSpent(session, open, candidate)).map(candidate => candidate.id));
    const whole = groupPrompt(session, member, call, { spent });
    const next = since || thread
      ? groupPrompt(session, member, call, { spent, since, changed: Boolean(thread?.setup && thread.setup !== setup) }) : whole;
    const message = await this.turn(run, member, 'group_chat', next.prompt, undefined, {
      attachments: next.attachments, ...(next === whole ? {} : { restartPrompt: whole.prompt }),
    });
    const engine = this.engineKey(session, member);
    const current = session.agentThreads?.[slot];
    if (message.error) {
      // Perhaps signed out since: the next message checks again
      this.groupReady.delete(engine);
      // Running out of quota says nothing against the conversation
      if (current && !message.quota && !run.abort.signal.aborted) {
        const failures = (current.failures ?? 0) + 1;
        if (failures >= GROUP_THREAD_FAILURES) this.forgetThreads(session, [member.id]);
        else this.keepThread(session, slot, { ...current, failures });
      }
      return message;
    }
    this.groupReady.add(engine);
    const { read } = next;
    if (read) open.seen.set(member.id, read);
    if (current) {
      this.keepThread(session, slot, {
        key: current.key, id: current.id, seen: read?.upTo, ...(read?.unread ? { unread: read.unread } : {}), setup, dir: memberDir(session, member),
      });
    }
    return message;
  }

  /** Whether a member's engine is known to have nothing left, under the settings the member still has */
  private isSpent(session: ParliamentSession, open: GroupAgents, member: MemberConfig): boolean {
    return open.spent.get(member.id) === this.engineKey(session, member);
  }

  /** Whoever a member's message calls speaks next, once everyone called together with that member is done */
  private queueMentions(session: ParliamentSession, open: GroupAgents, message: ParliamentMessage, { batch }: GroupCall): void {
    const queue = session.groupQueue ?? [];
    const waiting = new Set(queue.map(call => call.memberId));
    const called = findMentionedMembers(message.content, session.members)
      .filter(member => member.id !== message.memberId && !waiting.has(member.id) && !this.isSpent(session, open, member));
    session.groupQueue = [...queue, ...called.map(member => ({ memberId: member.id, by: message.memberId, batch: message.id, after: batch }))];
  }

  /** Nobody is left to speak: the group waits for the user, with its conversations kept open for a while */
  private settleGroup(run: Run): void {
    const { session } = run;
    if (this.runs.get(session.id) === run) this.runs.delete(session.id);
    session.groupQueue = [];
    session.completedAt = Date.now();
    this.setPhase(session, 'idle');
    this.sync(session);
    const open = this.groups.get(session.id);
    if (!open) return;
    clearTimeout(open.idle);
    open.idle = setTimeout(() => void this.releaseGroup(session.id), GROUP_IDLE_MS);
    open.idle.unref();
  }

  private async stopGroup(session: ParliamentSession): Promise<void> {
    const run = this.runs.get(session.id);
    if (!run) {
      if (session.phase === 'idle') return;
      session.groupQueue = [];
      this.setPhase(session, 'idle');
      this.sync(session);
      return;
    }
    run.terminal ??= (async () => {
      run.abort.abort();
      run.pause?.release();
      await Promise.allSettled([run.work, this.releaseGroup(session.id)]);
      this.settleGroup(run);
    })();
    await run.terminal;
  }

  /** Closes a group's CLIs. Those that can reopen a conversation do so on the next message; the rest get the recent chat. */
  private async releaseGroup(sessionId: string): Promise<void> {
    const open = this.groups.get(sessionId);
    if (!open) return;
    clearTimeout(open.idle);
    const agents = [...open.agents.values()];
    open.agents.clear();
    open.agentConfigs.clear();
    open.seen.clear();
    if (!this.runs.has(sessionId)) this.groups.delete(sessionId);
    await Promise.allSettled(agents.map(agent => agent.then(handle => handle.dispose())));
  }

  /** Closes the CLIs quiet groups keep open, so an engine can be updated or removed */
  async releaseIdleGroups(): Promise<void> {
    await Promise.all([...this.groups.keys()].filter(id => !this.runs.has(id)).map(id => this.releaseGroup(id)));
  }

  private updateGroupMembers(session: ParliamentSession, members: MemberConfig[], leadId: string): void {
    const next = withOwnFolders(withUniqueNames(members.map(member => ({
      ...member, isModerator: member.id === leadId, role: member.role.trim() || t('group.position.member'),
    }))));
    const speaking = new Set(session.messages.filter(message => message.streaming).map(message => message.memberId));
    for (const member of session.members) {
      if (!speaking.has(member.id)) continue;
      const after = next.find(candidate => candidate.id === member.id);
      if (!after || agentSignature(session, after) !== agentSignature(session, member)) {
        throw new Error(t('error.group.memberSpeaking', { name: member.displayName }));
      }
    }
    const gone = session.members.filter(member => !next.some(candidate => candidate.id === member.id));
    session.members = next;
    if (!gone.length) return;
    const ids = new Set(gone.map(member => member.id));
    session.groupQueue = session.groupQueue?.filter(call => !ids.has(call.memberId));
    this.forgetThreads(session, [...ids]);
    const open = this.groups.get(session.id);
    for (const id of ids) {
      const agent = open?.agents.get(id);
      open?.agents.delete(id);
      open?.seen.delete(id);
      if (agent) void Promise.allSettled([agent.then(handle => handle.dispose())]);
    }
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
    if (session.kind === 'code') await this.ensureBaseline(session);
    const runner = new WorkflowRunner(session, preset, moderator, {
      checkpoint: () => this.checkpoint(run),
      ...(session.kind === 'code' ? {
        prepare: () => this.refreshCodeContext(session),
        runChecks: (node: WorkflowNode) => this.runChecks(run, node),
      } : {}),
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
      floorMemo: (content, floor) => this.addMessage(session, 'system', content, { floor }),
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
    // Seats that can run commands in a code session's workspace vote one after another, so their builds and tests
    // do not get in each other's way; everyone else votes at the same time
    let queue: Promise<unknown> = Promise.resolve();
    const votes = await Promise.all(voters.map(async (member): Promise<MemberVote | undefined> => {
      const ask = () => this.turn(run, member, 'consensus_gate', prompt, 'vote');
      const queued = session.kind === 'code' && canEditWorkspace(member);
      const reply = queued ? queue.then(ask) : ask();
      if (queued) queue = reply;
      const message = await reply;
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
    this.pendingOperations++;
    try {
      await this.registry.requireAuthenticated(session.members, cwd);
    } finally {
      this.pendingOperations--;
    }
    const current = this.requireSession(session.id);
    if (allowConcurrentStart && this.runs.has(session.id)) return current;
    if (current.phase !== session.phase || current.updatedAt !== session.updatedAt ||
        current.workspaceDir !== session.workspaceDir || JSON.stringify(current.members) !== JSON.stringify(session.members)) {
      throw new Error(t('authCheck.sessionChanged'));
    }
    return current;
  }

  private getAgent(run: Run, member: MemberConfig): Promise<HarnessAgentSession> {
    openOwnFolder(run.session, member);
    let pending = run.agents.get(member.id);
    const signature = agentSignature(run.session, member);
    let closed: Promise<unknown> = Promise.resolve();
    if (pending && run.agentConfigs.get(member.id) !== signature) {
      // The seat was edited while paused (model, engine, effort, role...): its old CLI session is out of date
      const stale = pending;
      run.agents.delete(member.id);
      run.sentAttachments.delete(member.id);
      closed = Promise.allSettled([stale.then(handle => handle.dispose())]);
      pending = undefined;
    }
    if (!pending) {
      const { session } = run;
      // The seat carries on in its conversation from earlier runs of this session, where its CLI can
      const thread = session.agentThreads?.[threadSlot(session, member)];
      const resumeId = thread?.key === threadKey(session, member) ? thread.id : undefined;
      const create = () => this.registry.getAdapter(member.harnessId).createSession({
        ...(resumeId ? { resumeId } : {}),
        sessionKey: session.id, memberId: member.id, memberName: member.displayName, modelId: member.modelId,
        effort: member.effort, cwd: memberDir(session, member), sandbox: member.sandbox, apiConfig: member.apiConfig,
        ...(ownFolderOf(member) ? { readableDir: session.workspaceDir } : {}),
        contextWindow: member.contextWindow,
        systemInstructions: systemInstructions(member, session.kind),
        // A developer has to build and test, not just edit; a reviewer is given write access to do the same
        ...(tracksChanges(session) && member.sandbox === 'workspace-write' ? { allowCommands: true } : {}),
      });
      // Two processes must not write to one conversation: a group's old one has to be closed first
      pending = isGroup(session) ? closed.then(create) : create();
      run.agents.set(member.id, pending);
      run.agentConfigs.set(member.id, signature);
    }
    return pending;
  }

  /**
   * One member's turn. When its engine has nothing left, or it keeps failing, the run waits for the user, who can swap
   * the engine, remove the seat or wait for the quota to come back; going on then has the same turn tried again.
   * (Direct replies and group chats just report the failure: there is no workflow that would run into it repeatedly.)
   */
  private async turn(
    run: Run, seat: MemberConfig, phase: ParliamentPhase, prompt: string, protocol?: ProtocolKind, delivery?: Delivery,
  ): Promise<ParliamentMessage> {
    for (;;) {
      const message = await this.speak(run, seat, phase, prompt, protocol, delivery);
      if (run.abort.signal.aborted || run.direct || isGroup(run.session) || vacatedTurns.has(message)) return message;
      if (!message.error) {
        run.failures.delete(seat.id);
        return message;
      }
      const failures = (run.failures.get(seat.id) ?? 0) + 1;
      run.failures.set(seat.id, failures);
      if (!message.quota && failures < MEMBER_FAILURES) return message;
      run.failures.delete(seat.id);
      // Members failing side by side share one wait; a message from the user ends it
      if (!run.pause) this.pause(run, true);
      const notice = message.quota ? await this.quotaNotice(run, message, 'session.quota.paused') : t('session.failures.paused', {
        name: message.senderName, count: failures, error: message.error.split('\n')[0].slice(0, 200),
      });
      run.abort.signal.throwIfAborted();
      this.addMessage(run.session, 'system', notice, { attention: true });
      this.sync(run.session);
      this.notify?.(run.session, notice);
    }
  }

  /** Says whose quota is used up and, where the engine tells, when it comes back; notes that time on the message too */
  private async quotaNotice(run: Run, message: ParliamentMessage, key: 'session.quota.paused' | 'session.quota.group'): Promise<string> {
    const { session } = run;
    const member = session.members.find(candidate => candidate.id === message.memberId);
    const engine = this.registry.getAdapter(message.harnessId!);
    if (message.quota && message.quota.resetsAt === undefined) {
      const asked = this.registry.quota(engine.id, member?.apiConfig, true);
      const left = await withAbort(Promise.race([asked, new Promise<undefined>(resolve => { setTimeout(() => resolve(undefined), QUOTA_WAIT_MS).unref(); })]), run.abort.signal);
      const resetsAt = left && availableAgainAt(left, message.modelId);
      if (resetsAt) {
        message.quota = { resetsAt };
        this.save(session);
        this.publish(session, { type: 'message_completed', sessionId: session.id, message });
      }
    }
    const at = message.quota?.resetsAt;
    return t(key, {
      name: message.senderName, engine: engine.name, reset: at && at > Date.now() ? t('session.quota.resets', { time: clockTime(at) }) : '',
    });
  }

  private async speak(
    run: Run, seat: MemberConfig, phase: ParliamentPhase, prompt: string, protocol?: ProtocolKind, delivery?: Delivery,
  ): Promise<ParliamentMessage> {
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
      effort: member.effort, ...(isGroup(session) ? { role: member.role } : { isModerator: member.isModerator }),
      content: '', thinking: '', toolEvents: [], createdAt: Date.now(), streaming: true,
    };
    session.messages.push(message);
    this.save(session);
    this.publish(session, { type: 'message_started', sessionId: session.id, message });

    const allAttachments = collectSessionAttachments(session);
    const sentSet = run.sentAttachments.get(member.id) ?? new Set<string>();
    const unsentAttachments = delivery?.attachments ?? allAttachments.filter(att => !sentSet.has(att.id));
    try {
      await this.agentReply(run, member, message, prompt, unsentAttachments, false, delivery?.restartPrompt);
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
        message.quota = quotaProblem(error);
        logger.error('turn', `${member.displayName} (${member.harnessId} / ${member.modelId || 'default model'}) failed in "${session.title}"`, {
          session: session.id, node: session.currentNodeLabel ?? phase, round: session.currentRound, error: message.error,
        });
        message.error = missingWorkspace(message.error, session.workspaceDir) ?? message.error;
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
    run: Run, member: MemberConfig, message: ParliamentMessage, prompt: string, attachments: ChatAttachment[], append: boolean, restartPrompt?: string,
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
    const code = tracksChanges(session);
    const stallMs = this.timing.stallMs * (code ? CODE_STALL_FACTOR : 1);
    const unfinishedMs = this.timing.unfinishedMs * (code ? CODE_UNFINISHED_FACTOR : 1);
    const checkQuiet = () => {
      const quiet = Date.now() - lastActivity;
      if (hasCompleteProtocolBlock(message.content)) settleTurn('settled');
      else if (quiet >= stallMs) {
        settleTurn(new Error(t('error.turn.stalled', {
          name: member.displayName, minutes: Math.max(1, Math.round(stallMs / 60_000)),
        })));
      } else if (quiet >= unfinishedMs && message.content.slice(base.length).trim() && !toolRunning()) {
        settleTurn('settled');
      } else armQuiet();
    };
    const armQuiet = () => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(checkQuiet, Math.min(this.timing.settleMs, stallMs));
    };
    const touch = () => {
      lastActivity = Date.now();
      armQuiet();
    };

    let agent: Promise<HarnessAgentSession> | undefined;
    let opened: HarnessAgentSession | undefined;
    try {
      signal.throwIfAborted();
      agent = this.getAgent(run, member);
      const operation = agent.then(handle => {
        opened = handle;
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
          ...(restartPrompt === undefined ? {} : { restartPrompt }),
        }, signal, attachments);
      });
      // The harness may still settle after the watchdog has; that late outcome is not wanted.
      operation.catch(() => undefined);
      armQuiet();
      const result = await withAbort(Promise.race([operation, watchdog]), signal);
      if (result === 'settled') {
        // The CLI never closed its turn: drop that session so the member's next turn starts on a clean one.
        // Prompts are self-contained, so nothing the member needs is lost. (A group member reopens the conversation.)
        if (isGroup(session)) this.rememberThread(run, member, await agent);
        await this.dropAgent(run, member, agent);
      } else {
        if (result.text) message.content = base + result.text;
        if (result.thinking) message.thinking = baseThinking + result.thinking;
        if (result.toolEvents.length) message.toolEvents = [...baseTools, ...result.toolEvents];
        if (result.usage) message.usage = append ? addUsage(message.usage, result.usage) : result.usage;
        this.rememberThread(run, member, await agent);
        if (result.aborted) throw new Error('Turn interrupted');
      }
    } catch (error) {
      // A group member's conversation is kept even when its first turn was stopped or failed: the next one carries on
      // in it instead of leaving another entry in the engine's history
      if (opened && isGroup(session)) this.rememberThread(run, member, opened);
      if (!signal.aborted && agent) await this.dropAgent(run, member, agent);
      throw error;
    } finally {
      clearTimeout(quietTimer);
    }
  }

  private rememberThread(run: Run, member: MemberConfig, agent: HarnessAgentSession): void {
    const { session } = run;
    if (!agent.resumeId || (!isGroup(session) && run.agents.get(member.id) === undefined)) return;
    if (!session.members.some(candidate => candidate.id === member.id)) return;
    const key = threadKey(session, member);
    const slot = threadSlot(session, member);
    const known = session.agentThreads?.[slot];
    if (known?.id === agent.resumeId && known.key === key) return;
    this.keepThread(session, slot, { key, id: agent.resumeId });
  }

  private keepThread(session: ParliamentSession, slot: string, thread: AgentThread): void {
    session.agentThreads = { ...session.agentThreads, [slot]: thread };
  }

  private forgetThreads(session: ParliamentSession, memberIds: string[]): void {
    const threads = Object.entries(session.agentThreads ?? {});
    const kept = threads.filter(([slot]) => !memberIds.includes(slot.split(':')[0]));
    if (kept.length < threads.length) session.agentThreads = Object.fromEntries(kept);
  }

  /** Closes one member's harness session after a failed or unfinished turn, if it is still the member's current one. */
  private async dropAgent(run: Run, member: MemberConfig, agent: Promise<HarnessAgentSession>): Promise<void> {
    if (run.agents.get(member.id) === agent) {
      run.agents.delete(member.id);
      run.sentAttachments.delete(member.id);
      // A conversation that failed or hung is not one to come back to (a group gives it a few more tries, see groupTurn)
      if (!isGroup(run.session)) this.forgetThreads(run.session, [member.id]);
    }
    await Promise.allSettled([agent.then(handle => handle.dispose())]);
  }

  /** Ends the given members' harness sessions; their next turn starts a fresh one from a self-contained prompt. */
  private async resetAgents(run: Run, members: MemberConfig[]): Promise<void> {
    this.forgetThreads(run.session, members.map(member => member.id));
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
    if (isGroup(session)) {
      await this.stopGroup(session);
      return structuredClone(session);
    }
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

  private addUserMessage(session: ParliamentSession, content: string, attachments?: ChatAttachment[], references?: TextReference[]): void {
    this.addMessage(session, 'user', content, { attachments, references });
  }

  private addMessage(
    session: ParliamentSession,
    senderType: 'system' | 'user',
    content: string,
    { attachments, floor, check, references, attention }: Pick<ParliamentMessage, 'attachments' | 'floor' | 'check' | 'references' | 'attention'> = {},
  ): ParliamentMessage {
    const now = Date.now();
    const message: ParliamentMessage = {
      id: randomUUID(), sessionId: session.id, phase: session.phase, round: session.currentRound,
      nodeId: session.currentNodeId, nodeLabel: session.currentNodeLabel,
      senderType, senderName: senderType === 'user' ? 'User' : floor?.kind === 'memo' ? t('chat.floor.memo') : 'Parliament', content, thinking: '',
      toolEvents: [], attachments: attachments?.length ? attachments : undefined, streaming: false, createdAt: now, completedAt: now,
      ...(references?.length ? { references } : {}),
      ...(floor ? { floor } : {}),
      ...(check ? { check } : {}),
      ...(attention ? { attention } : {}),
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
