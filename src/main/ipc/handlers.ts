import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { logger, logsDirectory } from '../logger';
import { submitFeedback } from '../feedback';
import { IPC_CHANNELS, type I18nInit, type SessionLaunchReply } from '../../shared/ipc';
import { isSessionRunning } from '../../shared/session-state';
import { setLocale, t } from '../../shared/i18n';
import type { HumanGateDecision, SaveWorkflowInput } from '../../shared/workflow';
import type { InstallableHarnessId } from '../../shared/harness-install';
import type {
  AttachmentStageInput,
  ChatAttachment,
  CreateParliamentInput,
  CustomApiConfig,
  TextReference,
  DispatchPromptInput,
  EngineExtensionSelection,
  HarnessId,
  HarnessStatus,
  ParliamentSession,
  ParliamentStreamEvent,
  UpdateParliamentInput,
} from '../../shared/types';
import { listCustomApiModels, testCustomApiConnection } from '../harnesses/custom-api-adapter';
import type { HarnessInstaller } from '../harnesses/harness-installer';
import { HarnessAuthError, type HarnessRegistry } from '../harnesses/registry';
import type { ParliamentOrchestrator } from '../orchestrator/engine';
import { attachmentDialogFilters, type AttachmentManager } from '../storage/attachments';
import type { WorkflowStore } from '../storage/workflow-store';
import type { StorageService } from '../storage/storage-report';
import { RELEASES_URL, type UpdateService } from '../updater';
import type { startupAnalytics } from '../startup-analytics';
import type { WhatsNew } from '../whats-new';
import type { Appearance } from '../appearance';
import type { UpdateState } from '../../shared/update';

async function launchReply(operation: Promise<ParliamentSession>): Promise<SessionLaunchReply> {
  try {
    return await operation;
  } catch (error) {
    if (error instanceof HarnessAuthError) return { authIssues: error.issues };
    throw error;
  }
}

/**
 * ipcMain.handle with failures written to the system log: the renderer only shows the message, so the
 * log keeps the channel and stack. Arguments are deliberately not logged (they can hold API keys).
 */
function handle<A extends unknown[]>(channel: string, listener: (event: IpcMainInvokeEvent, ...args: A) => unknown): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await listener(event, ...(args as A));
    } catch (error) {
      logger.warn('ipc', `${channel} failed`, error);
      throw error;
    }
  });
}

export function registerIpcHandlers(
  registry: HarnessRegistry,
  orchestrator: ParliamentOrchestrator,
  attachments: AttachmentManager,
  installer: HarnessInstaller,
  workflowStore: WorkflowStore,
  i18n: { init: (saved: string | null) => I18nInit; packsDir: string },
  updates: UpdateService,
  storage: StorageService,
  analytics: ReturnType<typeof startupAnalytics>,
  appearance: Appearance,
  whatsNew?: WhatsNew,
): void {
  handle(IPC_CHANNELS.THEME_GET, () => appearance.theme);
  handle(IPC_CHANNELS.THEME_SET, (_event, theme: unknown) => appearance.set(theme));
  handle(IPC_CHANNELS.ANALYTICS, (_event, enabled?: boolean) => analytics.preference(enabled));
  handle(IPC_CHANNELS.FEEDBACK_AVAILABLE, () => analytics.feedbackAvailable);
  handle(IPC_CHANNELS.FEEDBACK_SUBMIT, (_event, input: unknown) => submitFeedback(input, {
    version: app.getVersion(),
    platform: `${process.platform} ${process.arch} ${os.release()}`,
    logsDir: logsDirectory(),
    send: payload => analytics.sendFeedback(payload),
  }));
  handle(IPC_CHANNELS.STORAGE_REPORT, () => storage.report());
  handle(IPC_CHANNELS.STORAGE_CLEAR, (_event, id: unknown) => storage.clear(id));
  handle(IPC_CHANNELS.STORAGE_OPEN, (_event, target: unknown) => storage.open(target));
  ipcMain.on(IPC_CHANNELS.LOG_RENDERER_ERROR, (_event, message: unknown, details: unknown) => {
    logger.error('renderer', String(message).slice(0, 2000), typeof details === 'string' ? details.slice(0, 8000) : undefined);
  });
  handle(IPC_CHANNELS.WINDOW_ACTION, (event, action: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (action === 'minimize') win.minimize();
    if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    if (action === 'close') win.close();
  });
  handle(IPC_CHANNELS.UPDATE_WHATS_NEW, () => whatsNew?.get() ?? null);
  handle(IPC_CHANNELS.UPDATE_SHOWN, () => whatsNew?.markShown());
  handle(IPC_CHANNELS.UPDATE_GET_STATE, () => updates.getState());
  handle(IPC_CHANNELS.UPDATE_CHECK, () => updates.check());
  handle(IPC_CHANNELS.UPDATE_INSTALL, () => updates.install());
  handle(IPC_CHANNELS.UPDATE_OPEN_RELEASES, () => shell.openExternal(RELEASES_URL));
  handle(IPC_CHANNELS.I18N_INIT, (_event, saved: unknown) => i18n.init(typeof saved === 'string' ? saved : null));
  handle(IPC_CHANNELS.I18N_SET_LOCALE, (_event, locale: string) => {
    if (typeof locale === 'string') setLocale(locale);
  });
  handle(IPC_CHANNELS.I18N_OPEN_PACKS_DIR, async () => {
    const error = await shell.openPath(i18n.packsDir);
    if (error) throw new Error(error);
  });
  handle(IPC_CHANNELS.WORKFLOW_LIST, () => workflowStore.listPresets());
  handle(IPC_CHANNELS.WORKFLOW_SAVE, (_event, input: SaveWorkflowInput) => workflowStore.savePreset(input));
  handle(IPC_CHANNELS.WORKFLOW_DELETE, (_event, id: string) => ({ deleted: workflowStore.deletePreset(id) }));
  handle(IPC_CHANNELS.WORKFLOW_DUPLICATE, (_event, id: string, name?: string) => workflowStore.duplicatePreset(id, name));
  handle(IPC_CHANNELS.SESSION_RESOLVE_HUMAN_GATE, (_event, id: string, decision: HumanGateDecision, feedback?: string, references?: TextReference[]) => {
    installer.assertAvailable();
    return orchestrator.resolveHumanGate(id, decision, feedback, references);
  });

  handle(IPC_CHANNELS.HARNESS_LIST, async () => {
    installer.assertAvailable();
    return registry.listStatuses();
  });

  handle(IPC_CHANNELS.HARNESS_REFRESH, async (_event, harnessId?: HarnessId) => {
    installer.assertAvailable();
    return registry.refresh(harnessId);
  });

  function requireIdle() {
    installer.assertAvailable();
    if (registry.checking || orchestrator.listSessions().some(isSessionRunning)) throw new Error(t('storage.engineBusy'));
  }

  handle(IPC_CHANNELS.ENGINES_MIGRATE, async event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const result = await dialog.showOpenDialog(win, {
      title: t('storage.chooseEngines'), properties: ['openDirectory', 'createDirectory'],
      defaultPath: path.dirname(installer.options().directory),
    });
    if (result.canceled || !result.filePaths[0]) return;
    requireIdle();
    try {
      await installer.migrate(result.filePaths[0]);
    } finally {
      void registry.refresh();
    }
  });
  handle(IPC_CHANNELS.HARNESS_UNINSTALL, async (event, id: InstallableHarnessId) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !installer.options().managed.includes(id)) return false;
    const result = await dialog.showMessageBox(win, {
      type: 'warning', message: t('install.removeTitle', { name: registry.getAdapter(id).name }),
      detail: t('install.removeDetail'), buttons: [t('common.cancel'), t('common.delete')],
      defaultId: 0, cancelId: 0,
    });
    if (result.response !== 1) return false;
    requireIdle();
    // Quiet group chats keep their CLIs open, which would hold the files being removed or replaced
    await orchestrator.releaseIdleGroups();
    try {
      await installer.uninstall(id);
    } finally {
      await registry.refresh(id);
    }
    return true;
  });

  handle(IPC_CHANNELS.HARNESS_QUOTA, async (_event, id: HarnessId, api?: CustomApiConfig, fresh?: boolean) =>
    // An engine being installed or removed has no CLI to ask
    (installer.busy ? null : await registry.quota(id, api, fresh) ?? null));
  handle(IPC_CHANNELS.HARNESS_EXTENSIONS, (_event, id: HarnessId) => registry.getAdapter(id).listExtensions?.() ?? []);
  handle(IPC_CHANNELS.HARNESS_APPLY_EXTENSIONS, async (_event, id: HarnessId, selection: EngineExtensionSelection) => {
    installer.assertAvailable();
    if (orchestrator.listSessions().some(isSessionRunning)) throw new Error(t('storage.engineBusy'));
    await orchestrator.releaseIdleGroups();
    try {
      await registry.getAdapter(id).applyExtensions?.(selection);
    } finally {
      void registry.refresh(id).catch(error => logger.warn('ipc', `Re-checking ${id} after a plugin change failed`, error));
    }
  });

  handle(IPC_CHANNELS.HARNESS_INSTALL_OPTIONS, () => installer.options());
  handle(IPC_CHANNELS.HARNESS_INSTALL, async (event, id: InstallableHarnessId) => {
    await orchestrator.releaseIdleGroups();
    await installer.install(id, progress => {
      if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.HARNESS_INSTALL_PROGRESS, progress);
    });
    installer.assertAvailable();
    return registry.refresh(id);
  });
  handle(IPC_CHANNELS.HARNESS_CANCEL_INSTALL, (_event, id: InstallableHarnessId) => installer.cancel(id));
  handle(IPC_CHANNELS.HARNESS_LOGIN, async (_event, id: InstallableHarnessId, site?: string) => {
    installer.assertAvailable();
    const binaryPath = installer.get(id)?.binaryPath ?? (await registry.getStatus(id)).binaryPath;
    // Once the login window closes, check the engine again: a fresh sign-in can change what it offers (Qoder lists
    // its models only when signed in), and the user should not have to press refresh for it
    await installer.openLogin(id, binaryPath, site, () => {
      void registry.refresh(id).catch(error => logger.warn('ipc', `Re-checking ${id} after login failed`, error));
    });
  });

  handle(IPC_CHANNELS.CUSTOM_API_LIST_MODELS, async (_event, config: CustomApiConfig) => {
    return listCustomApiModels(config);
  });
  handle(IPC_CHANNELS.CUSTOM_API_TEST, async (_event, config: CustomApiConfig, modelId: string) => {
    return testCustomApiConnection(config, String(modelId ?? ''));
  });

  handle(IPC_CHANNELS.SESSION_LIST, async () => {
    return orchestrator.listSessions();
  });

  handle(IPC_CHANNELS.SESSION_GET, async (_event, sessionId: string) => {
    return orchestrator.getSession(sessionId);
  });

  handle(IPC_CHANNELS.SESSION_CREATE, async (_event, input: CreateParliamentInput) => {
    installer.assertAvailable();
    return launchReply(orchestrator.createSession(input));
  });

  handle(
    IPC_CHANNELS.SESSION_UPDATE,
    async (_event, sessionId: string, patch: UpdateParliamentInput) => {
      installer.assertAvailable();
      return orchestrator.updateSession(sessionId, patch);
    },
  );

  handle(
    IPC_CHANNELS.SESSION_DISPATCH_PROMPT,
    async (_event, sessionId: string, input: DispatchPromptInput) => {
      installer.assertAvailable();
      return launchReply(orchestrator.dispatchPrompt(sessionId, input));
    },
  );

  handle(IPC_CHANNELS.SESSION_START, async (_event, sessionId: string) => {
    installer.assertAvailable();
    return launchReply(orchestrator.startSession(sessionId));
  });

  handle(IPC_CHANNELS.SESSION_PAUSE, async (_event, sessionId: string) => {
    return orchestrator.pauseSession(sessionId);
  });

  handle(IPC_CHANNELS.SESSION_RESUME, async (_event, sessionId: string) => {
    installer.assertAvailable();
    return launchReply(orchestrator.resumeSession(sessionId));
  });

  handle(
    IPC_CHANNELS.SESSION_STOP,
    async (_event, sessionId: string, reason?: string) => {
      return orchestrator.stopSession(sessionId, reason);
    },
  );

  handle(
    IPC_CHANNELS.SESSION_INTERJECT,
    async (_event, sessionId: string, message: string, fileList?: ChatAttachment[]) => {
      installer.assertAvailable();
      return launchReply(orchestrator.interjectSession(sessionId, message, fileList));
    },
  );

  handle(IPC_CHANNELS.SESSION_FORCE_FINALIZE, async (_event, sessionId: string) => {
    installer.assertAvailable();
    return orchestrator.forceFinalizeSession(sessionId);
  });

  handle(IPC_CHANNELS.CODE_CHANGES, (_event, sessionId: string) => orchestrator.codeChanges(sessionId));
  handle(IPC_CHANNELS.CODE_REVERT, async (_event, sessionId: string) => ({ files: await orchestrator.revertCodeChanges(sessionId) }));

  handle(IPC_CHANNELS.SESSION_DELETE, async (_event, sessionId: string) => {
    const deleted = await orchestrator.deleteSession(sessionId);
    return { deleted };
  });

  handle(IPC_CHANNELS.DIALOG_SELECT_DIR, async (_event, defaultPath?: string) => {
    const win = BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory'],
      defaultPath: typeof defaultPath === 'string' ? defaultPath : undefined,
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  handle(IPC_CHANNELS.DIALOG_SAVE_MARKDOWN, async (_event, fileName: unknown, markdown: unknown, directory?: unknown) => {
    if (typeof markdown !== 'string') throw new Error('Nothing to save');
    // Keep the suggested name a plain file name: no folders, no characters Windows rejects
    const base = (typeof fileName === 'string' ? fileName : '').replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
      || 'deliverable';
    const name = /\.(md|markdown)$/i.test(base) ? base : `${base}.md`;
    const folder = typeof directory === 'string' && directory.trim() ? directory : app.getPath('downloads');
    const win = BrowserWindow.getFocusedWindow();
    const options: Electron.SaveDialogOptions = {
      defaultPath: path.join(folder, name),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    await writeFile(result.filePath, markdown, 'utf8');
    return result.filePath;
  });

  handle(IPC_CHANNELS.DIALOG_SELECT_FILES, async () => {
    const win = BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      filters: attachmentDialogFilters(),
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return { attachments: [], unsupported: [] };
    }
    return attachments.stageMany(result.filePaths.map((filePath) => ({ filePath })));
  });

  handle(
    IPC_CHANNELS.ATTACHMENTS_STAGE,
    async (_event, items: AttachmentStageInput[]) => {
      return attachments.stageMany(items ?? []);
    },
  );

  handle(IPC_CHANNELS.SHELL_OPEN_PATH, async (_event, filePath: string) => {
    if (filePath?.trim()) {
      await shell.openPath(filePath);
    }
  });
}

export function broadcastUpdateState(state: UpdateState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.UPDATE_STATE, state);
  }
}

export function broadcastHarnessStatus(harnesses: HarnessStatus[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.HARNESS_STATUS, harnesses);
  }
}

export function broadcastStreamEvent(event: ParliamentStreamEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.EVENT_STREAM, event);
    }
  }
}
