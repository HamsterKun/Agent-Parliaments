import type {
  CreateParliamentInput,
  DispatchPromptInput,
  HarnessId,
  HarnessStatus,
  ParliamentSession,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from './types';

export const IPC_CHANNELS = {
  HARNESS_LIST: 'parliaments:harness:list',
  HARNESS_REFRESH: 'parliaments:harness:refresh',
  SESSION_LIST: 'parliaments:session:list',
  SESSION_GET: 'parliaments:session:get',
  SESSION_CREATE: 'parliaments:session:create',
  SESSION_UPDATE: 'parliaments:session:update',
  SESSION_DISPATCH_PROMPT: 'parliaments:session:dispatch-prompt',
  SESSION_START: 'parliaments:session:start',
  SESSION_PAUSE: 'parliaments:session:pause',
  SESSION_RESUME: 'parliaments:session:resume',
  SESSION_STOP: 'parliaments:session:stop',
  SESSION_INTERJECT: 'parliaments:session:interject',
  SESSION_FORCE_FINALIZE: 'parliaments:session:force-finalize',
  SESSION_DELETE: 'parliaments:session:delete',
  DIALOG_SELECT_DIR: 'parliaments:dialog:select-dir',
  EVENT_STREAM: 'parliaments:event:stream',
} as const;

export interface ParliamentsApi {
  listHarnesses(): Promise<HarnessStatus[]>;
  refreshHarnesses(harnessId?: HarnessId): Promise<HarnessStatus[]>;
  listSessions(): Promise<ParliamentSession[]>;
  getSession(sessionId: string): Promise<ParliamentSession | null>;
  createSession(input: CreateParliamentInput): Promise<ParliamentSession>;
  updateSession(sessionId: string, patch: UpdateParliamentInput): Promise<ParliamentSession>;
  dispatchPrompt(sessionId: string, input: DispatchPromptInput): Promise<ParliamentSession>;
  startSession(sessionId: string): Promise<ParliamentSession>;
  pauseSession(sessionId: string): Promise<ParliamentSession>;
  resumeSession(sessionId: string): Promise<ParliamentSession>;
  stopSession(sessionId: string, reason?: string): Promise<ParliamentSession>;
  interjectSession(sessionId: string, message: string): Promise<ParliamentSession>;
  forceFinalizeSession(sessionId: string): Promise<ParliamentSession>;
  deleteSession(sessionId: string): Promise<{ deleted: boolean }>;
  selectDirectory(): Promise<string | null>;
  onEvent(listener: (event: ParliamentStreamEvent) => void): () => void;
}
