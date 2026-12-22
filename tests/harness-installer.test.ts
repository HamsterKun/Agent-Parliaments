import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessDistributions, distributionSupported, npmCliPath, runInstallProcess } from '../src/main/harnesses/harness-distributions';
import { HarnessInstaller } from '../src/main/harnesses/harness-installer';
import { remapPath } from '../src/main/harnesses/engine-path';
import { spawnHarness } from '../src/main/harnesses/codex-adapter';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { brotliCompressSync } from 'node:zlib';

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
    destination = path.join(settings, 'engines');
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
    const otherDestination = path.join(root, 'other CLI directory', 'engines');

    await installer.install('workbuddy', vi.fn());
    const secondInstaller = new HarnessInstaller(settings, undefined, async () => async () => {});
    await secondInstaller.migrate(otherDestination);
    await secondInstaller.install('qoder', vi.fn());
    await secondInstaller.install('qodercn', vi.fn());
    await secondInstaller.install('deepseek', vi.fn());
    const reloaded = new HarnessInstaller(settings);
    const workbuddy = reloaded.get('workbuddy');
    const deepseek = reloaded.get('deepseek');
    expect(installNode).toHaveBeenCalledOnce();
    for (const id of ['qoder', 'qodercn', 'deepseek'] as const) {
      expect(reloaded.get(id)?.nodePath).toBe(workbuddy?.nodePath);
    }
    expect(workbuddy?.nodePath).toContain(otherDestination);
    expect(deepseek?.binaryPath).toContain(otherDestination);
    expect(reloaded.options().directory).toBe(otherDestination);
    const [command, args] = vi.mocked(runInstallProcess).mock.lastCall ?? [];
    expect(command?.file).toBe(workbuddy?.nodePath);
    expect(command?.args).toEqual([expect.stringContaining('deepseek.js')]);
    expect(args).toEqual(['--version']);
    const childPath = Object.entries(command?.env ?? {}).find(([key]) => key.toLowerCase() === 'path')?.[1];
    expect(childPath?.split(path.delimiter)[0]).toBe(path.dirname(workbuddy!.nodePath!));
    expect(await readdir(destination)).toEqual([]);
    expect((await readdir(otherDestination)).sort()).toEqual([
      expect.stringMatching(/^agent-parliaments-node-24-/),
      expect.stringMatching(/^deepseek-/),
      expect.stringMatching(/^qoder-/),
      expect.stringMatching(/^qodercn-/),
      expect.stringMatching(/^workbuddy-/),
    ]);
  });

  it('collects legacy installs from separate parents without moving unrelated files or rewriting unrelated PATH entries', async () => {
    const parent = path.join(root, 'legacy CLI');
    const cli = path.join(parent, 'qodercn-fJd3M5');
    const runtime = path.join(root, 'legacy node', 'node-24-Z5RjGV');
    const nodePath = await writeNodeFixture(path.join(runtime, 'node-dist'));
    const binaryPath = path.join(cli, 'bundle', 'qoderclicn.js');
    await mkdir(path.dirname(binaryPath), { recursive: true });
    await writeFile(binaryPath, 'cli', { mode: 0o755 });
    await writeFile(path.join(parent, 'personal.txt'), 'keep');
    await mkdir(settings);
    await writeFile(path.join(settings, 'harness-installations.json'), JSON.stringify({
      directory: parent, installations: { qodercn: { binaryPath, nodePath } },
    }));
    const env = ['%SystemRoot%', cli + '-other', '"' + path.dirname(binaryPath) + '"', path.dirname(nodePath)];
    let current = env.join(path.delimiter);
    const legacy = new HarnessInstaller(settings, undefined, async moves => {
      current = remapPath(current, moves);
      return async () => {};
    });
    expect(legacy.options().directory).toBe(destination);
    expect(legacy.legacyFolders()).toHaveLength(2);
    const folder = path.join(root, 'new location');
    await legacy.migrate(folder);
    const entry = new HarnessInstaller(settings).get('qodercn')!;
    expect(entry.binaryPath).toBe(path.join(folder, 'engines', path.basename(cli), 'bundle', 'qoderclicn.js'));
    expect(current.split(path.delimiter)).toEqual([env[0], env[1], '"' + path.dirname(entry.binaryPath) + '"', path.dirname(entry.nodePath!)]);
    expect(await readdir(parent)).toEqual(['personal.txt']);
    expect(legacy.legacyFolders()).toEqual([]);
    await legacy.uninstall('qodercn');
    expect(current.split(path.delimiter)).toEqual([env[0], env[1], path.dirname(entry.nodePath!)]);
    expect(await readFile(entry.nodePath!, 'utf8')).toBe('fixture');
    expect(new HarnessInstaller(settings).get('qodercn')).toBeUndefined();
  });

  it('uninstalls only managed files and continues to share Node after restart', async () => {
    mockNodeDownload();
    mockEngineDownload();
    const manager = new HarnessInstaller(settings, undefined, async () => async () => {});
    await manager.install('workbuddy', vi.fn());
    await manager.install('qoder', vi.fn());
    const before = manager.get('qoder');
    const removed = manager.get('workbuddy')!.binaryPath;
    await manager.uninstall('workbuddy');
    await expect(readFile(removed)).rejects.toMatchObject({ code: 'ENOENT' });
    const after = new HarnessInstaller(settings);
    expect(after.options().managed).toEqual(['qoder']);
    expect(after.get('qoder')).toEqual(before);
    await expect(after.uninstall('claude')).rejects.toThrow();
  });

  it('rejects collisions, nested locations and concurrent operations and rolls back failed PATH changes', async () => {
    mockEngineDownload();
    const manager = new HarnessInstaller(settings, undefined, async () => { throw new Error('PATH error'); });
    await manager.install('claude', vi.fn());
    const original = manager.get('claude');
    const target = path.join(root, 'another', 'engines');
    await mkdir(target, { recursive: true });
    await writeFile(path.join(target, 'keep'), 'keep');
    await expect(manager.migrate(target)).rejects.toThrow();
    await expect(manager.migrate(path.join(destination, 'nested'))).rejects.toThrow();
    await rm(path.join(target, 'keep'));
    const migration = manager.migrate(target);
    expect(() => manager.install('codex', vi.fn())).toThrow();
    await expect(migration).rejects.toThrow('PATH error');
    expect(await readdir(target)).toEqual([]);
    await expect(manager.uninstall('claude')).rejects.toThrow('PATH error');
    expect(new HarnessInstaller(settings).get('claude')).toEqual(original);
  });

  it('keeps a completed Node download even when the first npm package fails', async () => {
    const installNode = mockNodeDownload();
    mockEngineDownload().mockRejectedValueOnce(new Error('fixture package failed'));
    await expect(installer.install('workbuddy', vi.fn())).rejects.toThrow('fixture package failed');
    expect(installer.get('workbuddy')).toBeUndefined();

    const reloaded = new HarnessInstaller(settings);
    await reloaded.install('qoder', vi.fn());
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
    await migrated.install('qoder', vi.fn());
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
    const attempt = installer.install('claude', vi.fn());
    const cancelled = expect(attempt).rejects.toThrow('安装已取消');
    await started;
    expect(() => installer.install('codex', vi.fn())).toThrow('已有一个引擎正在安装');
    installer.cancel('claude');
    await cancelled;
    expect(await readdir(destination)).toEqual([]);
    expect(installer.get('claude')).toBeUndefined();

    download.mockImplementationOnce(async (_id, directory) => {
      const binary = path.join(directory, 'claude.exe');
      await writeFile(binary, 'fixture', { mode: 0o755 });
      return binary;
    });
    await installer.install('claude', vi.fn());
    expect(installer.get('claude')?.binaryPath).toContain(destination);
  });

  it('lets a slow download run as long as it keeps moving, and stops one that makes no progress', async () => {
    installer.idleTimeoutMs = 300;
    vi.spyOn(HarnessDistributions.prototype, 'install').mockImplementationOnce(
      async (_id, directory, _node, update, signal) => new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        // A trickle: a little progress every 100 ms, for several times the idle limit in all
        let bytes = 0;
        const timer = setInterval(() => {
          bytes += 1_000_000;
          update({ phase: 'downloading', detail: 'agy', downloadedBytes: bytes, totalBytes: 12_000_000 });
          if (bytes < 12_000_000) return;
          clearInterval(timer);
          const binary = path.join(directory, 'agy.exe');
          void writeFile(binary, 'fixture', { mode: 0o755 }).then(() => resolve(binary));
        }, 100);
      }),
    );
    await installer.install('antigravity', vi.fn());
    expect(installer.get('antigravity')?.binaryPath).toContain(destination);

    vi.spyOn(HarnessDistributions.prototype, 'install').mockImplementationOnce(
      async (_id, _directory, _node, _update, signal) => new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    );
    await expect(installer.install('claude', vi.fn())).rejects.toThrow('没有进展');
    expect(installer.get('claude')).toBeUndefined();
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
    await expect(manager.install('antigravity', vi.fn())).rejects.toThrow('下载文件校验失败');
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
    await manager.install('zcode', vi.fn());
    expect(fetch.mock.calls[1][0]).toBe(
      'https://github.com/HamsterKun/Agent-Parliaments/releases/download/zcode-cli-v4.0.0/zcode-cli-windows-x64.zip',
    );
    expect(manager.get('zcode')?.binaryPath).toMatch(/zcode\.exe$/);
    expect(manager.get('zcode')?.nodePath).toBeUndefined();
    await manager.dispose();
  });

  it('installs Grok from its per-platform npm package at the launcher\'s version and unpacks the binary', async () => {
    const tarball = 'grok platform package';
    const integrity = 'sha512-' + createHash('sha512').update(tarball).digest('base64');
    const pkg = `@xai-official/grok-win32-${process.arch}`;
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith('https://registry.npmmirror.com')) throw new Error('mirror unreachable');
      if (url === 'https://registry.npmjs.org/@xai-official%2Fgrok/latest') return Response.json({ name: '@xai-official/grok', version: '1.0.112' });
      if (url === `https://registry.npmjs.org/${pkg.replace('/', '%2F')}/1.0.112`) {
        return Response.json({ name: pkg, version: '1.0.112', dist: { integrity } });
      }
      if (url === `https://registry.npmjs.org/${pkg}/-/grok-win32-${process.arch}-1.0.112.tgz`) return new Response(tarball);
      throw new Error('unexpected ' + url);
    });
    // Stands in for tar.exe unpacking the npm tarball
    vi.spyOn(HarnessDistributions.prototype as unknown as { extract: (archive: string, dir: string) => Promise<void> }, 'extract')
      .mockImplementation(async (archive, dir) => {
        await rm(archive);
        await mkdir(path.join(dir, 'package', 'bin'), { recursive: true });
        await writeFile(path.join(dir, 'package', 'bin', 'grok.exe.br'), brotliCompressSync('grok binary'));
      });
    const manager = new HarnessInstaller(settings, fetch);
    await manager.install('grok', vi.fn());
    const installed = manager.get('grok');
    expect(installed?.binaryPath).toMatch(/[\\/]grok-\w{6}[\\/]grok\.exe$/);
    expect(installed?.nodePath).toBeUndefined();
    expect(await readFile(installed!.binaryPath, 'utf8')).toBe('grok binary');
    await manager.dispose();
  });

  it.each([
    ['takes the package from the mirror', true],
    ['falls back to npm when the mirror lacks that version', false],
  ])("reads Grok's version from npm even when its mirror answers first, then %s", async (_, mirrorHasIt) => {
    const tarball = 'grok platform package';
    const integrity = 'sha512-' + createHash('sha512').update(tarball).digest('base64');
    const pkg = `@xai-official/grok-win32-${process.arch}`;
    const npm = 'https://registry.npmjs.org';
    const mirror = 'https://registry.npmmirror.com';
    const fetch = vi.fn(async (url: string) => {
      // The mirror answers the probe first, but npm's answer is held back until after it
      if (url === `${npm}/@xai-official%2Fgrok/latest`) {
        await new Promise(resolve => setTimeout(resolve, 30));
        return Response.json({ name: '@xai-official/grok', version: '1.0.112' });
      }
      // A stale copy, as npmmirror has served: no platform package exists for it
      if (url === `${mirror}/@xai-official%2Fgrok/latest`) return Response.json({ name: '@xai-official/grok', version: '0.1.4' });
      for (const base of [npm, mirror]) {
        if (base === mirror && !mirrorHasIt) continue;
        if (url === `${base}/${pkg.replace('/', '%2F')}/1.0.112`) return Response.json({ name: pkg, version: '1.0.112', dist: { integrity } });
        if (url === `${base}/${pkg}/-/grok-win32-${process.arch}-1.0.112.tgz`) return new Response(tarball);
      }
      return new Response('not found', { status: 404 });
    });
    // curl, the fallback after a failed request, finds nothing either
    vi.spyOn(HarnessDistributions.prototype as unknown as { curl: () => Promise<string> }, 'curl')
      .mockRejectedValue(new Error('curl: (22) The requested URL returned error: 404'));
    vi.spyOn(HarnessDistributions.prototype as unknown as { extract: (archive: string, dir: string) => Promise<void> }, 'extract')
      .mockImplementation(async (archive, dir) => {
        await rm(archive);
        await mkdir(path.join(dir, 'package', 'bin'), { recursive: true });
        await writeFile(path.join(dir, 'package', 'bin', 'grok.exe.br'), brotliCompressSync('grok binary'));
      });
    const manager = new HarnessInstaller(settings, fetch);
    await manager.install('grok', vi.fn());
    expect(await readFile(manager.get('grok')!.binaryPath, 'utf8')).toBe('grok binary');
    const tarballFrom = fetch.mock.calls.map(([url]) => url).find(url => url.endsWith('.tgz'));
    expect(tarballFrom?.startsWith(mirrorHasIt ? mirror : npm)).toBe(true);
    expect(fetch.mock.calls.some(([url]) => url.includes('0.1.4'))).toBe(false);
    await manager.dispose();
  });

  it('says so when no ZCode build has been published', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json([{ tag_name: 'v1.5.0', draft: false, assets: [] }]));
    const manager = new HarnessInstaller(settings, fetch);
    await expect(manager.install('zcode', vi.fn())).rejects.toThrow('还没有可用的 ZCode CLI 构建');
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
