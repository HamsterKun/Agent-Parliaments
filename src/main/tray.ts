import { app, dialog, Menu, screen, Tray, type BrowserWindow, type MenuItemConstructorOptions, type NativeImage } from 'electron';
import { t, type MessageKey } from '../shared/i18n';
import { isSessionRunning } from '../shared/session-state';
import type { ParliamentSession } from '../shared/types';
import { openTrayPopup } from './tray-popup';

const MAX_LISTED = 10;

export interface AppTrayOptions {
  icon: NativeImage | string;
  /** The main window if it exists and is visible, to parent the quit confirmation */
  visibleWindow: () => BrowserWindow | null;
  showWindow: () => void;
  listSessions: () => ParliamentSession[];
  openSession: (sessionId: string) => void;
}

/** Windows menus read "&" as an accelerator marker */
const menuText = (text: string) => text.replace(/&/g, '&&');
const shorten = (text: string, max = 36) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * The notification-area icon that keeps the app reachable after its window is closed. Left click
 * brings the window back; the right-click menu lists the discussions still running (click one to
 * open it) and is the way to actually quit, with a confirmation while discussions are running.
 */
export class AppTray {
  private tray?: Tray;
  private popup?: BrowserWindow;
  /** Running sessions by id, kept current from session_updated events for the tooltip */
  private readonly running = new Map<string, string>();

  constructor(private readonly options: AppTrayOptions) {}

  create(): void {
    this.tray = new Tray(this.options.icon);
    for (const session of this.options.listSessions()) this.noteSession(session, false);
    this.updateTooltip();
    this.tray.on('click', () => this.options.showWindow());
    this.tray.on('double-click', () => this.options.showWindow());
    this.tray.on('right-click', () => {
      const fallback = () => this.tray?.popUpContextMenu(this.buildMenu());
      if (process.platform !== 'win32') return fallback();
      this.dismissPopup();
      const running = this.currentSessions();
      try {
        this.popup = openTrayPopup(screen.getCursorScreenPoint(), {
          show: t('tray.show'), quit: t('tray.quit'),
          status: running.length ? t('tray.runningHeader', { count: running.length }) : t('tray.noneRunning'),
          rows: running.slice(0, MAX_LISTED).map(session => ({
            title: session.title || t('tray.untitled'),
            phase: t(`phase.${session.phase}` as MessageKey),
            open: () => this.options.openSession(session.id),
          })),
          showWindow: this.options.showWindow,
          requestQuit: () => void this.requestQuit(),
        }, fallback);
      } catch {
        fallback();
      }
    });
  }

  get available(): boolean {
    return Boolean(this.tray && !this.tray.isDestroyed());
  }

  noteSession(session: ParliamentSession, refresh = true): void {
    if (isSessionRunning(session)) this.running.set(session.id, session.title);
    else this.running.delete(session.id);
    if (refresh) this.updateTooltip();
  }

  /** Shown once, the first time the window is closed into the tray */
  showHiddenHint(): void {
    this.tray?.displayBalloon({ iconType: 'info', title: 'Agent Parliaments', content: t('tray.hiddenHint') });
  }

  async requestQuit(): Promise<void> {
    const running = this.options.listSessions().filter(isSessionRunning);
    if (running.length) {
      const parent = this.options.visibleWindow();
      const choice = {
        type: 'warning' as const,
        title: 'Agent Parliaments',
        message: t('tray.quitRunningTitle', { count: running.length }),
        detail: t('tray.quitRunningDetail', { count: running.length }),
        buttons: [t('tray.quitAnyway'), t('common.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      };
      const { response } = parent ? await dialog.showMessageBox(parent, choice) : await dialog.showMessageBox(choice);
      if (response !== 0) return;
    }
    app.quit();
  }

  private dismissPopup(): void {
    if (this.popup && !this.popup.isDestroyed()) this.popup.destroy();
    this.popup = undefined;
  }

  destroy(): void {
    this.dismissPopup();
    if (this.tray && !this.tray.isDestroyed()) this.tray.destroy();
    this.tray = undefined;
  }

  private currentSessions(): ParliamentSession[] {
    const running = this.options.listSessions().filter(isSessionRunning);
    this.running.clear();
    for (const session of running) this.running.set(session.id, session.title);
    this.updateTooltip();

    return running;
  }

  private buildMenu(): Menu {
    const running = this.currentSessions();
    const items: MenuItemConstructorOptions[] = [
      { label: t('tray.show'), click: () => this.options.showWindow() },
      { type: 'separator' },
      { label: running.length ? t('tray.runningHeader', { count: running.length }) : t('tray.noneRunning'), enabled: false },
      ...running.slice(0, MAX_LISTED).map((session): MenuItemConstructorOptions => ({
        label: menuText(`${shorten(session.title || t('tray.untitled'))}  ·  ${t(`phase.${session.phase}` as MessageKey)}`),
        click: () => this.options.openSession(session.id),
      })),
      ...(running.length > MAX_LISTED
        ? [{ label: t('tray.more', { count: running.length - MAX_LISTED }), enabled: false }]
        : []),
      { type: 'separator' },
      { label: t('tray.quit'), click: () => void this.requestQuit() },
    ];
    return Menu.buildFromTemplate(items);
  }

  private updateTooltip(): void {
    if (!this.available) return;
    const count = this.running.size;
    this.tray?.setToolTip(count ? `Agent Parliaments · ${t('tray.tooltipRunning', { count })}` : 'Agent Parliaments');
  }
}
