import type { TokenUsage } from './usage';
import type { WorkflowPreset } from './workflow';

export type HarnessId = 'antigravity' | 'codex' | 'claude' | 'deepseek' | 'workbuddy' | 'qoder' | 'qodercn' | 'zcode' | 'kimi' | 'qwen' | 'grok' | 'custom-api';

export interface CustomApiConfig {
  baseUrl: string;
  apiKey: string;
}

/** GET {base}/models: a list, or a note that the service has no such endpoint (many "compatible" APIs don't) */
export type CustomApiModelList =
  | { models: ModelInfo[] }
  | { unsupported: true; detail: string };

/** A one-message chat completion that checks the URL, key and model together */
export type CustomApiTestResult =
  | { ok: true; latencyMs: number }
  | { ok: false; error: string };

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh';

export type SandboxMode = 'read-only' | 'workspace-write';
/** What a voting seat does in a code session; the moderator is always the architect */
export type CodePart = 'developer' | 'reviewer';

export type ContextWindowOptions = { minimum: number } | { choices: number[] };

export interface ModelInfo {
  id: string;
  displayName: string;
  efforts: EffortLevel[];
  defaultEffort?: EffortLevel;
  description?: string;
  contextWindow?: ContextWindowOptions;
  /** Ids this model used to be listed under: seats saved with one of them mean this model */
  formerIds?: string[];
}

/** The listed model a seat's saved id stands for: the exact id, else the model that took over an older one */
export function findModel(models: ModelInfo[] | undefined, id: string): ModelInfo | undefined {
  return models?.find(model => model.id === id) ?? models?.find(model => model.formerIds?.includes(id));
}

export type HarnessAvailability = 'ready' | 'missing' | 'coming_soon' | 'error';

/** A plugin or skill the user has for an engine, and whether council turns load it */
export interface EngineExtension {
  kind: 'plugin' | 'skill';
  name: string;
  version?: string;
  description?: string;
  /** Where the user added it; `shared` reaches council turns by itself, `council` is only there */
  source: 'desktop' | 'web' | 'shared' | 'council';
  enabled: boolean;
}

/** Names of the plugins and skills council turns should load */
export interface EngineExtensionSelection {
  plugins: string[];
  skills: string[];
}

export interface HarnessStatus {
  id: HarnessId;
  name: string;
  shortName: string;
  description?: string;
  availability: HarnessAvailability;
  binaryPath?: string;
  version?: string;
  models: ModelInfo[];
  contextWindow?: ContextWindowOptions;
  installHint?: string;
  /** Set by engines whose plugins and skills can be managed here: how many the user has that council turns do not load */
  extensionsAvailable?: number;
  error?: string;
  checkedAt: number;
}

export interface MemberConfig {
  id: string;
  displayName: string;
  harnessId: HarnessId;
  modelId: string;
  effort: EffortLevel;
  contextWindow?: number;
  role: string;
  isModerator: boolean;
  sandbox: SandboxMode;
  /** Code sessions: the seat's part, whatever its file access (see `codePartOf`) */
  codePart?: CodePart;
  /** Groups: the name of a folder inside the group's that this member alone writes in (see `ownFolderOf`) */
  ownFolder?: string;
  apiConfig?: CustomApiConfig;
  customInstructions?: string;
  /** The member's picture in this chat, instead of the engine's logo (see `validAvatar`) */
  avatar?: string;
}

export type ParliamentPhase =
  | 'idle'
  | 'briefing'
  | 'blind_draft'
  | 'critique_refine'
  | 'consensus_gate'
  | 'finalizing'
  /** Direct chat after a run: one member answers the user without starting the council */
  | 'direct_reply'
  /** Group chat: members are replying, several of them possibly at once */
  | 'group_chat'
  | 'completed'
  | 'paused'
  | 'stopped'
  | 'error';

export type VoteVerdict = 'approve' | 'request_changes' | 'abstain';

export interface MemberVote {
  memberId: string;
  round: number;
  verdict: VoteVerdict;
  summary: string;
  blockingObjections: string[];
  updatedAt: number;
  /** 'advance' = an advance vote (move on vs. refine again); absent = a consensus vote on the deliverable */
  kind?: 'advance';
}

/** Open-floor bookkeeping on a message: a member who passed, or the memo that closes the floor */
export type FloorMarker =
  | { kind: 'pass' }
  | { kind: 'memo'; passes: number; speeches: number; inputChanged: boolean };

export interface ToolActivity {
  id: string;
  kind: 'cmd' | 'patch' | 'tool' | 'search' | 'plan' | 'info';
  text: string;
  timestamp: number;
}

export type AttachmentKind = 'image' | 'video' | 'document';

export interface ChatAttachment {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  kind: AttachmentKind;
  size: number;
  previewDataUrl?: string;
  extractedText?: string;
  truncated?: boolean;
}

export interface AttachmentStageInput {
  filePath?: string;
  name?: string;
  mimeType?: string;
  dataBase64?: string;
}

export interface AttachmentStageResult {
  attachments: ChatAttachment[];
  unsupported: string[];
}

/** DOM text offsets locate the highlight. text preserves the selected line breaks for the agent. */
export interface TextReference {
  source: string;
  start: number;
  length: number;
  text: string;
}

export interface ParliamentMessage {
  references?: TextReference[];
  nodeId?: string;
  nodeLabel?: string;
  id: string;
  sessionId: string;
  round: number;
  phase: ParliamentPhase;
  senderType: 'user' | 'agent' | 'system';
  memberId?: string;
  senderName: string;
  harnessId?: HarnessId;
  modelId?: string;
  effort?: EffortLevel;
  isModerator?: boolean;
  /** Group chat: the sender's position when they wrote this */
  role?: string;
  content: string;
  thinking: string;
  toolEvents: ToolActivity[];
  attachments?: ChatAttachment[];
  vote?: MemberVote;
  floor?: FloorMarker;
  streaming?: boolean;
  error?: string;
  /** The turn failed because the engine's account has nothing left */
  quota?: { resetsAt?: number };
  /** A notice from the app that needs the user to do something */
  attention?: boolean;
  /** Tokens the engine reported for this turn */
  usage?: TokenUsage;
  /** A check run by the app in a code session */
  check?: CodeCheckResult;
  createdAt: number;
  completedAt?: number;
}

export interface DeliverableSnapshot {
  version: number;
  round: number;
  title: string;
  markdown: string;
  updatedBy: string;
  updatedAt: number;
}

export interface PendingHumanGate {
  nodeId: string;
  nodeLabel: string;
  prompt: string;
  requestedAt: number;
}

/** council: a message starts the workflow; direct: after a run, the moderator (or an @-mentioned member) just answers */
export type ConversationMode = 'council' | 'direct';

/**
 * discussion: the council debates and delivers a document; code: it works on the files in the workspace;
 * group: no workflow, members talk freely and call each other with @Name
 */
export type SessionKind = 'discussion' | 'code' | 'group';

/** The app's appearance: follow the system, or always light or dark */
export type ThemePreference = 'system' | 'light' | 'dark';

/** A screenshot attached to feedback: base64 data, without the data: prefix */
export interface FeedbackImage {
  type: string;
  data: string;
}

export interface FeedbackInput {
  text: string;
  images: FeedbackImage[];
  /** Attach the end of the system log */
  includeLog: boolean;
}

export interface CodeChangedFile {
  /** Relative to the workspace, with forward slashes */
  path: string;
  status: 'added' | 'modified' | 'deleted';
  added: number;
  removed: number;
  binary?: boolean;
}

/** What changed in a code session's workspace since its baseline */
export interface CodeChanges {
  files: CodeChangedFile[];
  patch: string;
  /** The patch was cut short */
  truncated: boolean;
  added: number;
  removed: number;
}

export interface CodeCheckResult {
  command: string;
  exitCode: number | null;
  passed: boolean;
  output: string;
  durationMs: number;
  timedOut?: boolean;
  error?: string;
  finishedAt: number;
}

/** A code session's bookkeeping: the snapshot its changes are measured from, and the latest check run */
export interface CodeSessionState {
  /** Git tree of the workspace when the first run began */
  baseline?: string;
  /** Why changes cannot be tracked (no git, unreadable folder...) */
  unavailable?: string;
  lastCheck?: CodeCheckResult;
}

/** Answer to "what changed": the changes, or why they cannot be shown */
export type CodeChangesResult =
  | { state: 'ready'; changes: CodeChanges }
  | { state: 'no_baseline' }
  | { state: 'unavailable'; reason: string };

/** A seat's conversation in its CLI, kept so the seat's later turns in the same session carry on in it */
export interface AgentThread {
  /** What the conversation was started with (engine, model, role, workspace...): a seat changed since starts a new one */
  key: string;
  /** The CLI's own id for the conversation (Codex thread, Claude Code session) */
  id: string;
  /** Group chat: the last message this conversation has been given, so the next turn only sends what came after it */
  seen?: string;
  /** Group chat: messages before `seen` that were still being written then, and so are yet to be given */
  unread?: string[];
  /** Group chat: the member's settings and folder when it last spoke here, to tell it what has changed since */
  setup?: string;
  dir?: string;
  /** Group chat: turns in a row that failed here; a conversation that keeps failing is given up */
  failures?: number;
}

/** Group chat: a member whose turn to speak is coming up */
export interface GroupCall {
  memberId: string;
  /** The member who called them; absent when it was the user */
  by?: string;
  /** Nobody was named: the message goes to the member who takes those */
  unaddressed?: boolean;
  /** Which message called them: members called together speak at the same time */
  batch?: string;
  /** The batch the member who called them belongs to: all of it finishes first, so they read everyone's part in one turn */
  after?: string;
}

export interface ParliamentSession {
  /** Absent on sessions made before code mode: a discussion */
  kind?: SessionKind;
  code?: CodeSessionState;
  /** Each seat's CLI conversation, by member id (in a group: by member and engine) */
  agentThreads?: Record<string, AgentThread>;
  /** Group chat: who speaks next, in order. `maxRounds` is how many turns members may pass among themselves */
  groupQueue?: GroupCall[];
  workflowId?: string;
  conversationMode?: ConversationMode;
  workflowSnapshot?: WorkflowPreset;
  currentNodeId?: string;
  currentNodeLabel?: string;
  pendingHumanGate?: PendingHumanGate | null;
  id: string;
  title: string;
  topic: string;
  acceptanceCriteria: string;
  workspaceDir: string;
  /** The workspace is the discussion's own folder in the app's data (no folder was chosen) */
  workspaceManaged?: boolean;
  maxRounds: number;
  currentRound: number;
  phase: ParliamentPhase;
  members: MemberConfig[];
  moderatorId: string;
  messages: ParliamentMessage[];
  votes: Record<string, MemberVote>;
  deliverable: DeliverableSnapshot | null;
  deliverableHistory: DeliverableSnapshot[];
  finalSummary?: string;
  stopReason?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
  /** When the latest council run (a first start or a refinement) began; direct replies do not count */
  runStartedAt?: number;
  completedAt?: number;
}

export interface CreateParliamentInput {
  kind?: SessionKind;
  workflowId?: string;
  title: string;
  topic?: string;
  acceptanceCriteria?: string;
  workspaceDir?: string;
  maxRounds?: number;
  members?: Omit<MemberConfig, 'id'>[];
  moderatorIndex?: number;
  autoStart?: boolean;
}

export interface UpdateParliamentInput {
  workflowId?: string;
  conversationMode?: ConversationMode;
  title?: string;
  topic?: string;
  acceptanceCriteria?: string;
  workspaceDir?: string;
  maxRounds?: number;
  members?: Array<Omit<MemberConfig, 'id'> & { id?: string }>;
  moderatorId?: string;
  /** Pictures to give members, by member ID; null goes back to the engine's logo. Allowed at any time, also during a run. */
  avatars?: Record<string, string | null>;
}

export interface DispatchPromptInput {
  references?: TextReference[];
  workflowId?: string;
  message: string;
  attachments?: ChatAttachment[];
  acceptanceCriteria?: string;
  workspaceDir?: string;
  maxRounds?: number;
}

export type ParliamentStreamEvent =
  | {
      type: 'session_updated';
      session: ParliamentSession;
    }
  | {
      type: 'message_started';
      sessionId: string;
      message: ParliamentMessage;
    }
  | {
      type: 'message_delta';
      sessionId: string;
      messageId: string;
      delta: string;
    }
  | {
      type: 'thinking_delta';
      sessionId: string;
      messageId: string;
      delta: string;
    }
  | {
      type: 'tool_activity';
      sessionId: string;
      messageId: string;
      activity: ToolActivity;
    }
  | {
      type: 'message_completed';
      sessionId: string;
      message: ParliamentMessage;
    }
  | {
      type: 'phase_changed';
      nodeId?: string;
      nodeLabel?: string;
      sessionId: string;
      phase: ParliamentPhase;
      round: number;
      detail?: string;
    }
  | {
      type: 'deliverable_updated';
      sessionId: string;
      deliverable: DeliverableSnapshot;
    }
  | {
      type: 'vote_recorded';
      sessionId: string;
      vote: MemberVote;
    }
  | {
      type: 'session_completed';
      sessionId: string;
      summary: string;
      stopReason: string;
    }
  | {
      type: 'session_error';
      sessionId: string;
      error: string;
    };
