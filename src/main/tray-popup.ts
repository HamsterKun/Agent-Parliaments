import { BrowserWindow, nativeTheme, screen, type Point } from 'electron';

export interface TrayRow {
  title: string;
  phase: string;
  open: () => void;
}

export interface TrayContent {
  show: string;
  status: string;
  quit: string;
  rows: TrayRow[];
  showWindow: () => void;
  requestQuit: () => void;
}

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const actionPrefix = 'https://tray.invalid/';
const icon = (path: string) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;

export function trayHtml(menu: TrayContent): string {
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;padding:6px;background:#fff;
font:13px "Segoe UI","Microsoft YaHei UI",sans-serif;color:#24252b;user-select:none;overflow:hidden}
a,header{display:flex;align-items:center;gap:8px;padding:0 9px;height:36px;border-radius:9px;white-space:nowrap}
a{color:inherit;text-decoration:none}
a:hover,a:focus-visible{background:#f1f3f7;outline:none}
a:first-child{font-weight:600}
a:first-child svg{color:#4169df}
a:last-child:hover,a:last-child:focus-visible{color:#be123c;background:#fff1f2}
header{font-size:12px;color:#606675;background:#f6f7fa;margin:4px 0}
i{width:7px;height:7px;background:#a1a6b0;border-radius:50%;margin:0 5px;box-shadow:0 0 0 3px #e9eaef}
.live i{background:#0eae79;box-shadow:0 0 0 3px #d7f5ea}
span{flex:1;overflow:hidden;text-overflow:ellipsis}
small{max-width:48%;overflow:hidden;text-overflow:ellipsis;color:#646b79;font-size:11px}
hr{border:none;height:1px;background:#eceef2;margin:5px 7px}
@media (prefers-color-scheme:dark){
body{background:#1d1e23;color:#e7e8eb}
a:hover,a:focus-visible{background:#2a2b31}
a:first-child svg{color:#7d9cf5}
a:last-child:hover,a:last-child:focus-visible{color:#fda4af;background:#3a1f26}
header{color:#a1a4ad;background:#25262c}
i{background:#6f727c;box-shadow:0 0 0 3px #303238}
.live i{background:#34d399;box-shadow:0 0 0 3px #1d3b31}
small{color:#8a8d96}
hr{background:#2e3036}
}
</style>
<a href="${actionPrefix}show">${icon('M3 5h18v14H3z M3 9h18')}<span>${escape(menu.show)}</span></a>
<header class="${menu.rows.length ? 'live' : ''}"><i></i><span>${escape(menu.status)}</span></header>
${menu.rows.map((row, i) => `<a href="${actionPrefix}${i}">${icon('M4 4h16v13H9l-5 4z')}<span>${escape(row.title)}</span><small>${escape(row.phase)}</small></a>`).join('')}
<hr><a href="${actionPrefix}quit">${icon('M12 2v10 M6 5a9 9 0 1 0 12 0')}<span>${escape(menu.quit)}</span></a>`;
}

/**
 * Scriptless menu with no preload. Only actions from this snapshot can be picked.
 *
 * The window is opaque and Windows draws its corners, border and shadow, as it does for its own menus. A transparent
 * window with a rounded card inside showed up as a white square around the card wherever Chromium composites in
 * software (no GPU compositing), which loses window transparency.
 */
export function openTrayPopup(point: Point, menu: TrayContent, fallback: () => void): BrowserWindow {
  const area = screen.getDisplayNearestPoint(point).workArea;
  const labelLength = Array.from(menu.status).reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 12 : 7), 0);
  const width = Math.min(234, Math.max(menu.rows.length ? 220 : 178, 58 + labelLength));
  const height = 139 + menu.rows.length * 36;
  const x = Math.max(area.x, Math.min(point.x - width / 2, area.x + area.width - width));
  const y = point.y - height >= area.y ? point.y - height : Math.min(point.y, area.y + area.height - height);
  const popup = new BrowserWindow({
    width, height, x, y, show: false, frame: false, resizable: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d1e23' : '#ffffff',
    skipTaskbar: true, alwaysOnTop: true, hasShadow: true, roundedCorners: true, type: 'popup',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const actions = new Map(menu.rows.map((row, i) => [actionPrefix + i, row.open]));
  actions.set(actionPrefix + 'show', menu.showWindow);
  actions.set(actionPrefix + 'quit', menu.requestQuit);
  popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  popup.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    const action = actions.get(url);
    if (!action) return;
    popup.destroy();
    action();
  });
  popup.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape') popup.destroy();
    if (input.key === 'ArrowDown' || input.key === 'ArrowUp') {
      event.preventDefault();
      popup.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab', modifiers: input.key === 'ArrowUp' ? ['shift'] : [] });
    }
  });
  popup.once('blur', () => popup.destroy());
  popup.once('ready-to-show', () => { if (!popup.isDestroyed()) popup.show(); });
  void popup.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(trayHtml(menu))).catch(() => {
    if (!popup.isDestroyed()) {
      popup.destroy();
      fallback();
    }
  });
  return popup;
}
