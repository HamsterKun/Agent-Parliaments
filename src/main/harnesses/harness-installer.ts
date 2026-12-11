import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOGIN_SITES, type HarnessInstallOptions, type HarnessInstallProgress, type InstallableHarnessId } from '../../shared/harness-install';
import { asRecord, existingExecutable, findOnPath, firstString, killHarnessTree, spawnHarness } from './codex-adapter';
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

export class HarnessInstaller {
  private readonly file: string;
  private directory: string;
  private installations: Partial<Record<InstallableHarnessId, ManagedHarness>> = {};
  private sharedNodePath?: string;
  private active?: { id: InstallableHarnessId; controller: AbortController; promise: Promise<void> };
  private readonly loginWindows = new Map<InstallableHarnessId, ChildProcess>();
  private readonly distributions: HarnessDistributions;

  constructor(private readonly settingsDir: string, fetchImpl?: DistributionFetch) {
    this.file = path.join(settingsDir, 'harness-installations.json');
    this.directory = path.join(settingsDir, 'engines');
    this.distributions = new HarnessDistributions(fetchImpl);
    try {
      const data = asRecord(JSON.parse(readFileSync(this.file, 'utf8')));
      const directory = firstString(data.directory);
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
    id: InstallableHarnessId, directory: string, notify: (progress: HarnessInstallProgress) => void,
  ): Promise<void> {
    validateId(id);
    if (!distributionSupported()) throw new Error(t('install.unsupportedPlatform'));
    if (typeof directory !== 'string' || !path.isAbsolute(directory.trim())) throw new Error(t('install.absolutePathRequired'));
    if (this.active) throw new Error(t('install.alreadyRunning'));
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20 * 60_000)]);
    const promise = this.installTo(id, path.resolve(directory.trim()), progress => notify({ id, ...progress }), signal)
      .finally(() => { this.active = undefined; });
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
      await writeFile(stage, JSON.stringify({ directory, sharedNodePath, installations }, null, 2), { flag: 'wx' });
      await rename(stage, this.file);
    } finally {
      await rm(stage, { force: true }).catch(() => {});
    }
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
    const sites = LOGIN_SITES[id];
    if (site !== undefined && !sites?.includes(site)) throw new Error(t('install.notInstallable'));
    if (!distributionSupported()) throw new Error(t('install.loginUnsupported'));
    const installation = this.get(id) ?? this.detectedCli(detectedPath);
    if (!installation) throw new Error(t('install.cliNotInstalled'));
    if (this.loginWindows.has(id)) throw new Error(t('install.loginAlreadyOpen'));

    const desktop = id === 'deepseek' && /dsh\.cmd$/i.test(installation.binaryPath)
      ? existingExecutable(path.resolve(path.dirname(installation.binaryPath), '../../../../DeepSeek Harness.exe'))
      : undefined;
    const command = desktop ? { file: desktop, args: [] } : harnessCommandFor(installation);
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
    const nodePath = findOnPath('node') ??
      (process.env.ProgramFiles ? existingExecutable(path.join(process.env.ProgramFiles, 'nodejs', 'node.exe')) : undefined);
    if (!nodePath) throw new Error(t('install.nodeRequired'));
    return { binaryPath, nodePath };
  }

  async dispose(): Promise<void> {
    this.active?.controller.abort(new Error(t('install.appQuitting')));
    await Promise.allSettled([this.active?.promise, ...[...this.loginWindows.values()].map(killHarnessTree)]);
  }
}
