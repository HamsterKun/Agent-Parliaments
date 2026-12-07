import { BrowserWindow, dialog, ipcMain } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  CreateParliamentInput,
  DispatchPromptInput,
  HarnessId,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '../../shared/types';
import type { HarnessRegistry } from '../harnesses/registry';
import type { ParliamentOrchestrator } from '../orchestrator/engine';

export function registerIpcHandlers(
  registry: HarnessRegistry,
  orchestrator: ParliamentOrchestrator,
): void {
  ipcMain.handle(IPC_CHANNELS.HARNESS_LIST, async () => {
    return registry.listStatuses();
  });

  ipcMain.handle(IPC_CHANNELS.HARNESS_REFRESH, async (_event, harnessId?: HarnessId) => {
    return registry.refresh(harnessId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_LIST, async () => {
    return orchestrator.listSessions();
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_GET, async (_event, sessionId: string) => {
    return orchestrator.getSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_CREATE, async (_event, input: CreateParliamentInput) => {
    return orchestrator.createSession(input);
  });

  ipcMain.handle(
    IPC_CHANNELS.SESSION_UPDATE,
    async (_event, sessionId: string, patch: UpdateParliamentInput) => {
      return orchestrator.updateSession(sessionId, patch);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.SESSION_DISPATCH_PROMPT,
    async (_event, sessionId: string, input: DispatchPromptInput) => {
      return orchestrator.dispatchPrompt(sessionId, input);
    },
  );

  ipcMain.handle(IPC_CHANNELS.SESSION_START, async (_event, sessionId: string) => {
    return orchestrator.startSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_PAUSE, async (_event, sessionId: string) => {
    return orchestrator.pauseSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_RESUME, async (_event, sessionId: string) => {
    return orchestrator.resumeSession(sessionId);
  });

  ipcMain.handle(
    IPC_CHANNELS.SESSION_STOP,
    async (_event, sessionId: string, reason?: string) => {
      return orchestrator.stopSession(sessionId, reason);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.SESSION_INTERJECT,
    async (_event, sessionId: string, message: string) => {
      return orchestrator.interjectSession(sessionId, message);
    },
  );

  ipcMain.handle(IPC_CHANNELS.SESSION_FORCE_FINALIZE, async (_event, sessionId: string) => {
    return orchestrator.forceFinalizeSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_DELETE, async (_event, sessionId: string) => {
    const deleted = await orchestrator.deleteSession(sessionId);
    return { deleted };
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_DIR, async () => {
    const win = BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });
}

export function broadcastStreamEvent(event: ParliamentStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.EVENT_STREAM, event);
    }
  }
}
