import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc';
import type { HumanGateDecision, SaveWorkflowInput } from '../../shared/workflow';
import type { InstallableHarnessId } from '../../shared/harness-install';
import type {
  AttachmentStageInput,
  ChatAttachment,
  CreateParliamentInput,
  CustomApiConfig,
  DispatchPromptInput,
  HarnessId,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '../../shared/types';
import { fetchCustomApiModels } from '../harnesses/custom-api-adapter';
import type { HarnessInstaller } from '../harnesses/harness-installer';
import type { HarnessRegistry } from '../harnesses/registry';
import type { ParliamentOrchestrator } from '../orchestrator/engine';
import { ATTACHMENT_DIALOG_FILTERS, type AttachmentManager } from '../storage/attachments';
import type { WorkflowStore } from '../storage/workflow-store';

export function registerIpcHandlers(
  registry: HarnessRegistry,
  orchestrator: ParliamentOrchestrator,
  attachments: AttachmentManager,
  installer: HarnessInstaller,
  workflowStore: WorkflowStore,
): void {
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_LIST, () => workflowStore.listPresets());
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_SAVE, (_event, input: SaveWorkflowInput) => workflowStore.savePreset(input));
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_DELETE, (_event, id: string) => ({ deleted: workflowStore.deletePreset(id) }));
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_DUPLICATE, (_event, id: string, name?: string) => workflowStore.duplicatePreset(id, name));
  ipcMain.handle(IPC_CHANNELS.SESSION_RESOLVE_HUMAN_GATE, (_event, id: string, decision: HumanGateDecision, feedback?: string) =>
    orchestrator.resolveHumanGate(id, decision, feedback));

  ipcMain.handle(IPC_CHANNELS.HARNESS_LIST, async () => {
    return registry.listStatuses();
  });

  ipcMain.handle(IPC_CHANNELS.HARNESS_REFRESH, async (_event, harnessId?: HarnessId) => {
    return registry.refresh(harnessId);
  });

  ipcMain.handle(IPC_CHANNELS.HARNESS_INSTALL_OPTIONS, () => installer.options());
  ipcMain.handle(IPC_CHANNELS.HARNESS_INSTALL, async (event, id: InstallableHarnessId, directory: string) => {
    await installer.install(id, directory, progress => {
      if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.HARNESS_INSTALL_PROGRESS, progress);
    });
    return registry.refresh(id);
  });
  ipcMain.handle(IPC_CHANNELS.HARNESS_CANCEL_INSTALL, (_event, id: InstallableHarnessId) => installer.cancel(id));
  ipcMain.handle(IPC_CHANNELS.HARNESS_LOGIN, async (_event, id: InstallableHarnessId) => {
    const binaryPath = installer.get(id)?.binaryPath ?? (await registry.getStatus(id)).binaryPath;
    await installer.openLogin(id, binaryPath);
  });

  ipcMain.handle(IPC_CHANNELS.CUSTOM_API_LIST_MODELS, async (_event, config: CustomApiConfig) => {
    return fetchCustomApiModels(config);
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
    async (_event, sessionId: string, message: string, fileList?: ChatAttachment[]) => {
      return orchestrator.interjectSession(sessionId, message, fileList);
    },
  );

  ipcMain.handle(IPC_CHANNELS.SESSION_FORCE_FINALIZE, async (_event, sessionId: string) => {
    return orchestrator.forceFinalizeSession(sessionId);
  });

  ipcMain.handle(IPC_CHANNELS.SESSION_DELETE, async (_event, sessionId: string) => {
    const deleted = await orchestrator.deleteSession(sessionId);
    return { deleted };
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_DIR, async (_event, defaultPath?: string) => {
    const win = BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory'],
      defaultPath: typeof defaultPath === 'string' ? defaultPath : undefined,
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_FILES, async () => {
    const win = BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      filters: ATTACHMENT_DIALOG_FILTERS,
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return { attachments: [], unsupported: [] };
    }
    return attachments.stageMany(result.filePaths.map((filePath) => ({ filePath })));
  });

  ipcMain.handle(
    IPC_CHANNELS.ATTACHMENTS_STAGE,
    async (_event, items: AttachmentStageInput[]) => {
      return attachments.stageMany(items ?? []);
    },
  );

  ipcMain.handle(IPC_CHANNELS.SHELL_OPEN_PATH, async (_event, filePath: string) => {
    if (filePath?.trim()) {
      await shell.openPath(filePath);
    }
  });
}

export function broadcastStreamEvent(event: ParliamentStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.EVENT_STREAM, event);
    }
  }
}
