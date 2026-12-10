import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HarnessInstallProgress } from '../src/shared/harness-install';
import type { HarnessStatus } from '../src/shared/types';
import { createInstallQueue, installPercent, type InstallApi } from '../src/renderer/src/store/install-queue';

interface Pending { resolve: (value: unknown) => void; reject: (error: Error) => void }

function fakeApi() {
  const pending = new Map<string, Pending>();
  let progressListener: ((progress: HarnessInstallProgress) => void) | undefined;
  const api = {
    installHarness: vi.fn((id: string) => new Promise<HarnessStatus[]>((resolve, reject) => {
      pending.set(id, { resolve: value => resolve(value as HarnessStatus[]), reject });
    })),
    cancelHarnessInstall: vi.fn(async (id: string) => {
      pending.get(id)?.reject(new Error("Error invoking remote method 'parliaments:harness:install': Error: 安装已取消。"));
    }),
    onHarnessInstallProgress: vi.fn((listener: (progress: HarnessInstallProgress) => void) => {
      progressListener = listener;
      return () => undefined;
    }),
  };
  return { api, pending, progress: (event: HarnessInstallProgress) => progressListener?.(event) };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('background CLI install queue', () => {
  let fake: ReturnType<typeof fakeApi>;
  let installed: ReturnType<typeof vi.fn>;
  let useInstallStore: ReturnType<typeof createInstallQueue>;

  beforeEach(() => {
    fake = fakeApi();
    installed = vi.fn();
    useInstallStore = createInstallQueue(() => fake.api as unknown as InstallApi, installed);
  });

  it('runs installs one at a time, in the order they were asked for', async () => {
    useInstallStore.getState().start('claude', 'D:\\Engines');
    useInstallStore.getState().start('codex', 'D:\\Engines');
    expect(useInstallStore.getState().jobs.claude?.state).toBe('running');
    expect(useInstallStore.getState().jobs.codex?.state).toBe('queued');
    expect(fake.api.installHarness).toHaveBeenCalledTimes(1);

    fake.progress({ id: 'claude', phase: 'downloading', detail: 'Downloading', downloadedBytes: 25, totalBytes: 100 });
    expect(installPercent(useInstallStore.getState().jobs.claude?.progress)).toBe(25);

    fake.pending.get('claude')?.resolve([{ id: 'claude' }]);
    await flush();
    expect(useInstallStore.getState().jobs.claude?.state).toBe('done');
    expect(installed).toHaveBeenCalledWith([{ id: 'claude' }]);
    expect(useInstallStore.getState().jobs.codex?.state).toBe('running');
    expect(fake.api.installHarness).toHaveBeenLastCalledWith('codex', 'D:\\Engines');
  });

  it('drops a queued install on cancel without touching the running one', () => {
    useInstallStore.getState().start('claude', 'D:\\Engines');
    useInstallStore.getState().start('codex', 'D:\\Engines');
    useInstallStore.getState().cancel('codex');
    expect(useInstallStore.getState().jobs.codex).toBeUndefined();
    expect(useInstallStore.getState().queue).toEqual([]);
    expect(fake.api.cancelHarnessInstall).not.toHaveBeenCalled();
    expect(useInstallStore.getState().jobs.claude?.state).toBe('running');
  });

  it('clears a cancelled install and keeps a failed one with a readable error to retry', async () => {
    useInstallStore.getState().start('claude', 'D:\\Engines');
    useInstallStore.getState().cancel('claude');
    expect(useInstallStore.getState().jobs.claude?.state).toBe('cancelling');
    await flush();
    expect(useInstallStore.getState().jobs.claude).toBeUndefined();

    useInstallStore.getState().start('codex', 'D:\\Engines');
    fake.pending.get('codex')?.reject(new Error("Error invoking remote method 'parliaments:harness:install': Error: 下载文件校验失败，请重试。"));
    await flush();
    expect(useInstallStore.getState().jobs.codex).toMatchObject({ state: 'failed', error: '下载文件校验失败，请重试。' });

    useInstallStore.getState().start('codex', 'D:\\Engines');
    expect(useInstallStore.getState().jobs.codex?.state).toBe('running');
    expect(fake.api.installHarness).toHaveBeenCalledTimes(3);
  });

  it('ignores a second request for an engine that is already installing', () => {
    useInstallStore.getState().start('claude', 'D:\\Engines');
    useInstallStore.getState().start('claude', 'E:\\Other');
    expect(fake.api.installHarness).toHaveBeenCalledTimes(1);
    expect(useInstallStore.getState().jobs.claude?.directory).toBe('D:\\Engines');
  });
});
