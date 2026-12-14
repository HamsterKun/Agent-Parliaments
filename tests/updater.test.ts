import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UpdateService, type Updater } from '../src/main/updater';
import { releaseNotesText, updateErrorText, type UpdateState } from '../src/shared/update';

/** Stands in for electron-updater's autoUpdater: tests drive its events by hand. */
class FakeUpdater extends EventEmitter implements Updater {
  autoDownload = true;
  autoInstallOnAppQuit = false;
  checkForUpdates = vi.fn(async () => undefined as unknown);
  downloadUpdate = vi.fn(async () => undefined as unknown);
  quitAndInstall = vi.fn();
}

const release = { version: '1.2.0', files: [], path: 'x.exe', sha512: '', releaseDate: '2026-12-10T08:00:00.000Z', releaseNotes: '<h2>New</h2><ul><li>Auto update</li><li>Fixes &amp; polish</li></ul>' };
const nextTick = () => new Promise(resolve => setImmediate(resolve));

function setup(packaged = true, hasPendingTasks?: () => boolean) {
  const updater = new FakeUpdater();
  const states: UpdateState[] = [];
  const service = new UpdateService(updater, { packaged, hasPendingTasks, currentVersion: '1.1.0', onState: state => states.push(state) });
  return { updater, service, states };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('UpdateService', () => {
  it('does nothing in dev builds', async () => {
    const { updater, service } = setup(false);
    expect(service.getState()).toEqual({ status: 'unsupported', currentVersion: '1.1.0' });
    service.start();
    await service.check();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    await expect(service.install()).rejects.toThrow();
    expect(updater.autoDownload).toBe(true);
  });

  it('only checks automatically and never downloads without being asked', async () => {
    vi.useFakeTimers();
    const { updater, service } = setup();
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    service.start();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    updater.emit('update-available', release);
    expect(service.getState()).toMatchObject({ status: 'available', version: '1.2.0', releaseNotes: 'New\n\n• Auto update\n• Fixes & polish' });
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    service.dispose();
  });

  it('downloads on request, reports progress and restarts into the installer when done', async () => {
    const { updater, service } = setup();
    updater.emit('update-available', release);
    await service.install();
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(service.getState()).toMatchObject({ status: 'downloading', installRequested: true });
    updater.emit('download-progress', { percent: 42.5, transferred: 425, total: 1000, bytesPerSecond: 10, delta: 1 });
    expect(service.getState().progress).toEqual({ percent: 42.5, transferred: 425, total: 1000, bytesPerSecond: 10 });
    // A periodic check must not interrupt the download
    await service.check();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    updater.emit('update-downloaded', { ...release, downloadedFile: 'x.exe' });
    expect(service.getState()).toMatchObject({ status: 'downloaded', progress: undefined });
    await nextTick();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('checks live work before both automatic and manual restarts and keeps the download', async () => {
    let busy = false;
    const { updater, service } = setup(true, () => busy);
    updater.emit('update-available', release);
    await service.install();
    updater.emit('update-downloaded', release);
    busy = true;
    await nextTick();
    expect(service.getState()).toMatchObject({ status: 'downloaded', installRequested: false });
    await service.install();
    await nextTick();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    busy = false;
    await service.install();
    await service.install();
    await nextTick();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed download available to retry, even though the failure is reported twice', async () => {
    const { updater, service } = setup();
    updater.emit('update-available', release);
    updater.downloadUpdate.mockImplementationOnce(async () => {
      const error = new Error('net::ERR_CONNECTION_RESET\n<html>long body</html>');
      updater.emit('error', error);
      throw error;
    });
    await service.install();
    expect(service.getState()).toMatchObject({ status: 'available', error: 'net::ERR_CONNECTION_RESET', installRequested: false });
    await service.install();
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(2);
  });

  it('reports a failed check as an error and lets the user check again', async () => {
    const { updater, service } = setup();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('Cannot find latest.yml in the latest release artifacts'));
    await service.check();
    expect(service.getState()).toMatchObject({ status: 'error', error: 'Cannot find latest.yml in the latest release artifacts' });
    updater.checkForUpdates.mockImplementationOnce(async () => { updater.emit('update-not-available', release); });
    await service.check();
    expect(service.getState()).toMatchObject({ status: 'up-to-date', error: undefined });
    expect(service.getState().checkedAt).toBeTypeOf('number');
  });

  it('restarts straight away when the update is already downloaded', async () => {
    const { updater, service } = setup();
    updater.emit('update-downloaded', { ...release, downloadedFile: 'x.exe' });
    await service.install();
    await nextTick();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });
});

describe('release notes and errors', () => {
  it('turns GitHub release HTML into plain text without keeping any markup', () => {
    expect(releaseNotesText('<p>Hello <b>world</b><br>next</p><script>alert(1)</script><p>&lt;tag&gt; &#x4E2D;&#25991;</p>'))
      .toBe('Hello world\nnext\n\n<tag> 中文');
    expect(releaseNotesText([{ version: '1.2.0', note: '<p>B</p>' }, { version: '1.1.5', note: null }])).toBe('v1.2.0\nB');
    expect(releaseNotesText('   ')).toBeUndefined();
    expect(releaseNotesText(null)).toBeUndefined();
  });

  it('keeps only the first line of long updater errors', () => {
    expect(updateErrorText(new Error('\nHttpError: 404\nheaders: {...}'))).toBe('HttpError: 404');
    expect(updateErrorText('x'.repeat(400))).toHaveLength(300);
  });
});
