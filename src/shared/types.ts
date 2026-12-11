import type { TokenUsage } from './usage';
import type { WorkflowPreset } from './workflow';

export type HarnessId = 'antigravity' | 'codex' | 'claude' | 'deepseek' | 'workbuddy' | 'qoder' | 'qodercn' | 'zcode' | 'custom-api';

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

export interface ModelInfo {
  id: string;
  displayName: string;
  efforts: EffortLevel[];
  defaultEffort?: EffortLevel;
  description?: string;
}

export type HarnessAvailability = 'ready' | 'missing' | 'coming_soon' | 'error';

export interface HarnessStatus {
  id: HarnessId;
  name: string;
  shortName: string;
  description?: string;
  availability: HarnessAvailability;
  binaryPath?: string;
  version?: string;
  models: ModelInfo[];
  installHint?: string;
  error?: string;
  checkedAt: number;
}

export interface MemberConfig {
  id: string;
  displayName: string;
  harnessId: HarnessId;
  modelId: string;
  effort: EffortLevel;
  role: string;
  isModerator: boolean;
  sandbox: SandboxMode;
  apiConfig?: CustomApiConfig;
  customInstructions?: string;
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

export interface ParliamentMessage {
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
  content: string;
  thinking: string;
  toolEvents: ToolActivity[];
  attachments?: ChatAttachment[];
  vote?: MemberVote;
  floor?: FloorMarker;
  streaming?: boolean;
  error?: string;
  /** Tokens the engine reported for this turn */
  usage?: TokenUsage;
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

export interface ParliamentSession {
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
}

export interface DispatchPromptInput {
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
