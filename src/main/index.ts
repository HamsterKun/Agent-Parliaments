import path from 'node:path';
import { app, BrowserWindow, Menu } from 'electron';
import { HarnessRegistry } from './harnesses/registry';
import { ParliamentOrchestrator } from './orchestrator/engine';
import { ParliamentStore } from './storage/store';
import { broadcastStreamEvent, registerIpcHandlers } from './ipc/handlers';

let mainWindow: BrowserWindow | null = null;
let registry: HarnessRegistry | null = null;
let orchestrator: ParliamentOrchestrator | null = null;

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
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
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  // Completely disable the default application menu so pressing Alt never pops up File/Edit/View
  Menu.setApplicationMenu(null);
  const dataDir = path.join(app.getPath('userData'), 'parliaments-data');
  const store = new ParliamentStore(dataDir);
  registry = new HarnessRegistry();
  orchestrator = new ParliamentOrchestrator(
    registry,
    store,
    (event) => broadcastStreamEvent(event),
    process.cwd(),
  );

  registerIpcHandlers(registry, orchestrator);
  createMainWindow();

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
  Promise.allSettled([orchestrator?.disposeAll(), registry?.disposeAll()]).finally(() => {
    app.exit(0);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
