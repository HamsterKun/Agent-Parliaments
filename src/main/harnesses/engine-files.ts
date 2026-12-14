import { cp, lstat, mkdir, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { t } from '../../shared/i18n';
import type { InstallableHarnessId } from '../../shared/harness-install';
import type { ManagedHarness } from './harness-distributions';
import { within, type Moves } from './engine-path';

export type Catalog = Partial<Record<InstallableHarnessId, ManagedHarness>>;

/** Legacy users could choose arbitrary parent folders. Only own the mkdtemp child of each install. */
export function installRoot(file: string, prefix: string): string | undefined {
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const name = path.basename(dir);
    if (name.startsWith(prefix + '-') && /^[a-zA-Z0-9]{6}$/.test(name.slice(prefix.length + 1))) return dir;
  }
}

export function managedRoots(entries: Catalog, shared?: string): string[] {
  const roots = new Set<string>();
  const addNode = (node?: string) => {
    if (!node) return;
    const root = installRoot(node, 'agent-parliaments-node-24') ?? installRoot(node, 'node-24');
    if (root) roots.add(root);
  };
  addNode(shared);
  for (const [id, entry] of Object.entries(entries)) {
    const root = installRoot(entry.binaryPath, id);
    if (root) roots.add(root);
    addNode(entry.nodePath);
  }
  return [...roots];
}

export async function checkRoot(dir: string): Promise<void> {
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(dir, await realpath(dir))) {
    throw new Error(t('storage.unsafeEnginePath'));
  }
}

/** Copy before committing the catalog so a full drive or a failed PATH edit leaves the old install usable. */
export async function copyEngines(directory: string, target: string, roots: string[], moves: Moves): Promise<void> {
  const same = !path.relative(directory, target);
  if ((!same && (within(directory, target) || within(target, directory))) ||
      roots.some(root => within(root, target)) || target.includes(path.delimiter)) {
    throw new Error(t('storage.unsafeEnginePath'));
  }
  await mkdir(target, { recursive: true });
  await checkRoot(target);
  if (!same && (await readdir(target)).length) throw new Error(t('storage.engineConflict'));
  for (const root of roots) {
    const dest = path.join(target, path.basename(root));
    if (!path.relative(root, dest)) continue;
    try {
      await checkRoot(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    await mkdir(dest);
    moves.set(root, dest);
    for (const name of await readdir(root)) {
      await cp(path.join(root, name), path.join(dest, name), {
        recursive: true, force: false, errorOnExist: true,
        filter: async file => {
          if ((await lstat(file)).isSymbolicLink()) throw new Error(t('storage.unsafeEnginePath'));
          return true;
        },
      });
    }
  }
}

export async function removeEngineFolders(folders: Iterable<string | null>): Promise<void> {
  for (const folder of folders) {
    if (!folder) continue;
    await checkRoot(folder);
    await rm(folder, { recursive: true, maxRetries: 4, retryDelay: 200 });
  }
}
