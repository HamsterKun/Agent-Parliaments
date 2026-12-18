import type { HarnessId } from './types';

export type InstallableHarnessId = Exclude<HarnessId, 'custom-api'>;

/**
 * CLIs the app can download and install itself on Windows. ZCode publishes no Windows CLI, so its install is a
 * build of the official source that this app's releases carry (scripts/build-zcode-cli.mjs).
 */
export const ONE_CLICK_INSTALLABLE: readonly InstallableHarnessId[] = [
  'antigravity', 'codex', 'claude', 'deepseek', 'workbuddy', 'qoder', 'qodercn', 'zcode', 'kimi', 'qwen', 'grok',
];

/**
 * Sign-in sites a CLI lets you choose, passed after its login command, preferred first for Chinese.
 * ZCode: `zcode login bigmodel` (Zhipu BigModel, bigmodel.cn) or `zcode login zai` (Z.ai, international).
 */
export const LOGIN_SITES: Partial<Record<InstallableHarnessId, readonly string[]>> = {
  zcode: ['bigmodel', 'zai'],
};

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
  managed: InstallableHarnessId[];
}

export interface HarnessInstallProgress {
  id: InstallableHarnessId;
  phase: 'preparing' | 'downloading' | 'installing' | 'checking';
  detail: string;
  downloadedBytes?: number;
  totalBytes?: number;
}
