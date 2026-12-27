import type {
  AttachmentStageInput,
  AttachmentStageResult,
  ChatAttachment,
  FeedbackInput,
  ThemePreference,
  CodeChangesResult,
  CreateParliamentInput,
  CustomApiConfig,
  CustomApiModelList,
  CustomApiTestResult,
  TextReference,
  DispatchPromptInput,
  EngineExtension,
  EngineExtensionSelection,
  HarnessId,
  HarnessStatus,
  ModelInfo,
  ParliamentSession,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from './types';
import type { HarnessAuthIssue, HarnessInstallOptions, HarnessInstallProgress, InstallableHarnessId } from './harness-install';
import type { HumanGateDecision, SaveWorkflowInput, WorkflowPreset } from './workflow';
import type { LocalePack } from './i18n/core';
import type { EngineQuota } from './quota';
import type { UpdateState } from './update';
import type { StorageItemId, StorageReport } from './storage';

export const IPC_CHANNELS = {
  HARNESS_LIST: 'parliaments:harness:list',
  HARNESS_REFRESH: 'parliaments:harness:refresh',
  HARNESS_INSTALL_OPTIONS: 'parliaments:harness:install-options',
  HARNESS_INSTALL: 'parliaments:harness:install',
  HARNESS_CANCEL_INSTALL: 'parliaments:harness:cancel-install',
  HARNESS_INSTALL_PROGRESS: 'parliaments:harness:install-progress',
  HARNESS_LOGIN: 'parliaments:harness:login',
  /** Main → window: engines re-checked without being asked (after a login window closes) */
  HARNESS_STATUS: 'parliaments:harness:status',
  CUSTOM_API_LIST_MODELS: 'parliaments:custom-api:list-models',
  CUSTOM_API_TEST: 'parliaments:custom-api:test',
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
  SESSION_RESOLVE_HUMAN_GATE: 'parliaments:session:resolve-human-gate',
  SESSION_DELETE: 'parliaments:session:delete',
  CODE_CHANGES: 'parliaments:code:changes',
  CODE_REVERT: 'parliaments:code:revert',
  WORKFLOW_LIST: 'parliaments:workflow:list',
  WORKFLOW_SAVE: 'parliaments:workflow:save',
  WORKFLOW_DELETE: 'parliaments:workflow:delete',
  WORKFLOW_DUPLICATE: 'parliaments:workflow:duplicate',
  DIALOG_SELECT_DIR: 'parliaments:dialog:select-dir',
  DIALOG_SELECT_FILES: 'parliaments:dialog:select-files',
  DIALOG_SAVE_MARKDOWN: 'parliaments:dialog:save-markdown',
  ENGINES_MIGRATE: 'parliaments:engines:migrate',
  HARNESS_UNINSTALL: 'parliaments:harness:uninstall',
  HARNESS_QUOTA: 'parliaments:harness:quota',
  HARNESS_EXTENSIONS: 'parliaments:harness:extensions',
  HARNESS_APPLY_EXTENSIONS: 'parliaments:harness:apply-extensions',
  STORAGE_REPORT: 'parliaments:storage:report',
  STORAGE_CLEAR: 'parliaments:storage:clear',
  STORAGE_OPEN: 'parliaments:storage:open',
  ATTACHMENTS_STAGE: 'parliaments:attachments:stage',
  SHELL_OPEN_PATH: 'parliaments:shell:open-path',
  EVENT_STREAM: 'parliaments:event:stream',
  I18N_INIT: 'parliaments:i18n:init',
  I18N_SET_LOCALE: 'parliaments:i18n:set-locale',
  I18N_OPEN_PACKS_DIR: 'parliaments:i18n:open-packs-dir',
  UPDATE_WHATS_NEW: 'parliaments:update:whats-new',
  UPDATE_SHOWN: 'parliaments:update:shown',
  UPDATE_GET_STATE: 'parliaments:update:get-state',
  UPDATE_CHECK: 'parliaments:update:check',
  UPDATE_INSTALL: 'parliaments:update:install',
  UPDATE_OPEN_RELEASES: 'parliaments:update:open-releases',
  UPDATE_STATE: 'parliaments:update:state',
  ANALYTICS: 'parliaments:analytics',
  FEEDBACK_AVAILABLE: 'parliaments:feedback:available',
  THEME_GET: 'parliaments:theme:get',
  THEME_SET: 'parliaments:theme:set',
  FEEDBACK_SUBMIT: 'parliaments:feedback:submit',
  WINDOW_ACTION: 'parliaments:window:action',
  APP_OPEN_SESSION: 'parliaments:app:open-session',
  LOG_RENDERER_ERROR: 'parliaments:log:renderer-error',
} as const;

export interface I18nInit {
  /** Locale packs found in the user's locales folder (built-in packs are bundled with each process) */
  externalPacks: LocalePack[];
  locale: string;
}

export type SessionLaunchReply = ParliamentSession | { authIssues: HarnessAuthIssue[] };

export interface ParliamentsApi {
  startupStatistics(enabled?: boolean): Promise<boolean | null>;
  customCaption: boolean;
  windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>;
  i18nInit(saved: string | null): Promise<I18nInit>;
  setLocale(locale: string): Promise<void>;
  openLocalePacksDir(): Promise<void>;
  getWhatsNew(): Promise<string | null>;
  markWhatsNewShown(): Promise<void>;
  getUpdateState(): Promise<UpdateState>;
  checkForUpdates(): Promise<UpdateState>;
  /** Downloads the available update if needed, then restarts the app into the installer */
  installUpdate(): Promise<UpdateState>;
  openReleasesPage(): Promise<void>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  /** The tray menu asks the window to show one of the running discussions */
  onOpenSession(listener: (sessionId: string) => void): () => void;
  /** Writes an error from the window (script error, rejected promise) to the system log */
  logRendererError(message: string, details?: string): void;
  /** Whether this build has a server to send feedback to */
  feedbackAvailable(): Promise<boolean>;
  getTheme(): Promise<ThemePreference>;
  setTheme(theme: ThemePreference): Promise<ThemePreference>;
  submitFeedback(input: FeedbackInput): Promise<void>;
  listWorkflows(): Promise<WorkflowPreset[]>;
  saveWorkflow(preset: SaveWorkflowInput): Promise<WorkflowPreset>;
  deleteWorkflow(workflowId: string): Promise<{ deleted: boolean }>;
  duplicateWorkflow(workflowId: string, newName?: string): Promise<WorkflowPreset>;
  resolveHumanGate(sessionId: string, decision: HumanGateDecision, feedback?: string, references?: TextReference[]): Promise<ParliamentSession>;
  listHarnesses(): Promise<HarnessStatus[]>;
  refreshHarnesses(harnessId?: HarnessId): Promise<HarnessStatus[]>;
  harnessInstallOptions(): Promise<HarnessInstallOptions>;
  migrateEngines(): Promise<void>;
  /** What is left on an engine's account (or behind a custom API key); null where that cannot be told */
  harnessQuota(id: HarnessId, api?: CustomApiConfig, fresh?: boolean): Promise<EngineQuota | null>;
  harnessExtensions(id: HarnessId): Promise<EngineExtension[]>;
  applyHarnessExtensions(id: HarnessId, selection: EngineExtensionSelection): Promise<void>;
  uninstallHarness(id: InstallableHarnessId): Promise<boolean>;
  installHarness(id: InstallableHarnessId): Promise<HarnessStatus[]>;
  cancelHarnessInstall(id: InstallableHarnessId): Promise<void>;
  openHarnessLogin(id: InstallableHarnessId, site?: string): Promise<void>;
  onHarnessInstallProgress(listener: (progress: HarnessInstallProgress) => void): () => void;
  /** Engines re-checked by the app itself, e.g. once a login window closes, so a new sign-in shows its models */
  onHarnessStatus(listener: (harnesses: HarnessStatus[]) => void): () => void;
  listCustomApiModels(config: CustomApiConfig): Promise<CustomApiModelList>;
  testCustomApi(config: CustomApiConfig, modelId: string): Promise<CustomApiTestResult>;
  listSessions(): Promise<ParliamentSession[]>;
  getSession(sessionId: string): Promise<ParliamentSession | null>;
  createSession(input: CreateParliamentInput): Promise<SessionLaunchReply>;
  updateSession(sessionId: string, patch: UpdateParliamentInput): Promise<ParliamentSession>;
  dispatchPrompt(sessionId: string, input: DispatchPromptInput): Promise<SessionLaunchReply>;
  startSession(sessionId: string): Promise<SessionLaunchReply>;
  pauseSession(sessionId: string): Promise<ParliamentSession>;
  resumeSession(sessionId: string): Promise<SessionLaunchReply>;
  stopSession(sessionId: string, reason?: string): Promise<ParliamentSession>;
  interjectSession(
    sessionId: string,
    message: string,
    attachments?: ChatAttachment[],
  ): Promise<SessionLaunchReply>;
  forceFinalizeSession(sessionId: string): Promise<ParliamentSession>;
  deleteSession(sessionId: string): Promise<{ deleted: boolean }>;
  /** Code sessions: what changed in the workspace since the first run began */
  codeChanges(sessionId: string): Promise<CodeChangesResult>;
  /** Code sessions: put the workspace back as it was; returns how many files were restored or removed */
  revertCodeChanges(sessionId: string): Promise<{ files: number }>;
  selectDirectory(defaultPath?: string): Promise<string | null>;
  /** Asks where to save and writes the Markdown there; resolves to the saved path, or null when cancelled */
  saveMarkdown(fileName: string, markdown: string, directory?: string): Promise<string | null>;
  /** Sizes of everything the app keeps on disk */
  storageReport(): Promise<StorageReport>;
  /** Empties a cache that is safe to empty; returns the new report */
  clearStorage(id: StorageItemId): Promise<StorageReport>;
  /** Opens 'data', a storage kind's folder, or `workspace:<sessionId>` in the file manager */
  openStorage(target: StorageItemId | 'data' | `workspace:${string}`): Promise<void>;
  selectFiles(): Promise<AttachmentStageResult>;
  stageAttachments(items: AttachmentStageInput[]): Promise<AttachmentStageResult>;
  getFilePath(file: File): string;
  openPath(filePath: string): Promise<void>;
  onEvent(listener: (event: ParliamentStreamEvent) => void): () => void;
}
