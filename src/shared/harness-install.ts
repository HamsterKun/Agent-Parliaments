import type { HarnessId } from './types';

export type InstallableHarnessId = Exclude<HarnessId, 'custom-api'>;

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
