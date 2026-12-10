import { createStore } from 'zustand/vanilla';
import type { HarnessInstallProgress, InstallableHarnessId } from '@shared/harness-install';
import type { HarnessStatus } from '@shared/types';

export type InstallJobState = 'queued' | 'running' | 'cancelling' | 'done' | 'failed';

export interface InstallJob {
  id: InstallableHarnessId;
  directory: string;
  state: InstallJobState;
  progress?: HarnessInstallProgress;
  error?: string;
}

export interface InstallQueueState {
  jobs: Partial<Record<InstallableHarnessId, InstallJob>>;
  /** Installs run one at a time (the main process allows one); later requests wait their turn */
  queue: InstallableHarnessId[];
  start: (id: InstallableHarnessId, directory: string) => void;
  cancel: (id: InstallableHarnessId) => void;
  dismiss: (id: InstallableHarnessId) => void;
}

/** The slice of the preload API the queue drives (injectable for tests) */
export interface InstallApi {
  installHarness(id: InstallableHarnessId, directory: string): Promise<HarnessStatus[]>;
  cancelHarnessInstall(id: InstallableHarnessId): Promise<void>;
  onHarnessInstallProgress(listener: (progress: HarnessInstallProgress) => void): () => void;
}

/** ipcRenderer.invoke wraps errors as "Error invoking remote method '<channel>': Error: <message>" */
export function remoteErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '');
}

/** Download progress as 0–100, when the size is known */
export function installPercent(progress?: HarnessInstallProgress): number | undefined {
  if (!progress?.totalBytes || progress.downloadedBytes === undefined) return undefined;
  return Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100));
}

export const isInstallBusy = (job?: InstallJob) => job?.state === 'queued' || job?.state === 'running' || job?.state === 'cancelling';

/**
 * CLI installs run in the background: the dialog only picks a folder, then the engine card shows the
 * progress and the user keeps working. State lives in a store rather than a component, so closing
 * the engines panel does not lose it.
 */
export function createInstallQueue(api: () => InstallApi, onInstalled: (statuses: HarnessStatus[]) => void) {
  let listening = false;
  return createStore<InstallQueueState>((set, get) => {
    const patch = (id: InstallableHarnessId, change: Partial<InstallJob>) => set(state => {
      const job = state.jobs[id];
      return job ? { jobs: { ...state.jobs, [id]: { ...job, ...change } } } : state;
    });

    const listen = () => {
      if (listening) return;
      listening = true;
      api().onHarnessInstallProgress(progress => {
        const job = get().jobs[progress.id];
        if (job?.state === 'running' || job?.state === 'cancelling') patch(progress.id, { progress });
      });
    };

    const runNext = () => {
      const { jobs, queue } = get();
      if (Object.values(jobs).some(job => job?.state === 'running' || job?.state === 'cancelling')) return;
      const id = queue[0];
      if (!id) return;
      const job = jobs[id];
      set(state => ({ queue: state.queue.slice(1) }));
      if (!job || job.state !== 'queued') {
        runNext();
        return;
      }
      patch(id, { state: 'running', progress: undefined, error: undefined });
      api().installHarness(id, job.directory).then(
        statuses => {
          onInstalled(statuses);
          patch(id, { state: 'done', progress: undefined });
        },
        error => {
          if (get().jobs[id]?.state === 'cancelling') get().dismiss(id);
          else patch(id, { state: 'failed', progress: undefined, error: remoteErrorText(error) });
        },
      ).finally(runNext);
    };

    return {
      jobs: {},
      queue: [],
      start: (id, directory) => {
        listen();
        if (isInstallBusy(get().jobs[id])) return;
        set(state => ({
          jobs: { ...state.jobs, [id]: { id, directory, state: 'queued' } },
          queue: [...state.queue.filter(item => item !== id), id],
        }));
        runNext();
      },
      cancel: id => {
        const job = get().jobs[id];
        if (job?.state === 'queued') {
          set(state => ({ queue: state.queue.filter(item => item !== id) }));
          get().dismiss(id);
          return;
        }
        if (job?.state !== 'running') return;
        patch(id, { state: 'cancelling' });
        api().cancelHarnessInstall(id).catch(error => {
          patch(id, { state: 'running', error: remoteErrorText(error) });
        });
      },
      dismiss: id => set(state => {
        const jobs = { ...state.jobs };
        delete jobs[id];
        return { jobs };
      }),
    };
  });
}
