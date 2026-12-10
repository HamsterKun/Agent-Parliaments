import type {
  ChatAttachment,
  CustomApiConfig,
  EffortLevel,
  HarnessId,
  HarnessStatus,
  SandboxMode,
  ToolActivity,
} from '../../shared/types';
import type { TokenUsage } from '../../shared/usage';

export interface HarnessSessionConfig {
  sessionKey: string;
  memberId: string;
  memberName: string;
  modelId: string;
  effort: EffortLevel;
  cwd: string;
  sandbox: SandboxMode;
  apiConfig?: CustomApiConfig;
  systemInstructions: string;
}

export interface TurnCallbacks {
  onDelta?: (delta: string) => void;
  onThinking?: (delta: string) => void;
  onToolActivity?: (activity: ToolActivity) => void;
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
  createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession>;
  dispose?(): Promise<void>;
}
