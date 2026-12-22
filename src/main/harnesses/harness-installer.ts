import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOGIN_SITES, type HarnessInstallOptions, type HarnessInstallProgress, type InstallableHarnessId } from '../../shared/harness-install';
import { asRecord, existingExecutable, findOnPath, firstString, killHarnessTree, spawnHarness } from './codex-adapter';
import { acpCommand, findAcpCommand, isAcpHarness } from './acp-adapter';
import { checkRoot, copyEngines, installRoot, managedRoots, removeEngineFolders, type Catalog } from './engine-files';
import { relocate, updateEnginePath, within, type Moves } from './engine-path';
import { t } from '../../shared/i18n';
import {
  AUTH_ARGS, distributionSupported, harnessCommandFor, HarnessDistributions, INSTALLABLE_HARNESSES, LOGIN_HARNESSES,
  isNpmHarness, loginShell, npmCliPath, runInstallProcess, type DistributionFetch, type InstallUpdate, type ManagedHarness,
} from './harness-distributions';

function usableNode(nodePath?: string): string | undefined {
  return nodePath && existingExecutable(nodePath) && existingExecutable(npmCliPath(nodePath)) ? nodePath : undefined;
}

function validateId(id: InstallableHarnessId): void {
  if (!INSTALLABLE_HARNESSES.includes(id)) throw new Error(t('install.notInstallable'));
}

function validateLoginId(id: InstallableHarnessId): void {
  if (!LOGIN_HARNESSES.includes(id)) throw new Error(t('install.notInstallable'));
}

function escapePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** An install with no progress for this long (no bytes, no new step) is stopped */
export const INSTALL_IDLE_MINUTES = 10;

export class HarnessInstaller {
  /** How long an install may go without progress before it is stopped */
  idleTimeoutMs = INSTALL_IDLE_MINUTES * 60_000;

  private readonly file: string;
  private directory: string;
  private installations: Catalog = {};
  get busy(): boolean {
    return Boolean(this.active || this.maintenance || this.loginWindows.size);
  }

  private maintenance?: Promise<void>;
  private sharedNodePath?: string;
  private active?: { id: InstallableHarnessId; controller: AbortController; promise: Promise<void> };
  private readonly loginWindows = new Map<InstallableHarnessId, ChildProcess>();
  private readonly distributions: HarnessDistributions;

  constructor(private readonly settingsDir: string, fetchImpl?: DistributionFetch, private readonly updatePath = updateEnginePath) {
    this.file = path.join(settingsDir, 'harness-installations.json');
    this.directory = path.join(settingsDir, 'engines');
    this.distributions = new HarnessDistributions(fetchImpl);
    try {
      const data = asRecord(JSON.parse(readFileSync(this.file, 'utf8')));
      // Legacy "directory" was just the last folder selected, possibly a drive root.
      const directory = firstString(data.enginesDirectory);
      if (directory && path.isAbsolute(directory)) this.directory = directory;
      const saved = asRecord(data.installations);
      for (const id of INSTALLABLE_HARNESSES) {
        const entry = asRecord(saved[id]);
        const binaryPath = firstString(entry.binaryPath);
        const nodePath = firstString(entry.nodePath);
        if (binaryPath && path.isAbsolute(binaryPath) && (!nodePath || path.isAbsolute(nodePath))) {
          this.installations[id] = { binaryPath, nodePath };
        }
      }
      const sharedNodePath = firstString(data.sharedNodePath);
      this.sharedNodePath = sharedNodePath && path.isAbsolute(sharedNodePath) ? sharedNodePath : undefined;
    } catch {
      // A new installation starts with an empty catalog.
    }
  }

  options(): HarnessInstallOptions {
    return {
      directory: this.directory,
      supported: distributionSupported(),
      managed: INSTALLABLE_HARNESSES.filter(id => Boolean(this.managedRoot(id))),
    };
  }

  get(id: InstallableHarnessId): ManagedHarness | undefined {
    const entry = this.installations[id];
    if (!entry || !existingExecutable(entry.binaryPath)) return undefined;
    if (!isNpmHarness(id)) return !entry.nodePath || existingExecutable(entry.nodePath) ? entry : undefined;
    const nodePath = usableNode(this.sharedNodePath) ?? this.findLegacyNode() ?? existingExecutable(entry.nodePath);
    return nodePath ? { binaryPath: entry.binaryPath, nodePath } : undefined;
  }

  install(
    id: InstallableHarnessId, notify: (progress: HarnessInstallProgress) => void,
  ): Promise<void> {
    validateId(id);
    if (!distributionSupported()) throw new Error(t('install.unsupportedPlatform'));
    this.assertAvailable();
    if (this.active) throw new Error(t('install.alreadyRunning'));
    const controller = new AbortController();
    // No fixed time limit: a large engine (Antigravity is ~300 MB) on a slow link can take an hour and still
    // finish. An install stops only when it has made no progress for a while.
    let idle: ReturnType<typeof setTimeout> | undefined;
    const progressed = () => {
      clearTimeout(idle);
      idle = setTimeout(() => controller.abort(new Error(t('install.noProgress', { minutes: INSTALL_IDLE_MINUTES }))),
        this.idleTimeoutMs);
    };
    progressed();
    const signal = controller.signal;
    const promise = this.installTo(id, this.directory, progress => { progressed(); notify({ id, ...progress }); }, signal)
      .finally(() => {
        clearTimeout(idle);
        this.active = undefined;
      });
    this.active = { id, controller, promise };
    return promise;
  }

  private async installTo(id: InstallableHarnessId, directory: string, update: InstallUpdate, signal: AbortSignal): Promise<void> {
    update({ phase: 'preparing', detail: t('install.preparing') });
    await mkdir(directory, { recursive: true });
    const engineDir = await mkdtemp(path.join(directory, `${id}-`));
    try {
      const nodePath = isNpmHarness(id) ? await this.ensureSharedNode(directory, update, signal) : undefined;
      const binaryPath = await this.distributions.install(id, engineDir, nodePath, update, signal);
      update({ phase: 'checking', detail: t('install.verifying') });
      await runInstallProcess(
        harnessCommandFor({ binaryPath, nodePath }), ['--version'],
        AbortSignal.any([signal, AbortSignal.timeout(60_000)]), engineDir,
      );
      signal.throwIfAborted();
      const installations = { ...this.installations, [id]: { binaryPath, nodePath } };
      await this.save(directory, installations, this.sharedNodePath);
      this.installations = installations;
      this.directory = directory;
    } catch (error) {
      await rm(engineDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      throw error;
    }
  }

  private findLegacyNode(): string | undefined {
    for (const id of INSTALLABLE_HARNESSES) {
      if (!isNpmHarness(id)) continue;
      const nodePath = usableNode(this.installations[id]?.nodePath);
      if (nodePath) return nodePath;
    }
    return undefined;
  }

  private async ensureSharedNode(directory: string, update: InstallUpdate, signal: AbortSignal): Promise<string> {
    const shared = usableNode(this.sharedNodePath);
    if (shared) return shared;

    const legacy = this.findLegacyNode();
    if (legacy) {
      await this.save(this.directory, this.installations, legacy);
      this.sharedNodePath = legacy;
      return legacy;
    }

    const runtimeDir = await mkdtemp(path.join(directory, 'agent-parliaments-node-24-'));
    try {
      const extracted = await this.distributions.installNode(runtimeDir, update, signal);
      const nodePath = usableNode(path.join(extracted, 'node.exe'));
      if (!nodePath) throw new Error(t('install.nodeNotReady'));
      signal.throwIfAborted();
      await this.save(this.directory, this.installations, nodePath);
      this.sharedNodePath = nodePath;
      return nodePath;
    } catch (error) {
      await rm(runtimeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      throw error;
    }
  }

  private async save(
    directory: string,
    installations: typeof this.installations,
    sharedNodePath: string | undefined,
  ): Promise<void> {
    await mkdir(this.settingsDir, { recursive: true });
    const stage = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(stage, JSON.stringify({ enginesDirectory: directory, sharedNodePath, installations }, null, 2), { flag: 'wx' });
      await rename(stage, this.file);
    } finally {
      await rm(stage, { force: true }).catch(() => {});
    }
  }

  private managedRoot(id: InstallableHarnessId): string | undefined {
    const entry = this.installations[id];
    return entry && existingExecutable(entry.binaryPath) ? installRoot(entry.binaryPath, id) : undefined;
  }

  legacyFolders(): string[] {
    return managedRoots(this.installations, this.sharedNodePath).filter(root => !within(this.directory, root));
  }

  assertAvailable(): void {
    if (this.maintenance) throw new Error(t('storage.engineBusy'));
  }

  private exclusive(action: () => Promise<void>): Promise<void> {
    this.assertAvailable();
    if (this.active || this.loginWindows.size) throw new Error(t('storage.engineBusy'));
    this.maintenance = action().finally(() => { this.maintenance = undefined; });
    return this.maintenance;
  }

  private async commit(directory: string, entries: Catalog, shared: string | undefined, moves: Moves): Promise<void> {
    const undo = await this.updatePath(moves, [this.directory, directory]);
    try {
      await this.save(directory, entries, shared);
    } catch (error) {
      await undo();
      throw error;
    }
    this.directory = directory;
    this.installations = entries;
    this.sharedNodePath = shared;
  }

  migrate(parent: string): Promise<void> {
    return this.exclusive(async () => {
      if (!path.isAbsolute(parent)) throw new Error(t('install.absolutePathRequired'));
      const target = path.resolve(parent, path.basename(parent).toLowerCase() === 'engines' ? '.' : 'engines');
      const roots = managedRoots(this.installations, this.sharedNodePath);
      const moves: Moves = new Map();
      try {
        await copyEngines(this.directory, target, roots, moves);
        const entries: Catalog = {};
        const moveNode = (node?: string) => node ? relocate(node, moves) ?? undefined : undefined;
        for (const id of INSTALLABLE_HARNESSES) {
          const entry = this.installations[id];
          if (entry) entries[id] = { binaryPath: relocate(entry.binaryPath, moves)!, nodePath: moveNode(entry.nodePath) };
        }
        await this.commit(target, entries, moveNode(this.sharedNodePath), moves);
      } catch (error) {
        await removeEngineFolders(moves.values());
        throw error;
      }
      await removeEngineFolders(moves.keys());
    });
  }

  uninstall(id: InstallableHarnessId): Promise<void> {
    validateId(id);
    return this.exclusive(async () => {
      const root = this.managedRoot(id);
      if (!root) throw new Error(t('install.notInstallable'));
      await checkRoot(root);
      const entries = { ...this.installations };
      delete entries[id];
      const paths = Object.values(entries).flatMap(entry => [entry.binaryPath, entry.nodePath]);
      if ([this.sharedNodePath, ...paths].some(file => file && within(root, file))) {
        throw new Error(t('storage.unsafeEnginePath'));
      }
      const staged = path.join(path.dirname(root), '.uninstall-' + randomUUID());
      await rename(root, staged);
      try {
        const shared = usableNode(this.sharedNodePath) ?? this.findLegacyNode() ?? this.sharedNodePath;
        await this.commit(this.directory, entries, shared, new Map([[root, null]]));
      } catch (error) {
        await rename(staged, root);
        throw error;
      }
      await removeEngineFolders([staged]);
    });
  }

  cancel(id: InstallableHarnessId): void {
    if (this.active?.id === id) this.active.controller.abort(new Error(t('install.cancelled')));
  }

  /**
   * Opens the CLI's login in its own console window and resolves once that window is up. `onClosed` runs when the
   * window closes (the user signed in, gave up or closed it), so the engine can be checked again right away.
   */
  async openLogin(id: InstallableHarnessId, detectedPath?: string, site?: string, onClosed?: () => void): Promise<void> {
    validateLoginId(id);
    this.assertAvailable();
    const sites = LOGIN_SITES[id];
    if (site !== undefined && !sites?.includes(site)) throw new Error(t('install.notInstallable'));
    if (!distributionSupported()) throw new Error(t('install.loginUnsupported'));
    const installation = this.get(id);
    const acpCli = !installation && isAcpHarness(id) ? findAcpCommand(id) : undefined;
    const detected = installation ?? (acpCli ? undefined : this.detectedCli(detectedPath));
    if (this.loginWindows.has(id)) throw new Error(t('install.loginAlreadyOpen'));

    const desktop = detected && id === 'deepseek' && /dsh\.cmd$/i.test(detected.binaryPath)
      ? existingExecutable(path.resolve(path.dirname(detected.binaryPath), '../../../../DeepSeek Harness.exe'))
      : undefined;
    let command;
    if (desktop) {
      command = { file: desktop, args: [] };
    } else if (acpCli) {
      command = acpCli.command;
    } else if (detected) {
      command = harnessCommandFor(detected);
      if (isAcpHarness(id)) command = acpCommand(id, command);
    } else {
      throw new Error(t('install.cliNotInstalled'));
    }
    const loginArgs = desktop ? [] : [...AUTH_ARGS[id], ...(site ? [site] : [])];
    const invoke = [command.file, ...command.args, ...loginArgs].map(escapePowerShell).join(' ');
    const consoleScript = `& ${invoke}\nif ($LASTEXITCODE -ne 0) { Read-Host "Press Enter to close" }`;
    const encoded = Buffer.from(consoleScript, 'utf16le').toString('base64');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$login = Start-Process -FilePath ${escapePowerShell(loginShell())} -ArgumentList '-NoLogo','-NoProfile','-EncodedCommand','${encoded}' -WindowStyle Normal -PassThru`,
      "Write-Output 'started'",
      '$login.WaitForExit()',
    ].join('\n');
    await mkdir(this.settingsDir, { recursive: true });
    if (this.loginWindows.has(id)) throw new Error(t('install.loginAlreadyOpen'));
    this.assertAvailable();
    const child = spawnHarness({ file: loginShell(), args: [], env: command.env }, [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], this.settingsDir);
    child.stdin.end();
    this.loginWindows.set(id, child);
    let opened = false;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(t('install.loginTimeout')));
        void killHarnessTree(child);
      }, 10_000);
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
        if (stdout.includes('started')) {
          clearTimeout(timer);
          opened = true;
          resolve();
        }
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
      child.once('error', reject);
      child.once('close', () => {
        clearTimeout(timer);
        this.loginWindows.delete(id);
        if (opened) onClosed?.();
        reject(new Error(stderr.trim() || t('install.loginFailed')));
      });
    });
  }

  private detectedCli(file?: string): ManagedHarness | undefined {
    const binaryPath = existingExecutable(file);
    if (!binaryPath || /codebuddy-lite-wb\.mjs$/i.test(binaryPath)) return undefined;
    const isNode = /\.[cm]?js$/i.test(binaryPath) || path.basename(binaryPath) === 'codebuddy';
    if (!isNode) return { binaryPath };
    const nodePath = findOnPath('node') ?? usableNode(this.sharedNodePath) ??
      (process.env.ProgramFiles ? existingExecutable(path.join(process.env.ProgramFiles, 'nodejs', 'node.exe')) : undefined);
    if (!nodePath) throw new Error(t('install.nodeRequired'));
    return { binaryPath, nodePath };
  }

  async dispose(): Promise<void> {
    this.active?.controller.abort(new Error(t('install.appQuitting')));
    await Promise.allSettled([this.maintenance, this.active?.promise, ...[...this.loginWindows.values()].map(killHarnessTree)]);
  }
}
