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
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '../shared/types';

const api: ParliamentsApi = {
  i18nInit: () => ipcRenderer.invoke(IPC_CHANNELS.I18N_INIT),
  setLocale: locale => ipcRenderer.invoke(IPC_CHANNELS.I18N_SET_LOCALE, locale),
  openLocalePacksDir: () => ipcRenderer.invoke(IPC_CHANNELS.I18N_OPEN_PACKS_DIR),
  listWorkflows: () => ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_LIST),
  saveWorkflow: input => ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_SAVE, input),
  deleteWorkflow: id => ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_DELETE, id),
  duplicateWorkflow: (id, name) => ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_DUPLICATE, id, name),
  resolveHumanGate: (id, decision, feedback) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_RESOLVE_HUMAN_GATE, id, decision, feedback),
  listHarnesses: () => ipcRenderer.invoke(IPC_CHANNELS.HARNESS_LIST),
  refreshHarnesses: (harnessId?: HarnessId) =>
    ipcRenderer.invoke(IPC_CHANNELS.HARNESS_REFRESH, harnessId),
  harnessInstallOptions: () => ipcRenderer.invoke(IPC_CHANNELS.HARNESS_INSTALL_OPTIONS),
  installHarness: (id, directory) => ipcRenderer.invoke(IPC_CHANNELS.HARNESS_INSTALL, id, directory),
  cancelHarnessInstall: id => ipcRenderer.invoke(IPC_CHANNELS.HARNESS_CANCEL_INSTALL, id),
  openHarnessLogin: id => ipcRenderer.invoke(IPC_CHANNELS.HARNESS_LOGIN, id),
  getUpdateState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_GET_STATE),
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CHECK),
  installUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_INSTALL),
  openReleasesPage: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_OPEN_RELEASES),
  onUpdateState: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on(IPC_CHANNELS.UPDATE_STATE, handler);
    return () => { ipcRenderer.off(IPC_CHANNELS.UPDATE_STATE, handler); };
  },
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
  listCustomApiModels: (config: CustomApiConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_API_LIST_MODELS, config),
  listSessions: () => ipcRenderer.invoke(IPC_CHANNELS.SESSION_LIST),
  getSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_GET, sessionId),
  createSession: (input: CreateParliamentInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_CREATE, input),
  updateSession: (sessionId: string, patch: UpdateParliamentInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_UPDATE, sessionId, patch),
  dispatchPrompt: (sessionId: string, input: DispatchPromptInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_DISPATCH_PROMPT, sessionId, input),
  startSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_START, sessionId),
  pauseSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_PAUSE, sessionId),
  resumeSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_RESUME, sessionId),
  stopSession: (sessionId: string, reason?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_STOP, sessionId, reason),
  interjectSession: (sessionId: string, message: string, attachments?: ChatAttachment[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_INTERJECT, sessionId, message, attachments),
  forceFinalizeSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_FORCE_FINALIZE, sessionId),
  deleteSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_DELETE, sessionId),
  selectDirectory: defaultPath => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_DIR, defaultPath),
  selectFiles: () => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_FILES),
  saveMarkdown: (fileName, markdown, directory) => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SAVE_MARKDOWN, fileName, markdown, directory),
  storageReport: () => ipcRenderer.invoke(IPC_CHANNELS.STORAGE_REPORT),
  clearStorage: id => ipcRenderer.invoke(IPC_CHANNELS.STORAGE_CLEAR, id),
  openStorage: target => ipcRenderer.invoke(IPC_CHANNELS.STORAGE_OPEN, target),
  stageAttachments: (items: AttachmentStageInput[]) =>
    ipcRenderer.invoke(IPC_CHANNELS.ATTACHMENTS_STAGE, items),
  getFilePath: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  openPath: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.SHELL_OPEN_PATH, filePath),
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
