import type {
  ChatAttachment,
  CustomApiConfig,
  EffortLevel,
  HarnessId,
  HarnessStatus,
  MemberConfig,
  SandboxMode,
  ToolActivity,
} from '../../shared/types';
import type { TokenUsage } from '../../shared/usage';
import type { HarnessAuthResult } from '../../shared/harness-install';

export type HarnessAuthTarget = Pick<MemberConfig, 'modelId' | 'effort'> & { cwd: string };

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
  /** Any other sign of life (an event the adapter does not display): keeps the quiet watchdog from firing */
  onActivity?: () => void;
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
  checkAuth?(target: HarnessAuthTarget): Promise<HarnessAuthResult>;
  readonly authPerModel?: boolean;
  createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession>;
  dispose?(): Promise<void>;
}
