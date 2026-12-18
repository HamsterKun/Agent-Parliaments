import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress } from 'node:zlib';
import { ONE_CLICK_INSTALLABLE, type HarnessInstallProgress, type InstallableHarnessId } from '../../shared/harness-install';
import { asRecord, firstString, killHarnessTree, spawnHarness, type HarnessCommand } from './codex-adapter';
import { t } from '../../shared/i18n';

export interface ManagedHarness {
  binaryPath: string;
  nodePath?: string;
}

export type ManagedHarnessLookup = () => ManagedHarness | undefined;
export type InstallUpdate = (progress: Omit<HarnessInstallProgress, 'id'>) => void;
export type DistributionFetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export const INSTALLABLE_HARNESSES: readonly InstallableHarnessId[] = ONE_CLICK_INSTALLABLE;

/** CLIs whose sign-in window the app can open */
export const LOGIN_HARNESSES: readonly InstallableHarnessId[] = ONE_CLICK_INSTALLABLE;

export const AUTH_ARGS: Record<InstallableHarnessId, string[]> = {
  antigravity: [],
  codex: ['login'],
  claude: ['auth', 'login'],
  deepseek: ['--profile', 'web', '--host', '127.0.0.1', '--port', '0'],
  workbuddy: [],
  qoder: ['login'],
  qodercn: ['login'],
  zcode: ['login'],
  kimi: [],
  qwen: [],
  grok: ['login'],
};

const AGY_RELEASES = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app';
const NODE_RELEASES = 'https://nodejs.org/dist/latest-v24.x';
/**
 * Mirrors for networks where the official hosts crawl (mainland China above all): npmmirror carries both the npm
 * registry and Node's builds. The one that answers first is used; Node's checksums still come from nodejs.org when
 * it can be reached, since the mirror's latest-v24.x alias lags behind (its versioned folders do not).
 */
const NODE_DIST = 'https://nodejs.org/dist';
const NODE_MIRROR = 'https://npmmirror.com/mirrors/node';
const NPM_REGISTRY = 'https://registry.npmjs.org';
const NPM_MIRROR = 'https://registry.npmmirror.com';
const SOURCE_PROBE_MS = 8_000;
/**
 * zai-org/ZCode publishes no CLI build, so this app's own releases carry one: the official source built into
 * a single-file executable (Node SEA) by scripts/build-zcode-cli.mjs, as a pre-release tagged zcode-cli-v<version>
 * (a pre-release never becomes the "latest" release that app updates read).
 */
const ZCODE_RELEASES = 'https://api.github.com/repos/HamsterKun/Agent-Parliaments/releases?per_page=50';
const ZCODE_DOWNLOADS = 'https://github.com/HamsterKun/Agent-Parliaments/releases/download';
const ZCODE_TAG = /^zcode-cli-v\d+\.\d+\.\d+$/;
const ZCODE_ASSET = 'zcode-cli-windows-x64.zip';
export const ACP_PACKAGES = { kimi: '@moonshot-ai/kimi-code', qwen: '@qwen-code/qwen-code' } as const;
/**
 * Grok Build ships as a native binary: the app installs it from the per-platform npm package. Its main package is
 * only a Node launcher, which a global `npm i -g @xai-official/grok` puts behind a grok.cmd shim.
 */
export const GROK_PACKAGE = '@xai-official/grok';
const ACP_LAUNCHERS = { ...ACP_PACKAGES, grok: GROK_PACKAGE } as const;
export type AcpHarnessId = keyof typeof ACP_LAUNCHERS;

export function acpNpmEntry(packageDir: string, id: AcpHarnessId): string | undefined {
  try {
    const manifest = asRecord(JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8')));
    if (manifest.name !== ACP_LAUNCHERS[id]) return undefined;
    const bin = firstString(asRecord(manifest.bin)[id]);
    if (!bin) return undefined;
    const relative = path.relative(packageDir, path.resolve(packageDir, bin));
    if (relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) return path.join(packageDir, relative);
  } catch {
    return undefined;
  }
}

const NPM_PACKAGES = {
  ...ACP_PACKAGES,
  deepseek: '@deepseek-ai/dsh', workbuddy: '@tencent-ai/codebuddy-code', qoder: '@qoder-ai/qodercli', qodercn: '@qodercn-ai/qoderclicn',
} as const;
const anyVersion = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i;

export function isNpmHarness(id: InstallableHarnessId): id is keyof typeof NPM_PACKAGES {
  return Object.hasOwn(NPM_PACKAGES, id);
}

export function npmCliPath(nodePath: string): string {
  return path.join(path.dirname(nodePath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

export function distributionSupported(): boolean {
  return process.platform === 'win32' && ['x64', 'arm64'].includes(process.arch);
}

function systemProgram(executable: string): string {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', executable);
}

export function loginShell(): string {
  return systemProgram('WindowsPowerShell/v1.0/powershell.exe');
}

export function harnessCommandFor(installation: ManagedHarness): HarnessCommand {
  const { nodePath, binaryPath } = installation;
  if (!nodePath) return { file: binaryPath, args: [] };
  const pathKey = Object.keys(process.env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
  const childPath = [path.dirname(nodePath), process.env[pathKey]].filter(Boolean).join(path.delimiter);
  return { file: nodePath, args: [binaryPath], env: { ...process.env, [pathKey]: childPath } };
}

export async function runInstallProcess(
  command: HarnessCommand,
  args: string[],
  signal: AbortSignal,
  cwd: string,
  outputLimit = 4000,
): Promise<string> {
  signal.throwIfAborted();
  const child = spawnHarness(command, args, cwd);
  return new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const abort = () => { void killHarnessTree(child); };
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout = (stdout + chunk).slice(-outputLimit); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
    child.stdin.end();
    child.once('error', reject);
    child.once('close', (code) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolve(stdout.trim());
      else reject(new Error((stderr || stdout).trim() || t('install.commandExited', { code: String(code) })));
    });
  });
}

export class HarnessDistributions {
  private readonly sources = new Map<string, Promise<string>>();

  constructor(private readonly fetchImpl: DistributionFetch = fetch) {}

  /**
   * Of an official host and its mirror, the one whose small `probe` request answers first (each key is raced once
   * per app run). The official host when neither answers in time, so a failed probe never blocks an install.
   */
  private fastestSource(key: string, candidates: Array<{ base: string; probe: string }>, signal: AbortSignal): Promise<string> {
    let pending = this.sources.get(key);
    if (!pending) {
      pending = (async () => {
        const race = new AbortController();
        const timed = AbortSignal.any([signal, race.signal, AbortSignal.timeout(SOURCE_PROBE_MS)]);
        try {
          return await Promise.any(candidates.map(async ({ base, probe }) => {
            const response = await this.request(probe, timed);
            await response.body?.cancel().catch(() => {});
            return base;
          }));
        } catch {
          return candidates[0].base;
        } finally {
          race.abort();
        }
      })();
      this.sources.set(key, pending);
      // A cancelled install should not settle the choice for the next one
      void pending.then(() => { if (signal.aborted) this.sources.delete(key); });
    }
    return pending;
  }

  private npmRegistry(packageName: string, signal: AbortSignal): Promise<string> {
    const latest = `/${packageName.replace('/', '%2F')}/latest`;
    return this.fastestSource('npm', [
      { base: NPM_REGISTRY, probe: NPM_REGISTRY + latest },
      { base: NPM_MIRROR, probe: NPM_MIRROR + latest },
    ], signal);
  }

  private async request(url: string, signal: AbortSignal): Promise<Response> {
    if (!url.startsWith('https://')) throw new Error(t('install.httpsRequired'));
    const response = await this.fetchImpl(url, { signal });
    if (!response.ok) throw new Error(t('install.downloadFailed', { host: new URL(url).hostname, status: response.status }));
    return response;
  }

  private curl(url: string, args: string[], signal: AbortSignal, cwd: string, outputLimit?: number): Promise<string> {
    return runInstallProcess({ file: systemProgram('curl.exe'), args: [] }, [
      '--http1.1', '--location', '--silent', '--show-error', '--fail', '--connect-timeout', '15',
      '--speed-limit', '1024', '--speed-time', '45',
      '--proto', '=https', '--proto-redir', '=https', '--retry', '2', ...args, '--url', url,
    ], signal, cwd, outputLimit);
  }

  private async metadata(url: string, signal: AbortSignal): Promise<string> {
    try {
      const timed = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
      return await (await this.request(url, timed)).text();
    } catch (error) {
      signal.throwIfAborted();
      if (!distributionSupported()) throw error;
      return this.curl(url, [], signal, process.cwd(), 2 * 1024 * 1024);
    }
  }

  private async download(
    url: string, file: string, digest: string | undefined, algorithm: 'sha256' | 'sha512',
    detail: string, update: InstallUpdate, signal: AbortSignal,
  ): Promise<void> {
    const hashLength = algorithm === 'sha512' ? 128 : 64;
    if (!digest || !new RegExp(`^[a-f0-9]{${hashLength}}$`, 'i').test(digest)) {
      throw new Error(t('install.missingChecksum'));
    }
    update({ phase: 'downloading', detail });
    const stalled = new AbortController();
    const transfer = AbortSignal.any([signal, stalled.signal]);
    let inactivityTimer: ReturnType<typeof setTimeout> | undefined;
    const resetTimer = () => {
      clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => stalled.abort(new Error(t('install.downloadStalled'))), 45_000);
    };
    try {
      resetTimer();
      const response = await this.request(url, transfer);
      if (!response.body) throw new Error(t('install.emptyBody'));
      const totalBytes = Number(response.headers.get('content-length')) || undefined;
      let downloadedBytes = 0;
      let lastUpdate = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          resetTimer();
          downloadedBytes += chunk.length;
          if (Date.now() - lastUpdate > 200) {
            update({ phase: 'downloading', detail, downloadedBytes, totalBytes });
            lastUpdate = Date.now();
          }
          callback(null, chunk);
        },
      });
      await pipeline(response.body, meter, createWriteStream(file, { flags: 'wx' }), { signal: transfer });
    } catch (error) {
      clearTimeout(inactivityTimer);
      signal.throwIfAborted();
      const code = firstString(asRecord(error).code);
      if (code === 'ENOSPC' || code === 'EACCES' || code === 'EPERM') throw error;
      if (!distributionSupported()) throw error;
      await rm(file, { force: true });
      const retryDetail = t('install.reconnecting', { detail });
      update({ phase: 'downloading', detail: retryDetail });
      const timer = setInterval(() => {
        void stat(file).then(({ size }) => update({ phase: 'downloading', detail: retryDetail, downloadedBytes: size }), () => {});
      }, 1000);
      try {
        await this.curl(url, ['--output', file], signal, path.dirname(file));
      } finally {
        clearInterval(timer);
      }
    } finally {
      clearTimeout(inactivityTimer);
    }
    const hash = createHash(algorithm);
    for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
    if (hash.digest('hex') !== digest.toLowerCase()) throw new Error(t('install.checksumMismatch'));
  }

  private async extract(
    archive: string, dir: string, update: InstallUpdate, signal: AbortSignal,
  ): Promise<void> {
    update({ phase: 'installing', detail: t('install.extracting') });
    await runInstallProcess({ file: systemProgram('tar.exe'), args: [] }, ['-xf', archive], signal, dir);
    await rm(archive);
  }

  async installNode(dir: string, update: InstallUpdate, signal: AbortSignal): Promise<string> {
    const checksums = `${NODE_RELEASES}/SHASUMS256.txt`;
    const [host, manifest] = await Promise.all([
      this.fastestSource('node', [
        { base: NODE_DIST, probe: checksums },
        { base: NODE_MIRROR, probe: `${NODE_MIRROR}/latest-v24.x/SHASUMS256.txt` },
      ], signal),
      this.metadata(checksums, signal),
    ]);
    const row = manifest.split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(
      ([, name]) => name?.endsWith(`-win-${process.arch}.zip`) && /^node-v24\.\d+\.\d+-win-(x64|arm64)\.zip$/.test(name),
    );
    if (!row) throw new Error(t('install.nodeUnavailable'));
    const [digest, name] = row;
    const archive = path.join(dir, name);
    // The versioned folder, which the mirror keeps current; the digest above is nodejs.org's either way
    const version = name.slice('node-'.length, name.indexOf('-win-'));
    await this.download(`${host}/${version}/${name}`, archive, digest, 'sha256', t('install.downloadingNode'), update, signal);
    await this.extract(archive, dir, update, signal);
    return path.join(dir, name.slice(0, -4));
  }

  async install(
    id: InstallableHarnessId, dir: string, nodePath: string | undefined, update: InstallUpdate, signal: AbortSignal,
  ): Promise<string> {
    if (isNpmHarness(id)) {
      if (!nodePath) throw new Error(t('install.nodeNotReady'));
      const packageName = NPM_PACKAGES[id];
      update({ phase: 'installing', detail: t('install.fetchingNpm', { package: packageName }) });
      const npm = npmCliPath(nodePath);
      const cache = path.join(dir, '.npm-cache');
      const registry = await this.npmRegistry(packageName, signal);
      await runInstallProcess(harnessCommandFor({ binaryPath: npm, nodePath }), [
        'install', '--prefix', dir, '--cache', cache, '--registry', registry,
        '--userconfig', path.join(dir, '.npmrc-user'), '--globalconfig', path.join(dir, '.npmrc-global'),
        '--fetch-retries', '1', '--fetch-retry-mintimeout', '1500', '--fetch-retry-maxtimeout', '5000', '--fetch-timeout', '30000',
        '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', '--ignore-scripts', packageName,
      ], signal, dir);
      await rm(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      const packageDir = path.join(dir, 'node_modules', packageName);
      if (id === 'kimi' || id === 'qwen') {
        const entry = acpNpmEntry(packageDir, id);
        if (!entry) throw new Error(t('harness.acp.entryMissing', { name: packageName }));
        return entry;
      }
      // Qoder: run the CLI bundle directly; its `qoder` dispatcher would open the IDE for a path-like first argument
      if (id === 'qoder') return path.join(packageDir, 'bundle', 'qodercli.js');
      if (id === 'qodercn') return path.join(packageDir, 'bundle', 'qoderclicn.js');
      return id === 'deepseek' ? path.join(packageDir, 'lib', 'bin.js') : path.join(packageDir, 'bin', 'codebuddy');
    }

    if (id === 'antigravity') {
      const platform = process.arch === 'arm64' ? 'windows_arm64' : 'windows_amd64';
      const manifest = asRecord(JSON.parse(await this.metadata(`${AGY_RELEASES}/manifests/${platform}.json`, signal)));
      const url = firstString(manifest.url);
      if (!url?.startsWith('https://storage.googleapis.com/antigravity-public/')) {
        throw new Error(t('install.agyNoBinary'));
      }
      const file = path.join(dir, 'agy.exe');
      await this.download(url, file, firstString(manifest.sha512), 'sha512', t('install.downloading', { name: 'Antigravity CLI' }), update, signal);
      return file;
    }

    if (id === 'grok') return this.installGrok(dir, update, signal);

    if (id === 'zcode') {
      // One x64 build: Windows on Arm runs it under emulation
      const releases = JSON.parse(await this.metadata(ZCODE_RELEASES, signal));
      const release = (Array.isArray(releases) ? releases.map(asRecord) : [])
        .find(item => item.draft !== true && ZCODE_TAG.test(firstString(item.tag_name) ?? ''));
      const tag = firstString(release?.tag_name);
      const asset = Array.isArray(release?.assets) ? release.assets.map(asRecord).find(item => item.name === ZCODE_ASSET) : undefined;
      if (!tag || !asset) throw new Error(t('install.zcodeUnavailable'));
      const archive = path.join(dir, ZCODE_ASSET);
      await this.download(
        `${ZCODE_DOWNLOADS}/${tag}/${ZCODE_ASSET}`, archive, firstString(asset.digest)?.replace(/^sha256:/, ''),
        'sha256', t('install.downloading', { name: 'ZCode CLI' }), update, signal,
      );
      await this.extract(archive, dir, update, signal);
      return this.findWindowsExecutable(dir, /^zcode\.exe$/i, 'ZCode');
    }

    if (id === 'claude') {
      const pkg = `@anthropic-ai/claude-code-win32-${process.arch}`;
      const manifest = asRecord(JSON.parse(await this.metadata(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`, signal)));
      const version = firstString(manifest.version);
      if (!version || !anyVersion.test(version)) throw new Error(t('install.invalidManifestVersion', { name: 'Claude Code' }));
      const integrity = firstString(asRecord(manifest.dist).integrity)?.match(/^sha512-([A-Za-z0-9+/=]+)$/)?.[1];
      const digest = integrity ? Buffer.from(integrity, 'base64').toString('hex') : undefined;
      const name = `claude-code-win32-${process.arch}-${version}.tgz`;
      const archive = path.join(dir, name);
      await this.download(`https://registry.npmjs.org/${pkg}/-/${name}`, archive, digest, 'sha512', t('install.downloading', { name: 'Claude Code' }), update, signal);
      await this.extract(archive, dir, update, signal);
      return this.findWindowsExecutable(dir, /^claude\.exe$/i, 'Claude Code');
    }

    const release = asRecord(JSON.parse(await this.metadata('https://api.github.com/repos/openai/codex/releases/latest', signal)));
    const tag = firstString(release.tag_name);
    if (!tag || !/^rust-v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) throw new Error(t('install.invalidManifestVersion', { name: 'Codex' }));
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
    const name = `codex-package-${arch}-pc-windows-msvc.tar.gz`;
    const asset = Array.isArray(release.assets) ? release.assets.map(asRecord).find(item => item.name === name) : undefined;
    const archive = path.join(dir, name);
    await this.download(
      `https://github.com/openai/codex/releases/download/${tag}/${name}`, archive, firstString(asset?.digest)?.replace(/^sha256:/, ''),
      'sha256', t('install.downloadingCodex'), update, signal,
    );
    await this.extract(archive, dir, update, signal);
    return this.findWindowsExecutable(dir, /^codex(?:-(?:aarch64|x86_64)-pc-windows-msvc)?\.exe$/i, 'Codex');
  }

  /**
   * grok.exe from @xai-official/grok-win32-<arch> at the version the launcher package is on (the platform package's
   * own "latest" tag is not kept in step). The binary ships brotli-compressed to fit npm's size limit.
   */
  private async installGrok(dir: string, update: InstallUpdate, signal: AbortSignal): Promise<string> {
    const encoded = (name: string) => name.replace('/', '%2F');
    // The version comes from npm itself: npmmirror's copy of the launcher has been seen with a stale "latest" (0.1.4)
    // that no platform package exists for. The mirror is asked only when npm cannot be reached at all.
    let version: string | undefined;
    for (const base of [NPM_REGISTRY, NPM_MIRROR]) {
      try {
        version = firstString(asRecord(JSON.parse(await this.metadata(`${base}/${encoded(GROK_PACKAGE)}/latest`, signal))).version);
        break;
      } catch (error) {
        signal.throwIfAborted();
        if (base === NPM_MIRROR) throw error;
      }
    }
    if (!version || !anyVersion.test(version)) throw new Error(t('install.invalidManifestVersion', { name: 'Grok' }));
    // The platform package from whichever registry answered first, else the other one (a mirror may lag behind)
    const pkg = `${GROK_PACKAGE}-win32-${process.arch}`;
    const fastest = await this.npmRegistry(GROK_PACKAGE, signal);
    let registry: string | undefined;
    let manifest: Record<string, unknown> = {};
    for (const base of fastest === NPM_MIRROR ? [NPM_MIRROR, NPM_REGISTRY] : [NPM_REGISTRY, NPM_MIRROR]) {
      try {
        manifest = asRecord(JSON.parse(await this.metadata(`${base}/${encoded(pkg)}/${version}`, signal)));
        registry = base;
        break;
      } catch (error) {
        signal.throwIfAborted();
        if (base !== fastest) throw error;
      }
    }
    if (!registry || manifest.name !== pkg || manifest.version !== version) {
      throw new Error(t('install.invalidManifestVersion', { name: 'Grok' }));
    }
    const integrity = firstString(asRecord(manifest.dist).integrity)?.match(/^sha512-([A-Za-z0-9+/=]+)$/)?.[1];
    const digest = integrity ? Buffer.from(integrity, 'base64').toString('hex') : undefined;
    const name = `grok-win32-${process.arch}-${version}.tgz`;
    const archive = path.join(dir, name);
    await this.download(`${registry}/${pkg}/-/${name}`, archive, digest, 'sha512', t('install.downloading', { name: 'Grok' }), update, signal);
    await this.extract(archive, dir, update, signal);
    const compressed = path.join(dir, 'package', 'bin', 'grok.exe.br');
    const binary = path.join(dir, 'grok.exe');
    await pipeline(createReadStream(compressed), createBrotliDecompress(), createWriteStream(binary, { flags: 'wx' }), { signal });
    await rm(compressed);
    return binary;
  }

  private async findWindowsExecutable(dir: string, pattern: RegExp, label: string): Promise<string> {
    const entries = await readdir(dir, { withFileTypes: true, recursive: true });
    const binary = entries.find(entry => entry.isFile() && pattern.test(entry.name));
    if (!binary) throw new Error(t('install.binaryNotFound', { label }));
    return path.join(binary.parentPath, binary.name);
  }
}
