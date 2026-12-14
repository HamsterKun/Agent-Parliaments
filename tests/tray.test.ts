import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';

const electron = vi.hoisted(() => {
  const trays: Array<{ handlers: Record<string, () => void>; tooltip?: string; menu?: { items: MenuItemConstructorOptions[] } }> = [];
  return {
    trays,
    quit: vi.fn(),
    showMessageBox: vi.fn(async () => ({ response: 1 })),
  };
});

vi.mock('electron', () => ({
  app: { quit: electron.quit },
  dialog: { showMessageBox: electron.showMessageBox },
  Menu: { buildFromTemplate: (items: MenuItemConstructorOptions[]) => ({ items }) },
  Tray: class {
    handlers: Record<string, () => void> = {};
    tooltip?: string;
    menu?: { items: MenuItemConstructorOptions[] };
    constructor() { electron.trays.push(this); }
    on(event: string, handler: () => void) { this.handlers[event] = handler; }
    setToolTip(text: string) { this.tooltip = text; }
    popUpContextMenu(menu: { items: MenuItemConstructorOptions[] }) { this.menu = menu; }
    displayBalloon() {}
    isDestroyed() { return false; }
    destroy() {}
  },
}));

import { trayHtml } from '../src/main/tray-popup';
import { AppTray } from '../src/main/tray';
import { setLocale } from '../src/shared/i18n';
import type { ParliamentSession } from '../src/shared/types';

const session = (id: string, title: string, phase: ParliamentSession['phase']) => ({ id, title, phase }) as ParliamentSession;

describe('tray', () => {
  let sessions: ParliamentSession[];
  const showWindow = vi.fn();
  const openSession = vi.fn();

  beforeEach(() => {
    setLocale('en');
    electron.trays.length = 0;
    electron.quit.mockReset();
    electron.showMessageBox.mockReset();
    showWindow.mockReset();
    openSession.mockReset();
    sessions = [session('a', 'R&D plan', 'blind_draft'), session('b', 'Done one', 'completed'), session('c', 'Quick chat', 'direct_reply')];
  });

  const create = () => {
    const tray = new AppTray({ icon: 'icon.ico', visibleWindow: () => null, showWindow, listSessions: () => sessions, openSession });
    tray.create();
    return { tray, native: electron.trays[0] };
  };

  it('escapes discussion titles in the popup and only links to fixed actions', () => {
    const html = trayHtml({
      show: 'Show', quit: 'Quit', status: 'Running', showWindow, requestQuit: vi.fn(),
      rows: [{ title: 'R&D <a href="bad">', phase: 'Testing', open: vi.fn() }],
    });
    expect(html).toContain('R&amp;D &lt;a href="bad"&gt;');
    expect(html.match(/<a href="[^"]+"/g)).toEqual([
      '<a href="https://tray.invalid/show"', '<a href="https://tray.invalid/0"', '<a href="https://tray.invalid/quit"',
    ]);
  });

  it('lists running discussions in the menu and opens one when picked', () => {
    const { native } = create();
    expect(native.tooltip).toBe('Agent Parliaments · 2 discussions running');
    native.handlers['right-click']();
    const labels = native.menu?.items.map(item => item.label ?? item.type);
    expect(labels).toEqual([
      'Show window', 'separator', 'Discussions running (2)',
      'R&&D plan  ·  Proposals', 'Quick chat  ·  Answering directly',
      'separator', 'Quit',
    ]);
    native.menu?.items[3].click?.({} as never, undefined, {} as never);
    expect(openSession).toHaveBeenCalledWith('a');
    native.handlers.click();
    expect(showWindow).toHaveBeenCalled();
  });

  it('asks before quitting while discussions run, and stays open on cancel', async () => {
    const { tray } = create();
    electron.showMessageBox.mockResolvedValueOnce({ response: 1 });
    await tray.requestQuit();
    expect(electron.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: '2 discussions are still running. Quit anyway?' }));
    expect(electron.quit).not.toHaveBeenCalled();
    electron.showMessageBox.mockResolvedValueOnce({ response: 0 });
    await tray.requestQuit();
    expect(electron.quit).toHaveBeenCalledTimes(1);
  });

  it('quits straight away when nothing is running, and keeps the tooltip current', async () => {
    const { tray, native } = create();
    tray.noteSession(session('a', 'R&D plan', 'completed'));
    tray.noteSession(session('c', 'Quick chat', 'paused'));
    expect(native.tooltip).toBe('Agent Parliaments');
    sessions = sessions.map(item => ({ ...item, phase: 'completed' }));
    await tray.requestQuit();
    expect(electron.showMessageBox).not.toHaveBeenCalled();
    expect(electron.quit).toHaveBeenCalledTimes(1);
  });
});
