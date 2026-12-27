import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, net, Notification, session, shell } from 'electron';
import type { ParliamentSession } from '../shared/types';
import { HarnessRegistry } from './harnesses/registry';
import { HarnessInstaller } from './harnesses/harness-installer';
import { ParliamentOrchestrator } from './orchestrator/engine';
import { AttachmentManager } from './storage/attachments';
import { ParliamentStore } from './storage/store';
import { WorkflowStore } from './storage/workflow-store';
import { StorageService } from './storage/storage-report';
import { autoUpdater } from 'electron-updater';
import { broadcastHarnessStatus, broadcastStreamEvent, broadcastUpdateState, registerIpcHandlers } from './ipc/handlers';
import { WhatsNew } from './whats-new';
import { Appearance, WINDOW_BACKGROUND } from './appearance';
import { UpdateService } from './updater';
import { startupAnalytics } from './startup-analytics';
import { AppTray } from './tray';
import { captureProcessOutput, initLogger, logger } from './logger';
import { IPC_CHANNELS } from '../shared/ipc';
import { loadExternalLocalePacks } from './i18n/external-packs';
import { DEFAULT_UI_LOCALE, startupLocale, setLocale } from '../shared/i18n';

let mainWindow: BrowserWindow | null = null;
let appearance: Appearance | null = null;
let registry: HarnessRegistry | null = null;
let orchestrator: ParliamentOrchestrator | null = null;
let installer: HarnessInstaller | null = null;
let updates: UpdateService | null = null;
let tray: AppTray | null = null;
let reportExit: (() => Promise<void>) | undefined;
/** Set once quitting starts: closing the window then really closes it instead of hiding to the tray */
let quitting = false;

captureProcessOutput();

/** A second launch focuses the running app instead of starting another copy on the same data */
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    path.join(app.getAppPath(), 'resources', 'icon.png'),
    path.join(process.resourcesPath, 'icon.ico'),
    path.join(process.resourcesPath, 'icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

function titleBarOverlay() {
  return appearance?.dark
    ? { color: WINDOW_BACKGROUND.dark, symbolColor: '#C9CBD2', height: 38 }
    : { color: WINDOW_BACKGROUND.light, symbolColor: '#3F444E', height: 38 };
}

function createMainWindow(): void {
  const appIcon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    icon: appIcon,
    backgroundColor: appearance?.background ?? WINDOW_BACKGROUND.light,
    titleBarStyle: 'hidden',
    // Windows caption buttons must be part of the page so modal backdrops cover them.
    ...(process.platform === 'win32' ? { frame: false } : { titleBarOverlay: titleBarOverlay() }),
    autoHideMenuBar: true,
    title: 'Agent Parliaments',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logger.error('window', `Renderer process gone: ${details.reason}`, { exitCode: details.exitCode });
  });
  mainWindow.on('unresponsive', () => logger.warn('window', 'Window stopped responding'));
  mainWindow.on('responsive', () => logger.info('window', 'Window is responding again'));

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    let retries = 0;
    mainWindow.webContents.on('did-fail-load', (_event, errorCode, _desc, validatedURL, isMainFrame) => {
      if (!isMainFrame || validatedURL !== devUrl || errorCode === -3 || retries >= 5) return;
      retries += 1;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          void mainWindow.loadURL(devUrl);
        }
      }, 300);
    });
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // Closing the window keeps the app (and any running discussion) alive in the tray
  mainWindow.on('close', (event) => {
    if (quitting || !tray?.available) return;
    event.preventDefault();
    mainWindow?.hide();
    showTrayHintOnce();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** A session that stops and waits for the user says so through the system when its window is not the one in front */
function notifyAway(session: ParliamentSession, text: string): void {
  if (mainWindow?.isFocused() || !Notification.isSupported()) return;
  const notification = new Notification({ title: session.title, body: text });
  notification.on('click', () => openSessionFromTray(session.id));
  notification.show();
}

function openSessionFromTray(sessionId: string): void {
  const fresh = !mainWindow || mainWindow.isDestroyed();
  showMainWindow();
  const contents = mainWindow?.webContents;
  if (!contents) return;
  const send = () => contents.send(IPC_CHANNELS.APP_OPEN_SESSION, sessionId);
  if (fresh || contents.isLoading()) contents.once('did-finish-load', send);
  else send();
}

/** The first close-to-tray explains where the app went; later ones stay quiet */
function showTrayHintOnce(): void {
  const marker = path.join(app.getPath('userData'), 'tray-hint-shown');
  if (fs.existsSync(marker)) return;
  try {
    fs.writeFileSync(marker, new Date().toISOString());
  } catch {
    // still show the hint; it may simply show again next time
  }
  tray?.showHiddenHint();
}

if (process.env.ELECTRON_RENDERER_URL) {
  app.commandLine.appendSwitch('proxy-bypass-list', '<local>;localhost;127.0.0.1;[::1]');
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.agentparliaments.desktop');
}

app.on('second-instance', () => showMainWindow());

app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') logger.warn('app', `${details.type} process gone: ${details.reason}`, { name: details.name, exitCode: details.exitCode });
});

app.whenReady().then(() => {
  if (!primaryInstance) return;
  initLogger(path.join(app.getPath('userData'), 'logs'));
  logger.info('app', `Agent Parliaments ${app.getVersion()} started`, {
    electron: process.versions.electron, platform: `${process.platform} ${process.arch}`, packaged: app.isPackaged,
  });
  // Completely disable the default application menu so pressing Alt never pops up File/Edit/View
  Menu.setApplicationMenu(null);
  appearance = new Appearance(app.getPath('userData'));
  const dataDir = path.join(app.getPath('userData'), 'parliaments-data');
  // The renderer supplies the saved preference before its first render.
  const packsDir = path.join(app.getPath('userData'), 'locales');
  const externalPacks = loadExternalLocalePacks(packsDir);
  setLocale(DEFAULT_UI_LOCALE);
  // Check for legacy profiles before ParliamentStore creates the sessions directory.
  const whatsNew = app.isPackaged ? new WhatsNew(dataDir, app.getVersion()) : undefined;
  const store = new ParliamentStore(dataDir);
  const workflowStore = new WorkflowStore(dataDir);
  const attachmentManager = new AttachmentManager(dataDir);
  const harnessInstaller = new HarnessInstaller(app.getPath('userData'), (url, init) => net.fetch(url, init));
  installer = harnessInstaller;
  registry = new HarnessRegistry(undefined, id => harnessInstaller.get(id), broadcastHarnessStatus);
  orchestrator = new ParliamentOrchestrator(
    registry,
    store,
    (event) => {
      broadcastStreamEvent(event);
      if (event.type === 'session_updated') tray?.noteSession(event.session);
    },
    process.cwd(),
    workflowStore,
    notifyAway,
  );

  // Checks GitHub Releases for a newer version; dev builds report 'unsupported' and never check
  updates = new UpdateService(autoUpdater, {
    packaged: app.isPackaged,
    currentVersion: app.getVersion(),
    onState: broadcastUpdateState,
    hasPendingTasks: () => Boolean(quitting || orchestrator?.busy || harnessInstaller.busy),
  });

  const userData = app.getPath('userData');
  const analytics = startupAnalytics(userData);
  const storage = new StorageService({
    store,
    attachments: path.join(dataDir, 'attachments'),
    get engines() { return harnessInstaller.options().directory; },
    get legacyEngines() { return harnessInstaller.legacyFolders(); },
    logs: path.join(userData, 'logs'),
    // electron-updater keeps downloads in <local app data>/<app name>-updater
    updateCache: path.join(process.env.LOCALAPPDATA ?? path.join(app.getPath('home'), 'AppData', 'Local'), `${app.getName()}-updater`),
    webCaches: ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache'].map(name => path.join(userData, name)),
    clearWebCache: async () => {
      await session.defaultSession.clearCache();
      await session.defaultSession.clearCodeCaches({});
    },
    canClearUpdateCache: () => !['downloading', 'downloaded'].includes(updates?.getState().status ?? ''),
    openPath: target => shell.openPath(target),
  });

  registerIpcHandlers(registry, orchestrator, attachmentManager, harnessInstaller, workflowStore, {
    init: saved => {
      const locale = startupLocale(saved, () => {
        const languages = app.getPreferredSystemLanguages();
        return languages.length ? languages : [app.getLocale()];
      });
      return { externalPacks, locale: setLocale(locale) };
    },
    packsDir,
  }, updates, storage, analytics, appearance, whatsNew);
  // The window's own background (seen while it resizes or loads) and the macOS caption follow the theme
  nativeTheme.on('updated', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.setBackgroundColor(appearance!.background);
    if (process.platform !== 'win32') mainWindow.setTitleBarOverlay(titleBarOverlay());
  });
  createMainWindow();
  updates.start();
  reportExit = analytics.exit;
  void analytics.report();

  const engine = orchestrator;
  tray = new AppTray({
    icon: resolveAppIcon() ?? path.join(process.resourcesPath, 'icon.ico'),
    visibleWindow: () => (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : null),
    showWindow: showMainWindow,
    listSessions: () => engine.listSessions(),
    openSession: openSessionFromTray,
  });
  try {
    tray.create();
  } catch (error) {
    // Without a tray icon, closing the window falls back to quitting (see the close handler)
    console.warn('Tray icon unavailable:', error);
    tray = null;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

let cleaningUp = false;
app.on('before-quit', (event) => {
  quitting = true;
  if (cleaningUp) return;
  logger.info('app', 'Quitting');
  cleaningUp = true;
  event.preventDefault();
  updates?.dispose();
  tray?.destroy();
  Promise.allSettled([orchestrator?.disposeAll(), registry?.disposeAll(), installer?.dispose(), reportExit?.()]).finally(() => {
    // quit() rather than exit(): exit() skips the 'quit' event, which electron-updater listens to in
    // order to install a downloaded update when the app closes. before-quit returns early this time.
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
