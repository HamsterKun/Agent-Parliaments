import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type ParliamentsApi } from '../shared/ipc';
import type {
  CreateParliamentInput,
  DispatchPromptInput,
  HarnessId,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '../shared/types';

const api: ParliamentsApi = {
  listHarnesses: () => ipcRenderer.invoke(IPC_CHANNELS.HARNESS_LIST),
  refreshHarnesses: (harnessId?: HarnessId) =>
    ipcRenderer.invoke(IPC_CHANNELS.HARNESS_REFRESH, harnessId),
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
  interjectSession: (sessionId: string, message: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_INTERJECT, sessionId, message),
  forceFinalizeSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_FORCE_FINALIZE, sessionId),
  deleteSession: (sessionId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SESSION_DELETE, sessionId),
  selectDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.DIALOG_SELECT_DIR),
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
