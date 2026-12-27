import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC_CHANNELS, type ParliamentsApi } from '../shared/ipc';
import type { HarnessInstallProgress } from '../shared/harness-install';
import type { UpdateState } from '../shared/update';
import type {
  AttachmentStageInput,
  ChatAttachment,
  CreateParliamentInput,
  CustomApiConfig,
  DispatchPromptInput,
  HarnessId,
  HarnessStatus,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '../shared/types';

/**
 * ipcRenderer.invoke reports main-process errors as "Error invoking remote method '<channel>': Error: <message>".
 * Strip that wrapper so every caller (and the user) sees the message the main process wrote.
 */
function invoke(channel: string, ...args: unknown[]): Promise<any> {
  return ipcRenderer.invoke(channel, ...args).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(/^Error invoking remote method '[^']*':\s*(?:[A-Za-z]*Error:\s*)?/, ''));
  });
}

const api: ParliamentsApi = {
  startupStatistics: enabled => invoke(IPC_CHANNELS.ANALYTICS, enabled),
  feedbackAvailable: () => invoke(IPC_CHANNELS.FEEDBACK_AVAILABLE),
  getTheme: () => invoke(IPC_CHANNELS.THEME_GET),
  setTheme: theme => invoke(IPC_CHANNELS.THEME_SET, theme),
  submitFeedback: input => invoke(IPC_CHANNELS.FEEDBACK_SUBMIT, input),
  customCaption: process.platform === 'win32',
  windowAction: action => invoke(IPC_CHANNELS.WINDOW_ACTION, action),
  i18nInit: saved => invoke(IPC_CHANNELS.I18N_INIT, saved),
  setLocale: locale => invoke(IPC_CHANNELS.I18N_SET_LOCALE, locale),
  openLocalePacksDir: () => invoke(IPC_CHANNELS.I18N_OPEN_PACKS_DIR),
  listWorkflows: () => invoke(IPC_CHANNELS.WORKFLOW_LIST),
  saveWorkflow: input => invoke(IPC_CHANNELS.WORKFLOW_SAVE, input),
  deleteWorkflow: id => invoke(IPC_CHANNELS.WORKFLOW_DELETE, id),
  duplicateWorkflow: (id, name) => invoke(IPC_CHANNELS.WORKFLOW_DUPLICATE, id, name),
  resolveHumanGate: (id, decision, feedback, references) =>
    invoke(IPC_CHANNELS.SESSION_RESOLVE_HUMAN_GATE, id, decision, feedback, references),
  listHarnesses: () => invoke(IPC_CHANNELS.HARNESS_LIST),
  refreshHarnesses: (harnessId?: HarnessId) =>
    invoke(IPC_CHANNELS.HARNESS_REFRESH, harnessId),
  harnessInstallOptions: () => invoke(IPC_CHANNELS.HARNESS_INSTALL_OPTIONS),
  migrateEngines: () => invoke(IPC_CHANNELS.ENGINES_MIGRATE),
  harnessQuota: (id, api, fresh) => invoke(IPC_CHANNELS.HARNESS_QUOTA, id, api, fresh),
  harnessExtensions: id => invoke(IPC_CHANNELS.HARNESS_EXTENSIONS, id),
  applyHarnessExtensions: (id, selection) => invoke(IPC_CHANNELS.HARNESS_APPLY_EXTENSIONS, id, selection),
  uninstallHarness: id => invoke(IPC_CHANNELS.HARNESS_UNINSTALL, id),
  installHarness: id => invoke(IPC_CHANNELS.HARNESS_INSTALL, id),
  cancelHarnessInstall: id => invoke(IPC_CHANNELS.HARNESS_CANCEL_INSTALL, id),
  openHarnessLogin: (id, site) => invoke(IPC_CHANNELS.HARNESS_LOGIN, id, site),
  getWhatsNew: () => invoke(IPC_CHANNELS.UPDATE_WHATS_NEW),
  markWhatsNewShown: () => invoke(IPC_CHANNELS.UPDATE_SHOWN),
  getUpdateState: () => invoke(IPC_CHANNELS.UPDATE_GET_STATE),
  checkForUpdates: () => invoke(IPC_CHANNELS.UPDATE_CHECK),
  installUpdate: () => invoke(IPC_CHANNELS.UPDATE_INSTALL),
  openReleasesPage: () => invoke(IPC_CHANNELS.UPDATE_OPEN_RELEASES),
  onUpdateState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on(IPC_CHANNELS.UPDATE_STATE, handler);
    return () => { ipcRenderer.off(IPC_CHANNELS.UPDATE_STATE, handler); };
  },
  logRendererError: (message, details) => ipcRenderer.send(IPC_CHANNELS.LOG_RENDERER_ERROR, message, details),
  onOpenSession: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, sessionId: string) => listener(sessionId);
    ipcRenderer.on(IPC_CHANNELS.APP_OPEN_SESSION, handler);
    return () => { ipcRenderer.off(IPC_CHANNELS.APP_OPEN_SESSION, handler); };
  },
  onHarnessInstallProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: HarnessInstallProgress) => listener(progress);
    ipcRenderer.on(IPC_CHANNELS.HARNESS_INSTALL_PROGRESS, handler);
    return () => { ipcRenderer.off(IPC_CHANNELS.HARNESS_INSTALL_PROGRESS, handler); };
  },
  onHarnessStatus: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, harnesses: HarnessStatus[]) => listener(harnesses);
    ipcRenderer.on(IPC_CHANNELS.HARNESS_STATUS, handler);
    return () => { ipcRenderer.off(IPC_CHANNELS.HARNESS_STATUS, handler); };
  },
  listCustomApiModels: (config: CustomApiConfig) =>
    invoke(IPC_CHANNELS.CUSTOM_API_LIST_MODELS, config),
  testCustomApi: (config: CustomApiConfig, modelId: string) =>
    invoke(IPC_CHANNELS.CUSTOM_API_TEST, config, modelId),
  listSessions: () => invoke(IPC_CHANNELS.SESSION_LIST),
  getSession: (sessionId: string) =>
    invoke(IPC_CHANNELS.SESSION_GET, sessionId),
  createSession: (input: CreateParliamentInput) =>
    invoke(IPC_CHANNELS.SESSION_CREATE, input),
  updateSession: (sessionId: string, patch: UpdateParliamentInput) =>
    invoke(IPC_CHANNELS.SESSION_UPDATE, sessionId, patch),
  dispatchPrompt: (sessionId: string, input: DispatchPromptInput) =>
    invoke(IPC_CHANNELS.SESSION_DISPATCH_PROMPT, sessionId, input),
  startSession: (sessionId: string) =>
    invoke(IPC_CHANNELS.SESSION_START, sessionId),
  pauseSession: (sessionId: string) =>
    invoke(IPC_CHANNELS.SESSION_PAUSE, sessionId),
  resumeSession: (sessionId: string) =>
    invoke(IPC_CHANNELS.SESSION_RESUME, sessionId),
  stopSession: (sessionId: string, reason?: string) =>
    invoke(IPC_CHANNELS.SESSION_STOP, sessionId, reason),
  interjectSession: (sessionId: string, message: string, attachments?: ChatAttachment[]) =>
    invoke(IPC_CHANNELS.SESSION_INTERJECT, sessionId, message, attachments),
  forceFinalizeSession: (sessionId: string) =>
    invoke(IPC_CHANNELS.SESSION_FORCE_FINALIZE, sessionId),
  codeChanges: sessionId => invoke(IPC_CHANNELS.CODE_CHANGES, sessionId),
  revertCodeChanges: sessionId => invoke(IPC_CHANNELS.CODE_REVERT, sessionId),
  deleteSession: (sessionId: string) =>
    invoke(IPC_CHANNELS.SESSION_DELETE, sessionId),
  selectDirectory: defaultPath => invoke(IPC_CHANNELS.DIALOG_SELECT_DIR, defaultPath),
  selectFiles: () => invoke(IPC_CHANNELS.DIALOG_SELECT_FILES),
  saveMarkdown: (fileName, markdown, directory) => invoke(IPC_CHANNELS.DIALOG_SAVE_MARKDOWN, fileName, markdown, directory),
  storageReport: () => invoke(IPC_CHANNELS.STORAGE_REPORT),
  clearStorage: id => invoke(IPC_CHANNELS.STORAGE_CLEAR, id),
  openStorage: target => invoke(IPC_CHANNELS.STORAGE_OPEN, target),
  stageAttachments: (items: AttachmentStageInput[]) =>
    invoke(IPC_CHANNELS.ATTACHMENTS_STAGE, items),
  getFilePath: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  openPath: (filePath: string) => invoke(IPC_CHANNELS.SHELL_OPEN_PATH, filePath),
  onEvent: (listener: (event: ParliamentStreamEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: ParliamentStreamEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.EVENT_STREAM, handler);
    return () => {
      ipcRenderer.off(IPC_CHANNELS.EVENT_STREAM, handler);
    };
  },
};

contextBridge.exposeInMainWorld('parliaments', api);
