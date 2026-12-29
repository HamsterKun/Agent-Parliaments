import type {
  ChatAttachment,
  CustomApiConfig,
  EffortLevel,
  EngineExtension,
  EngineExtensionSelection,
  HarnessId,
  HarnessStatus,
  MemberConfig,
  SandboxMode,
  ToolActivity,
} from '../../shared/types';
import type { TokenUsage } from '../../shared/usage';
import type { EngineQuota } from '../../shared/quota';
import type { HarnessAuthResult } from '../../shared/harness-install';

export type HarnessAuthTarget = Pick<MemberConfig, 'modelId' | 'effort'> & { cwd: string };

export interface HarnessSessionConfig {
  sessionKey: string;
  memberId: string;
  memberName: string;
  modelId: string;
  effort: EffortLevel;
  contextWindow?: number;
  cwd: string;
  sandbox: SandboxMode;
  apiConfig?: CustomApiConfig;
  systemInstructions: string;
  /** Code sessions' developer seats: also run shell commands (builds, tests) in the workspace without asking */
  allowCommands?: boolean;
  /** A folder around `cwd` that the seat may read, but not change: the group's, for a member working in its own */
  readableDir?: string;
  /** The seat's earlier conversation in this session: an adapter that can continue it does, and starts a new one if it cannot */
  resumeId?: string;
}

export interface TurnCallbacks {
  onDelta?: (delta: string) => void;
  onThinking?: (delta: string) => void;
  onToolActivity?: (activity: ToolActivity) => void;
  /** Any other sign of life (an event the adapter does not display): keeps the quiet watchdog from firing */
  onActivity?: () => void;
  /**
   * What to send instead when `resumeId` turns out to be gone and a new conversation is begun: the prompt itself may
   * rely on what was said in the old one
   */
  restartPrompt?: string;
}

export interface TurnResult {
  text: string;
  thinking: string;
  toolEvents: ToolActivity[];
  aborted?: boolean;
  /** Tokens this turn used, when the engine reports them */
  usage?: TokenUsage;
}

export interface HarnessAgentSession {
  readonly harnessId: HarnessId;
  readonly modelId: string;
  readonly effort: EffortLevel;
  /** The id under which the CLI can continue this conversation later; absent where the CLI cannot */
  readonly resumeId?: string;
  sendTurn(
    prompt: string,
    callbacks?: TurnCallbacks,
    signal?: AbortSignal,
    attachments?: ChatAttachment[],
  ): Promise<TurnResult>;
  interrupt(): Promise<void>;
  dispose(): Promise<void>;
}

export interface HarnessAdapter {
  readonly id: HarnessId;
  readonly name: string;
  readonly shortName: string;
  probe(options?: { forceRefresh?: boolean; timeoutMs?: number }): Promise<HarnessStatus>;
  checkAuth?(target: HarnessAuthTarget): Promise<HarnessAuthResult>;
  readonly authPerModel?: boolean;
  createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession>;
  /**
   * What is left on the signed-in account, from the engine's own reporting. Only engines that offer this have it;
   * undefined when there is nothing to tell (signed out, an API key without limits, an older CLI). Uses no tokens.
   */
  readQuota?(): Promise<EngineQuota | undefined>;
  /** Plugins and skills the user has for this engine; only engines that keep them apart from council turns have these */
  listExtensions?(): Promise<EngineExtension[]>;
  applyExtensions?(selection: EngineExtensionSelection): Promise<void>;
  dispose?(): Promise<void>;
}
