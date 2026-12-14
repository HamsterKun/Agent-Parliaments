import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionStorage, StorageItem, StorageReport } from '../../shared/storage';
import type { ParliamentStore } from './store';
import { t } from '../../shared/i18n';

/** Total size of a file or folder tree; 0 when it does not exist. Links are not followed. */
export async function pathSize(target: string): Promise<number> {
  let stat;
  try {
    stat = await fs.lstat(target);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.isFile() ? stat.size : 0;
  let entries: string[];
  try {
    entries = await fs.readdir(target);
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) total += await pathSize(path.join(target, entry));
  return total;
}

async function countFiles(dir: string, extension: string): Promise<number> {
  try {
    return (await fs.readdir(dir)).filter(entry => entry.endsWith(extension)).length;
  } catch {
    return 0;
  }
}

export interface StorageLocations {
  /** parliaments-data: discussions, logs, workspaces, attachments, workflows */
  store: ParliamentStore;
  attachments: string;
  engines: string;
  legacyEngines?: string[];
  /** System log (logs/main.log and its rotations): engine errors, crashes, installs, updates */
  logs: string;
  updateCache: string;
  /** Chromium caches under userData (HTTP cache, compiled code, GPU shaders) */
  webCaches: string[];
}

/** Measures everything the app keeps on disk, overall and per discussion. */
export async function buildStorageReport(locations: StorageLocations): Promise<StorageReport> {
  const { store, engines, legacyEngines = [] } = locations;
  const engineSizes = await Promise.all([engines, ...legacyEngines].map(pathSize));
  const paths = store.paths;
  const webCache = (await Promise.all(locations.webCaches.map(pathSize))).reduce((sum, bytes) => sum + bytes, 0);
  const items: StorageItem[] = [
    { id: 'sessions', bytes: await pathSize(paths.sessions), count: await countFiles(paths.sessions, '.json'), path: paths.sessions },
    { id: 'activityLogs', bytes: await pathSize(paths.events), count: await countFiles(paths.events, '.jsonl'), path: paths.events },
    { id: 'systemLogs', bytes: await pathSize(locations.logs), count: await countFiles(locations.logs, '.log'), path: locations.logs },
    { id: 'workspaces', bytes: await pathSize(paths.workspaces), path: paths.workspaces },
    { id: 'attachments', bytes: await pathSize(locations.attachments), path: locations.attachments },
    { id: 'engines', bytes: engineSizes.reduce((a, b) => a + b, 0), path: engines },
    { id: 'updateCache', bytes: await pathSize(locations.updateCache), path: locations.updateCache },
    { id: 'webCache', bytes: webCache, path: locations.webCaches[0] ?? '' },
  ];

  const sessions: SessionStorage[] = [];
  for (const session of store.listSessions()) {
    const files = store.sessionFiles(session.id);
    const workspaceBytes = session.workspaceManaged ? await pathSize(files.workspace) : 0;
    sessions.push({
      id: session.id,
      title: session.title,
      bytes: (await pathSize(files.session)) + (await pathSize(files.log)) + workspaceBytes,
      workspaceBytes,
      updatedAt: session.updatedAt,
    });
  }
  sessions.sort((a, b) => b.bytes - a.bytes);

  return {
    dataDir: paths.base,
    items,
    sessions,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
  };
}

export interface StorageServiceOptions extends StorageLocations {
  /** Empties Chromium's HTTP and compiled-code caches (they live in use, so they are cleared through the session) */
  clearWebCache: () => Promise<void>;
  /** False while an update is downloading or waiting to install: its files must stay */
  canClearUpdateCache: () => boolean;
  openPath: (target: string) => Promise<string>;
}

/** Backs the Storage dialog: measuring, emptying the caches that are safe to empty, and opening folders. */
export class StorageService {
  constructor(private readonly options: StorageServiceOptions) {}

  report(): Promise<StorageReport> {
    return buildStorageReport(this.options);
  }

  async clear(id: unknown): Promise<StorageReport> {
    if (id === 'activityLogs') this.options.store.clearActivityLogs();
    else if (id === 'systemLogs') {
      for (const entry of await fs.readdir(this.options.logs).catch(() => [] as string[])) {
        if (entry.endsWith('.log')) await fs.rm(path.join(this.options.logs, entry), { force: true });
      }
    }
    else if (id === 'updateCache') {
      if (!this.options.canClearUpdateCache()) throw new Error(t('error.storage.updateBusy'));
      await fs.rm(this.options.updateCache, { recursive: true, force: true });
    } else if (id === 'webCache') await this.options.clearWebCache();
    else throw new Error(`Cannot clear ${String(id)}`);
    return this.report();
  }

  /** Opens the data folder, or the folder of one storage kind or one discussion's workspace, in the file manager. */
  async open(target: unknown): Promise<void> {
    const report = await this.report();
    let dir: string | undefined;
    if (target === 'data') dir = report.dataDir;
    else if (typeof target === 'string' && target.startsWith('workspace:')) {
      const id = target.slice('workspace:'.length);
      dir = this.options.store.sessionFiles(id).workspace;
    } else dir = report.items.find(item => item.id === target)?.path;
    if (!dir) throw new Error(`Unknown storage location ${String(target)}`);
    await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
    const error = await this.options.openPath(dir);
    if (error) throw new Error(error);
  }
}
