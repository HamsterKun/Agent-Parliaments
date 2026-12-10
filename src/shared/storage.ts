/** What the app keeps on disk, by kind. */
export type StorageItemId =
  | 'sessions'
  | 'activityLogs'
  | 'systemLogs'
  | 'workspaces'
  | 'attachments'
  | 'engines'
  | 'updateCache'
  | 'webCache';

/** Kinds that can be emptied from the Storage dialog without losing any discussion. */
export const CLEARABLE_STORAGE: readonly StorageItemId[] = ['activityLogs', 'systemLogs', 'updateCache', 'webCache'];

export interface StorageItem {
  id: StorageItemId;
  bytes: number;
  /** Files counted, when that is meaningful (discussions, logs) */
  count?: number;
  path: string;
}

export interface SessionStorage {
  id: string;
  title: string;
  /** Session record, activity log and the discussion's own workspace together */
  bytes: number;
  workspaceBytes: number;
  updatedAt: number;
}

export interface StorageReport {
  dataDir: string;
  items: StorageItem[];
  /** Largest discussions first */
  sessions: SessionStorage[];
  totalBytes: number;
}

/** 0 → "0 B", 1536 → "1.5 KB", 52_428_800 → "50 MB" */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)} ${units[unit]}`;
}
