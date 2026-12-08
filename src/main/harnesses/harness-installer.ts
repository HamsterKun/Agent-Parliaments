import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { HarnessInstallOptions, HarnessInstallProgress, InstallableHarnessId } from '../../shared/harness-install';
import { asRecord, existingExecutable, findOnPath, firstString, killHarnessTree, spawnHarness } from './codex-adapter';
import {
  AUTH_ARGS, distributionSupported, harnessCommandFor, HarnessDistributions, INSTALLABLE_HARNESSES,
  loginShell, runInstallProcess, type DistributionFetch, type InstallUpdate, type ManagedHarness,
} from './harness-distributions';

function validateId(id: InstallableHarnessId): void {
  if (!INSTALLABLE_HARNESSES.includes(id)) throw new Error('此引擎没有可安装的 CLI。');
}

function escapePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export class HarnessInstaller {
  private readonly file: string;
  private directory: string;
  private installations: Partial<Record<InstallableHarnessId, ManagedHarness>> = {};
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
    if (entry && existingExecutable(entry.binaryPath) && (!entry.nodePath || existingExecutable(entry.nodePath))) return entry;
    return undefined;
  }

  install(
    id: InstallableHarnessId, directory: string, notify: (progress: HarnessInstallProgress) => void,
  ): Promise<void> {
    validateId(id);
    if (!distributionSupported()) throw new Error('内置安装器支持 Windows x64 和 ARM64。');
    if (typeof directory !== 'string' || !path.isAbsolute(directory.trim())) throw new Error('请选择绝对安装路径。');
    if (this.active) throw new Error('已有一个引擎正在安装。');
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20 * 60_000)]);
    const promise = this.installTo(id, path.resolve(directory.trim()), progress => notify({ id, ...progress }), signal)
      .finally(() => { this.active = undefined; });
    this.active = { id, controller, promise };
    return promise;
  }

  private async installTo(id: InstallableHarnessId, directory: string, update: InstallUpdate, signal: AbortSignal): Promise<void> {
    update({ phase: 'preparing', detail: '正在准备安装目录…' });
    await mkdir(directory, { recursive: true });
    const engineDir = await mkdtemp(path.join(directory, `${id}-`));
    let runtimeDir: string | undefined;
    try {
      let nodePath: string | undefined;
      if (id === 'workbuddy' || id === 'deepseek') {
        nodePath = Object.values(this.installations).map(entry => entry?.nodePath).find(file => Boolean(existingExecutable(file)));
        if (!nodePath) {
          runtimeDir = await mkdtemp(path.join(directory, 'node-24-'));
          const extracted = await this.distributions.installNode(runtimeDir, update, signal);
          nodePath = path.join(extracted, 'node.exe');
        }
      }
      const binaryPath = await this.distributions.install(id, engineDir, nodePath, update, signal);
      update({ phase: 'checking', detail: '正在验证 CLI 能否启动…' });
      await runInstallProcess(
        harnessCommandFor({ binaryPath, nodePath }), ['--version'],
        AbortSignal.any([signal, AbortSignal.timeout(60_000)]), engineDir,
      );
      signal.throwIfAborted();
      const installations = { ...this.installations, [id]: { binaryPath, nodePath } };
      await mkdir(this.settingsDir, { recursive: true });
      const settingsStage = `${this.file}.${randomUUID()}.tmp`;
      try {
        await writeFile(settingsStage, JSON.stringify({ directory, installations }, null, 2), { flag: 'wx' });
        await rename(settingsStage, this.file);
      } finally {
        await rm(settingsStage, { force: true }).catch(() => {});
      }
      this.installations = installations;
      this.directory = directory;
    } catch (error) {
      const cleanup = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;
      await Promise.allSettled([rm(engineDir, cleanup), runtimeDir && rm(runtimeDir, cleanup)]);
      throw error;
    }
  }

  cancel(id: InstallableHarnessId): void {
    if (this.active?.id === id) this.active.controller.abort(new Error('安装已取消。'));
  }

  async openLogin(id: InstallableHarnessId, detectedPath?: string): Promise<void> {
    validateId(id);
    if (!distributionSupported()) throw new Error('当前系统不支持打开此登录窗口。');
    const installation = this.get(id) ?? this.detectedCli(detectedPath);
    if (!installation) throw new Error('找不到已安装的 CLI，请先完成安装。');
    if (this.loginWindows.has(id)) throw new Error('登录窗口已打开，请在该窗口继续。');

    const desktop = id === 'deepseek' && /dsh\.cmd$/i.test(installation.binaryPath)
      ? existingExecutable(path.resolve(path.dirname(installation.binaryPath), '../../../../DeepSeek Harness.exe'))
      : undefined;
    const command = desktop ? { file: desktop, args: [] } : harnessCommandFor(installation);
    const invoke = [command.file, ...command.args, ...(desktop ? [] : AUTH_ARGS[id])].map(escapePowerShell).join(' ');
    const consoleScript = `& ${invoke}\nif ($LASTEXITCODE -ne 0) { Read-Host "Press Enter to close" }`;
    const encoded = Buffer.from(consoleScript, 'utf16le').toString('base64');
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$login = Start-Process -FilePath ${escapePowerShell(loginShell())} -ArgumentList '-NoLogo','-NoProfile','-EncodedCommand','${encoded}' -WindowStyle Normal -PassThru`,
      "Write-Output 'started'",
      '$login.WaitForExit()',
    ].join('\n');
    await mkdir(this.settingsDir, { recursive: true });
    if (this.loginWindows.has(id)) throw new Error('登录窗口已打开，请在该窗口继续。');
    const child = spawnHarness({ file: loginShell(), args: [], env: command.env }, [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], this.settingsDir);
    child.stdin.end();
    this.loginWindows.set(id, child);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('打开登录窗口超时。'));
        void killHarnessTree(child);
      }, 10_000);
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk;
        if (stdout.includes('started')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
      child.once('error', reject);
      child.once('close', () => {
        clearTimeout(timer);
        this.loginWindows.delete(id);
        reject(new Error(stderr.trim() || '无法打开登录窗口。'));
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
    if (!nodePath) throw new Error('此 CLI 需要 Node.js。可以通过引擎面板安装应用管理的 CLI。');
    return { binaryPath, nodePath };
  }

  async dispose(): Promise<void> {
    this.active?.controller.abort(new Error('应用正在退出。'));
    await Promise.allSettled([this.active?.promise, ...[...this.loginWindows.values()].map(killHarnessTree)]);
  }
}
