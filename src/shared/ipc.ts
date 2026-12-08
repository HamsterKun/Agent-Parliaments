import type {
  AttachmentStageInput,
  AttachmentStageResult,
  ChatAttachment,
  CreateParliamentInput,
  CustomApiConfig,
  DispatchPromptInput,
  HarnessId,
  HarnessStatus,
  ModelInfo,
  ParliamentSession,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from './types';

export const IPC_CHANNELS = {
  HARNESS_LIST: 'parliaments:harness:list',
  HARNESS_REFRESH: 'parliaments:harness:refresh',
  CUSTOM_API_LIST_MODELS: 'parliaments:custom-api:list-models',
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
  DIALOG_SELECT_FILES: 'parliaments:dialog:select-files',
  ATTACHMENTS_STAGE: 'parliaments:attachments:stage',
  SHELL_OPEN_PATH: 'parliaments:shell:open-path',
  EVENT_STREAM: 'parliaments:event:stream',
} as const;

export interface ParliamentsApi {
  listHarnesses(): Promise<HarnessStatus[]>;
  refreshHarnesses(harnessId?: HarnessId): Promise<HarnessStatus[]>;
  listCustomApiModels(config: CustomApiConfig): Promise<ModelInfo[]>;
  listSessions(): Promise<ParliamentSession[]>;
  getSession(sessionId: string): Promise<ParliamentSession | null>;
  createSession(input: CreateParliamentInput): Promise<ParliamentSession>;
  updateSession(sessionId: string, patch: UpdateParliamentInput): Promise<ParliamentSession>;
  dispatchPrompt(sessionId: string, input: DispatchPromptInput): Promise<ParliamentSession>;
  startSession(sessionId: string): Promise<ParliamentSession>;
  pauseSession(sessionId: string): Promise<ParliamentSession>;
  resumeSession(sessionId: string): Promise<ParliamentSession>;
  stopSession(sessionId: string, reason?: string): Promise<ParliamentSession>;
  interjectSession(
    sessionId: string,
    message: string,
    attachments?: ChatAttachment[],
  ): Promise<ParliamentSession>;
  forceFinalizeSession(sessionId: string): Promise<ParliamentSession>;
  deleteSession(sessionId: string): Promise<{ deleted: boolean }>;
  selectDirectory(): Promise<string | null>;
  selectFiles(): Promise<AttachmentStageResult>;
  stageAttachments(items: AttachmentStageInput[]): Promise<AttachmentStageResult>;
  getFilePath(file: File): string;
  openPath(filePath: string): Promise<void>;
  onEvent(listener: (event: ParliamentStreamEvent) => void): () => void;
}
