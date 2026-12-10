import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, Menu, nativeImage, net, session, shell } from 'electron';
import { HarnessRegistry } from './harnesses/registry';
import { HarnessInstaller } from './harnesses/harness-installer';
import { ParliamentOrchestrator } from './orchestrator/engine';
import { AttachmentManager } from './storage/attachments';
import { ParliamentStore } from './storage/store';
import { WorkflowStore } from './storage/workflow-store';
import { StorageService } from './storage/storage-report';
import { autoUpdater } from 'electron-updater';
import { broadcastStreamEvent, broadcastUpdateState, registerIpcHandlers } from './ipc/handlers';
import { UpdateService } from './updater';
import { loadExternalLocalePacks } from './i18n/external-packs';
import { DEFAULT_UI_LOCALE, matchLocale, setLocale } from '../shared/i18n';

let mainWindow: BrowserWindow | null = null;
let registry: HarnessRegistry | null = null;
let orchestrator: ParliamentOrchestrator | null = null;
let installer: HarnessInstaller | null = null;
let updates: UpdateService | null = null;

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

function createMainWindow(): void {
  const appIcon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    icon: appIcon,
    backgroundColor: '#F4F5F7',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#F4F5F7',
      symbolColor: '#3F444E',
      height: 38,
    },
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

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

if (process.env.ELECTRON_RENDERER_URL) {
  app.commandLine.appendSwitch('proxy-bypass-list', '<local>;localhost;127.0.0.1;[::1]');
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.agentparliaments.desktop');
}

app.whenReady().then(() => {
  // Completely disable the default application menu so pressing Alt never pops up File/Edit/View
  Menu.setApplicationMenu(null);
  const dataDir = path.join(app.getPath('userData'), 'parliaments-data');
  // Until the renderer reports the user's choice, main-process text follows the OS language
  const packsDir = path.join(app.getPath('userData'), 'locales');
  const externalPacks = loadExternalLocalePacks(packsDir);
  const systemLocales = app.getPreferredSystemLanguages();
  setLocale(matchLocale([...systemLocales, app.getLocale()], DEFAULT_UI_LOCALE));
  const store = new ParliamentStore(dataDir);
  const workflowStore = new WorkflowStore(dataDir);
  const attachmentManager = new AttachmentManager(dataDir);
  const harnessInstaller = new HarnessInstaller(app.getPath('userData'), (url, init) => net.fetch(url, init));
  installer = harnessInstaller;
  registry = new HarnessRegistry(undefined, id => harnessInstaller.get(id));
  orchestrator = new ParliamentOrchestrator(
    registry,
    store,
    (event) => broadcastStreamEvent(event),
    process.cwd(),
    workflowStore,
  );

  // Checks GitHub Releases for a newer version; dev builds report 'unsupported' and never check
  updates = new UpdateService(autoUpdater, {
    packaged: app.isPackaged,
    currentVersion: app.getVersion(),
    onState: broadcastUpdateState,
  });

  const userData = app.getPath('userData');
  const storage = new StorageService({
    store,
    attachments: path.join(dataDir, 'attachments'),
    engines: path.join(userData, 'engines'),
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
    init: () => ({ externalPacks, systemLocales }),
    packsDir,
  }, updates, storage);
  createMainWindow();
  updates.start();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

let cleaningUp = false;
app.on('before-quit', (event) => {
  if (cleaningUp) return;
  cleaningUp = true;
  event.preventDefault();
  updates?.dispose();
  Promise.allSettled([orchestrator?.disposeAll(), registry?.disposeAll(), installer?.dispose()]).finally(() => {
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
