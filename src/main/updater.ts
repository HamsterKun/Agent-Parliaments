import type { ProgressInfo, UpdateDownloadedEvent, UpdateInfo } from 'electron-updater';
import { releaseNotesText, updateErrorText, type UpdateState } from '../shared/update';
import { logger } from './logger';

/** The part of electron-updater's AppUpdater this service drives (an injectable fake in tests). */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'checking-for-update' | 'update-not-available', listener: () => void): unknown;
  on(event: 'update-available', listener: (info: UpdateInfo) => void): unknown;
  on(event: 'download-progress', listener: (progress: ProgressInfo) => void): unknown;
  on(event: 'update-downloaded', listener: (event: UpdateDownloadedEvent) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export interface UpdateServiceOptions {
  /** Only packaged builds carry app-update.yml; dev builds report 'unsupported' and never check */
  packaged: boolean;
  currentVersion: string;
  onState: (state: UpdateState) => void;
  hasPendingTasks?: () => boolean;
  /** First background check after launch, ms */
  firstCheckDelay?: number;
  /** Background re-check interval, ms */
  checkInterval?: number;
}

/** Where people can read every release (kept in step with build.publish in package.json). */
export const RELEASES_URL = 'https://github.com/HamsterKun/Agent-Parliaments/releases';

/**
 * Checks GitHub Releases (latest.yml) in the background and, when the user asks, downloads the new
 * installer and restarts into it. Checking is automatic; downloading never starts on its own, and
 * automatic restart is skipped if there is unfinished work.
 */
export class UpdateService {
  private restartQueued = false;
  private state: UpdateState;
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(private readonly updater: Updater, private readonly options: UpdateServiceOptions) {
    this.state = { status: options.packaged ? 'idle' : 'unsupported', currentVersion: options.currentVersion };
    if (!options.packaged) return;

    updater.autoDownload = false;
    // A downloaded update the user did not restart for is still installed when they quit
    updater.autoInstallOnAppQuit = true;
    updater.on('checking-for-update', () => this.patch({ status: 'checking', error: undefined }));
    updater.on('update-not-available', () => this.patch({ status: 'up-to-date', checkedAt: Date.now() }));
    updater.on('update-available', info => {
      this.patch({ status: 'available', checkedAt: Date.now(), ...describe(info) });
    });
    updater.on('download-progress', progress => this.patch({
      status: 'downloading',
      progress: {
        percent: Math.max(0, Math.min(100, progress.percent)),
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      },
    }));
    updater.on('update-downloaded', info => {
      this.patch({ status: 'downloaded', progress: undefined, ...describe(info) });
      if (this.state.installRequested) this.restart();
    });
    updater.on('error', error => this.fail(error));
  }

  getState(): UpdateState {
    return this.state;
  }

  /** Starts the background schedule: one check shortly after launch, then periodic re-checks. */
  start(): void {
    if (this.state.status === 'unsupported') return;
    const first = setTimeout(() => void this.check(), this.options.firstCheckDelay ?? 10_000);
    const repeat = setInterval(() => void this.check(), this.options.checkInterval ?? 6 * 60 * 60 * 1000);
    for (const timer of [first, repeat]) {
      timer.unref?.();
      this.timers.push(timer);
    }
  }

  async check(): Promise<UpdateState> {
    // Never interrupt a check or a download in progress, and keep a finished download
    if (['unsupported', 'checking', 'downloading', 'downloaded'].includes(this.state.status)) return this.state;
    this.patch({ status: 'checking', error: undefined });
    try {
      await this.updater.checkForUpdates();
    } catch (error) {
      this.fail(error);
    }
    return this.state;
  }

  /** Downloads the update if needed, then restarts into the installer. */
  async install(): Promise<UpdateState> {
    switch (this.state.status) {
      case 'downloaded':
        this.patch({ installRequested: true });
        this.restart();
        return this.state;
      case 'downloading':
        this.patch({ installRequested: true });
        return this.state;
      case 'available':
        this.patch({
          status: 'downloading',
          installRequested: true,
          error: undefined,
          progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
        });
        try {
          await this.updater.downloadUpdate();
        } catch (error) {
          this.fail(error);
        }
        return this.state;
      default:
        throw new Error(`No update to install (status: ${this.state.status})`);
    }
  }

  dispose(): void {
    for (const timer of this.timers.splice(0)) clearTimeout(timer);
  }

  private restart(): void {
    // Silent install, then relaunch the updated app. Quitting runs the usual cleanup in before-quit.
    if (this.restartQueued) return;
    this.restartQueued = true;
    setImmediate(() => {
      if (this.state.status !== 'downloaded' || this.options.hasPendingTasks?.()) {
        this.restartQueued = false;
        this.patch({ installRequested: false });
        return;
      }
      this.updater.quitAndInstall(true, true);
    });
  }

  private fail(error: unknown): void {
    this.restartQueued = false;
    // electron-updater both emits 'error' and rejects the call, so this runs twice per failure.
    // A failed download leaves the release available to retry; a failed check is just an error.
    const downloadFailed = this.state.status === 'downloading' || (this.state.status === 'available' && this.state.error !== undefined);
    // Each failure arrives twice (event + rejected call): log it once
    if (this.state.error !== updateErrorText(error)) logger.warn('update', downloadFailed ? 'Update download failed' : 'Update check failed', error);
    this.patch({ status: downloadFailed ? 'available' : 'error', error: updateErrorText(error), progress: undefined, installRequested: false });
  }

  private patch(change: Partial<UpdateState>): void {
    this.state = { ...this.state, ...change };
    this.options.onState(this.state);
  }
}

function describe(info: UpdateInfo): Pick<UpdateState, 'version' | 'releaseNotes' | 'releaseDate'> {
  return {
    version: info.version,
    releaseNotes: releaseNotesText(info.releaseNotes),
    releaseDate: info.releaseDate || undefined,
  };
}
