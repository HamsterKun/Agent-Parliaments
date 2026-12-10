import type { HarnessId } from './types';

export type InstallableHarnessId = Exclude<HarnessId, 'custom-api'>;

export type HarnessAuthStatus = 'ready' | 'login-required' | 'missing' | 'unverified';

/** A check's status, optionally with the reason it was not ready (the CLI's or adapter's own message) */
export type HarnessAuthResult = HarnessAuthStatus | { status: HarnessAuthStatus; detail?: string };

export interface HarnessAuthIssue {
  harnessId: InstallableHarnessId;
  harnessName: string;
  memberNames: string[];
  status: Exclude<HarnessAuthStatus, 'ready'>;
  /** Why, when the check knows: e.g. the model is not configured, or the provider's error */
  detail?: string;
}

export interface HarnessInstallOptions {
  directory: string;
  supported: boolean;
}

export interface HarnessInstallProgress {
  id: InstallableHarnessId;
  phase: 'preparing' | 'downloading' | 'installing' | 'checking';
  detail: string;
  downloadedBytes?: number;
  totalBytes?: number;
}
