import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessDistributions, distributionSupported, runInstallProcess } from '../src/main/harnesses/harness-distributions';
import { HarnessInstaller } from '../src/main/harnesses/harness-installer';

vi.mock('../src/main/harnesses/harness-distributions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/harnesses/harness-distributions')>();
  return { ...actual, distributionSupported: vi.fn(), runInstallProcess: vi.fn() };
});

describe('managed harness installation', () => {
  let root: string;
  let settings: string;
  let destination: string;
  let installer: HarnessInstaller;

  beforeEach(async () => {
    vi.clearAllMocks();
    root = await mkdtemp(path.join(tmpdir(), 'parliaments managed engines-'));
    settings = path.join(root, 'app-data');
    destination = path.join(root, 'custom CLI directory');
    vi.mocked(distributionSupported).mockReturnValue(true);
    vi.mocked(runInstallProcess).mockResolvedValue('1.0.0');
    installer = new HarnessInstaller(settings);
  });

  afterEach(async () => {
    await installer.dispose();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('prepares a private Node once and persists two engines in the chosen directory', async () => {
    const installNode = vi.spyOn(HarnessDistributions.prototype, 'installNode').mockImplementation(async (dir) => {
      const runtime = path.join(dir, 'node-dist');
      await mkdir(runtime);
      await writeFile(path.join(runtime, 'node.exe'), 'fixture', { mode: 0o755 });
      return runtime;
    });
    vi.spyOn(HarnessDistributions.prototype, 'install').mockImplementation(async (id, directory) => {
      const entry = path.join(directory, `${id}.js`);
      await writeFile(entry, 'fixture', { mode: 0o755 });
      return entry;
    });

    await installer.install('workbuddy', destination, vi.fn());
    await installer.install('deepseek', destination, vi.fn());
    const reloaded = new HarnessInstaller(settings);
    const workbuddy = reloaded.get('workbuddy');
    const deepseek = reloaded.get('deepseek');
    expect(installNode).toHaveBeenCalledOnce();
    expect(workbuddy?.nodePath).toBe(deepseek?.nodePath);
    expect(workbuddy?.nodePath).toContain(destination);
    expect(deepseek?.binaryPath).toContain(destination);
    expect(reloaded.options().directory).toBe(destination);
    const [command, args] = vi.mocked(runInstallProcess).mock.lastCall ?? [];
    expect(command?.file).toBe(workbuddy?.nodePath);
    expect(command?.args).toEqual([expect.stringContaining('deepseek.js')]);
    expect(args).toEqual(['--version']);
    const childPath = Object.entries(command?.env ?? {}).find(([key]) => key.toLowerCase() === 'path')?.[1];
    expect(childPath?.split(path.delimiter)[0]).toBe(path.dirname(workbuddy!.nodePath!));
    expect((await readdir(destination)).sort()).toEqual([
      expect.stringMatching(/^deepseek-/),
      expect.stringMatching(/^node-24-/),
      expect.stringMatching(/^workbuddy-/),
    ]);
  });

  it('cleans up a cancelled download and allows a retry', async () => {
    let start!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    const download = vi.spyOn(HarnessDistributions.prototype, 'install').mockImplementationOnce(
      async (_id, _directory, _node, _update, signal) => new Promise<string>((_resolve, reject) => {
        start();
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    );
    const attempt = installer.install('claude', destination, vi.fn());
    const cancelled = expect(attempt).rejects.toThrow('安装已取消');
    await started;
    expect(() => installer.install('codex', destination, vi.fn())).toThrow('已有一个引擎正在安装');
    installer.cancel('claude');
    await cancelled;
    expect(await readdir(destination)).toEqual([]);
    expect(installer.get('claude')).toBeUndefined();

    download.mockImplementationOnce(async (_id, directory) => {
      const binary = path.join(directory, 'claude.exe');
      await writeFile(binary, 'fixture', { mode: 0o755 });
      return binary;
    });
    await installer.install('claude', destination, vi.fn());
    expect(installer.get('claude')?.binaryPath).toContain(destination);
  });

  it('stops a checksum mismatch before running a downloaded executable', async () => {
    const digest = createHash('sha512').update('official binary').digest('hex');
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({
        url: 'https://storage.googleapis.com/antigravity-public/agy.exe',
        sha512: digest,
      }))
      .mockResolvedValueOnce(new Response('corrupt binary'));
    const manager = new HarnessInstaller(settings, fetch);
    await expect(manager.install('antigravity', destination, vi.fn())).rejects.toThrow('下载文件校验失败');
    expect(runInstallProcess).not.toHaveBeenCalled();
    expect(await readdir(destination)).toEqual([]);
  });

  it("installs ZCode from this app's zcode-cli pre-release, checked against the asset's SHA-256", async () => {
    const zip = 'zcode build archive';
    const digest = createHash('sha256').update(zip).digest('hex');
    const asset = (name: string) => ({ name, digest: `sha256:${digest}` });
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json([
        { tag_name: 'v1.5.0', draft: false, assets: [asset('Agent-Parliaments-Setup-1.5.0.exe')] },
        { tag_name: 'zcode-cli-v4.1.0', draft: true, assets: [asset('zcode-cli-windows-x64.zip')] },
        { tag_name: 'zcode-cli-v4.0.0', draft: false, prerelease: true, assets: [asset('zcode-cli-windows-x64.zip')] },
      ]))
      .mockResolvedValueOnce(new Response(zip));
    // Stands in for tar.exe unpacking the archive
    vi.spyOn(HarnessDistributions.prototype as unknown as { extract: (archive: string, dir: string) => Promise<void> }, 'extract')
      .mockImplementation(async (archive, dir) => {
        await rm(archive);
        await writeFile(path.join(dir, 'zcode.exe'), 'fixture', { mode: 0o755 });
      });
    const manager = new HarnessInstaller(settings, fetch);
    await manager.install('zcode', destination, vi.fn());
    expect(fetch.mock.calls[1][0]).toBe(
      'https://github.com/HamsterKun/Agent-Parliaments/releases/download/zcode-cli-v4.0.0/zcode-cli-windows-x64.zip',
    );
    expect(manager.get('zcode')?.binaryPath).toMatch(/zcode\.exe$/);
    expect(manager.get('zcode')?.nodePath).toBeUndefined();
    await manager.dispose();
  });

  it('says so when no ZCode build has been published', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json([{ tag_name: 'v1.5.0', draft: false, assets: [] }]));
    const manager = new HarnessInstaller(settings, fetch);
    await expect(manager.install('zcode', destination, vi.fn())).rejects.toThrow('还没有可用的 ZCode CLI 构建');
    await manager.dispose();
  });

  it('only passes the sign-in sites a CLI offers', async () => {
    await expect(installer.openLogin('zcode', undefined, 'evil; calc')).rejects.toThrow();
    await expect(installer.openLogin('codex', undefined, 'zai')).rejects.toThrow();
  });
});
