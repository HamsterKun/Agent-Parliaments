import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessDistributions, distributionSupported, npmCliPath, runInstallProcess } from '../src/main/harnesses/harness-distributions';
import { HarnessInstaller } from '../src/main/harnesses/harness-installer';
import { spawnHarness } from '../src/main/harnesses/codex-adapter';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

vi.mock('../src/main/harnesses/codex-adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/harnesses/codex-adapter')>();
  return { ...actual, spawnHarness: vi.fn(actual.spawnHarness) };
});

vi.mock('../src/main/harnesses/harness-distributions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/harnesses/harness-distributions')>();
  return { ...actual, distributionSupported: vi.fn(), runInstallProcess: vi.fn() };
});

async function writeNodeFixture(folder: string): Promise<string> {
  const nodePath = path.join(folder, 'node.exe');
  const npm = npmCliPath(nodePath);
  await mkdir(path.dirname(npm), { recursive: true });
  await writeFile(nodePath, 'fixture', { mode: 0o755 });
  await writeFile(npm, 'fixture', { mode: 0o755 });
  return nodePath;
}

function mockNodeDownload() {
  return vi.spyOn(HarnessDistributions.prototype, 'installNode').mockImplementation(async (dir) => {
    const runtime = path.join(dir, 'node-dist');
    await writeNodeFixture(runtime);
    return runtime;
  });
}

function mockEngineDownload() {
  return vi.spyOn(HarnessDistributions.prototype, 'install').mockImplementation(async (id, directory) => {
    const entry = path.join(directory, `${id}.js`);
    await writeFile(entry, 'fixture', { mode: 0o755 });
    return entry;
  });
}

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

  it('shares one app runtime across all npm engines, different directories and restarts', async () => {
    const installNode = mockNodeDownload();
    mockEngineDownload();
    const otherDestination = path.join(root, 'other CLI directory');

    await installer.install('workbuddy', destination, vi.fn());
    const secondInstaller = new HarnessInstaller(settings);
    await secondInstaller.install('qoder', otherDestination, vi.fn());
    await secondInstaller.install('qodercn', otherDestination, vi.fn());
    await secondInstaller.install('deepseek', otherDestination, vi.fn());
    const reloaded = new HarnessInstaller(settings);
    const workbuddy = reloaded.get('workbuddy');
    const deepseek = reloaded.get('deepseek');
    expect(installNode).toHaveBeenCalledOnce();
    for (const id of ['qoder', 'qodercn', 'deepseek'] as const) {
      expect(reloaded.get(id)?.nodePath).toBe(workbuddy?.nodePath);
    }
    expect(workbuddy?.nodePath).toContain(destination);
    expect(deepseek?.binaryPath).toContain(otherDestination);
    expect(reloaded.options().directory).toBe(otherDestination);
    const [command, args] = vi.mocked(runInstallProcess).mock.lastCall ?? [];
    expect(command?.file).toBe(workbuddy?.nodePath);
    expect(command?.args).toEqual([expect.stringContaining('deepseek.js')]);
    expect(args).toEqual(['--version']);
    const childPath = Object.entries(command?.env ?? {}).find(([key]) => key.toLowerCase() === 'path')?.[1];
    expect(childPath?.split(path.delimiter)[0]).toBe(path.dirname(workbuddy!.nodePath!));
    expect((await readdir(destination)).sort()).toEqual([
      expect.stringMatching(/^agent-parliaments-node-24-/),
      expect.stringMatching(/^workbuddy-/),
    ]);
    expect((await readdir(otherDestination)).sort()).toEqual([
      expect.stringMatching(/^deepseek-/),
      expect.stringMatching(/^qoder-/),
      expect.stringMatching(/^qodercn-/),
    ]);
  });

  it('keeps a completed Node download even when the first npm package fails', async () => {
    const installNode = mockNodeDownload();
    mockEngineDownload().mockRejectedValueOnce(new Error('fixture package failed'));
    await expect(installer.install('workbuddy', destination, vi.fn())).rejects.toThrow('fixture package failed');
    expect(installer.get('workbuddy')).toBeUndefined();

    const reloaded = new HarnessInstaller(settings);
    await reloaded.install('qoder', path.join(root, 'qoder directory'), vi.fn());
    expect(installNode).toHaveBeenCalledOnce();
    expect(reloaded.get('qoder')?.nodePath).toContain(destination);
  });

  it('promotes a complete legacy runtime and skips a copy whose npm is missing', async () => {
    const installNode = mockNodeDownload();
    mockEngineDownload();
    const qoderNode = await writeNodeFixture(path.join(root, 'legacy qoder runtime'));
    const workbuddyNode = await writeNodeFixture(path.join(root, 'legacy workbuddy runtime'));
    await rm(npmCliPath(workbuddyNode));
    const workbuddyBinary = path.join(root, 'legacy-workbuddy.js');
    await writeFile(workbuddyBinary, 'fixture', { mode: 0o755 });
    await mkdir(settings, { recursive: true });
    const metadata = path.join(settings, 'harness-installations.json');
    await writeFile(metadata, JSON.stringify({
      sharedNodePath: workbuddyNode,
      installations: {
        workbuddy: { binaryPath: workbuddyBinary, nodePath: workbuddyNode },
        qodercn: { binaryPath: path.join(root, 'missing-qodercn.js'), nodePath: qoderNode },
      },
    }));

    const migrated = new HarnessInstaller(settings);
    expect(migrated.get('workbuddy')).toEqual({ binaryPath: workbuddyBinary, nodePath: qoderNode });
    await migrated.install('qoder', destination, vi.fn());
    expect(installNode).not.toHaveBeenCalled();
    expect(migrated.get('qoder')?.nodePath).toBe(qoderNode);
    expect(JSON.parse(await readFile(metadata, 'utf8')).sharedNodePath).toBe(qoderNode);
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

  it("downloads Node from whichever source answers first, checked against nodejs.org's checksum", async () => {
    const name = `node-v24.24.0-win-${process.arch}.zip`;
    const digest = createHash('sha256').update('node archive').digest('hex');
    const later = <T,>(value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), 30));
    const fetch = vi.fn(async (url: string) => {
      if (url === 'https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt') return later(new Response(`${digest}  ${name}\n`));
      if (url.startsWith('https://npmmirror.com/mirrors/node/latest-v24.x/')) return new Response('stale alias');
      if (url === `https://npmmirror.com/mirrors/node/v24.24.0/${name}`) return new Response('node archive');
      return new Response('unexpected', { status: 404 });
    });
    const extract = vi.spyOn(HarnessDistributions.prototype as never, 'extract').mockResolvedValue(undefined as never);
    await mkdir(destination, { recursive: true });
    const runtime = await new HarnessDistributions(fetch).installNode(destination, vi.fn(), new AbortController().signal);
    expect(runtime).toBe(path.join(destination, name.slice(0, -4)));
    expect(fetch.mock.calls.map(([url]) => url)).toContain(`https://npmmirror.com/mirrors/node/v24.24.0/${name}`);
    expect(extract).toHaveBeenCalledOnce();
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

  it('reports when the login window closes, so the engine can be checked again', async () => {
    const cli = path.join(root, 'qoderclicn.exe');
    await writeFile(cli, 'fixture', { mode: 0o755 });
    const loginWindow = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stderr: new PassThrough(), stdin: { end: vi.fn() },
    });
    vi.mocked(spawnHarness).mockReturnValueOnce(loginWindow as never);
    const onClosed = vi.fn();
    const opening = installer.openLogin('qodercn', cli, undefined, onClosed);
    await vi.waitFor(() => expect(spawnHarness).toHaveBeenCalled());
    loginWindow.stdout.write('started\n');
    await opening;
    expect(onClosed).not.toHaveBeenCalled();
    loginWindow.emit('close', 0);
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it('only passes the sign-in sites a CLI offers', async () => {
    await expect(installer.openLogin('zcode', undefined, 'evil; calc')).rejects.toThrow();
    await expect(installer.openLogin('codex', undefined, 'zai')).rejects.toThrow();
  });
});
