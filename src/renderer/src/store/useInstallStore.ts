import { useStore } from 'zustand';
import { createInstallQueue, type InstallQueueState } from './install-queue';
import { useParliamentStore } from './useParliamentStore';

export { installPercent, isInstallBusy, remoteErrorText, type InstallJob, type InstallJobState } from './install-queue';

/** The app's background CLI install queue: finished installs refresh the engine list */
export const installQueue = createInstallQueue(
  () => window.parliaments,
  statuses => useParliamentStore.getState().applyHarnessStatuses(statuses),
);

export function useInstallStore(): InstallQueueState;
export function useInstallStore<T>(selector: (state: InstallQueueState) => T): T;
export function useInstallStore<T>(selector?: (state: InstallQueueState) => T) {
  return useStore(installQueue, selector ?? ((state: InstallQueueState) => state as unknown as T));
}
