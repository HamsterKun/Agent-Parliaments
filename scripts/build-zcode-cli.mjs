#!/usr/bin/env node
/**
 * Builds the ZCode CLI (github.com/zai-org/ZCode, Apache-2.0) for Windows x64 as one self-contained
 * executable, the way its own quickstart documents (pnpm install, `build:sea:prepare`, then the Node SEA
 * build), and packs it with ZCode's license files for this app's one-click install.
 *
 *   node scripts/build-zcode-cli.mjs --version 4.0.0 [--work E:\zcode-build]
 *
 * Output: <work>\out\zcode-cli-windows-x64.zip and its SHA-256. Publish it as the only asset of a
 * pre-release tagged zcode-cli-v<version> (see src/main/harnesses/harness-distributions.ts):
 *
 *   gh release create zcode-cli-v4.0.0 <zip> --prerelease --latest=false --title "ZCode CLI 4.0.0 (Windows x64)"
 *
 * Runs on Windows. Uses ZCode's pinned toolchain (mise.toml) in the work folder, never the system Node.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const NODE_VERSION = '24.14.0';
const PNPM_VERSION = '10.33.2';
const ASSET = 'zcode-cli-windows-x64.zip';

const { values } = parseArgs({ options: { version: { type: 'string' }, work: { type: 'string' } } });
const version = values.version;
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Pass --version <x.y.z> (a zai-org/ZCode release tag without the v)');
if (process.platform !== 'win32') throw new Error('Builds the Windows executable, so run it on Windows');
const work = path.resolve(values.work ?? path.join(process.cwd(), '.zcode-build'));
const downloads = path.join(work, 'dl');
const out = path.join(work, 'out');
mkdirSync(downloads, { recursive: true });

const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
const curl = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'curl.exe');

function run(file, args, options = {}) {
  console.log(`\n> ${[file, ...args].join(' ')}`);
  const result = spawnSync(file, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(file)} exited with ${result.status}`);
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function download(url, file) {
  if (existsSync(file)) return;
  run(curl, ['--location', '--fail', '--silent', '--show-error', '--proto', '=https', '--retry', '2', '--output', `${file}.part`, url]);
  rmSync(file, { force: true });
  copyFileSync(`${file}.part`, file);
  rmSync(`${file}.part`);
}

// 1. ZCode's pinned Node, checked against nodejs.org's published checksums
const nodeName = `node-v${NODE_VERSION}-win-x64`;
const nodeZip = path.join(downloads, `${nodeName}.zip`);
download(`https://nodejs.org/dist/v${NODE_VERSION}/${nodeName}.zip`, nodeZip);
download(`https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt`, path.join(downloads, `SHASUMS256-${NODE_VERSION}.txt`));
const expected = readFileSync(path.join(downloads, `SHASUMS256-${NODE_VERSION}.txt`), 'utf8')
  .split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(([, name]) => name === `${nodeName}.zip`)?.[0];
if (!expected || expected !== await sha256(nodeZip)) throw new Error(`${nodeName}.zip does not match nodejs.org's SHA-256`);
const nodeDir = path.join(work, nodeName);
if (!existsSync(nodeDir)) run(tar, ['-xf', nodeZip], { cwd: work });
const node = path.join(nodeDir, 'node.exe');

// 2. ZCode's pinned pnpm, installed into the work folder
const pnpmPrefix = path.join(work, 'pnpm');
const pnpm = path.join(pnpmPrefix, 'pnpm.cmd');
if (!existsSync(pnpm)) {
  run(path.join(nodeDir, 'npm.cmd'), ['install', '-g', `pnpm@${PNPM_VERSION}`, '--prefix', pnpmPrefix, '--no-audit', '--no-fund'], { shell: true });
}

// 3. The tagged source
const sourceZip = path.join(downloads, `ZCode-v${version}.zip`);
download(`https://codeload.github.com/zai-org/ZCode/zip/refs/tags/v${version}`, sourceZip);
const source = path.join(work, `ZCode-${version}`);
if (!existsSync(source)) run(tar, ['-xf', sourceZip], { cwd: work });

// 4. Dependencies and build. Electron and browser binaries are for the desktop app and e2e tests, not the CLI.
const env = {
  ...process.env,
  PATH: [nodeDir, pnpmPrefix, process.env.PATH].join(path.delimiter),
  ELECTRON_SKIP_BINARY_DOWNLOAD: '1',
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
  PUPPETEER_SKIP_DOWNLOAD: '1',
  HUSKY: '0',
  CI: '1',
};
const inSource = { cwd: source, env, shell: true };
run(pnpm, ['install', '--frozen-lockfile', '--store-dir', path.join(work, 'pnpm-store')], inSource);
run(pnpm, ['run', 'build:sea:prepare'], inSource);
run(node, ['apps/zcode-cli/packages/cli/scripts/build-sea.mjs', '--target', 'win-x64', '--node-binary', `win-x64=${node}`], { cwd: source, env });

// 5. Pack the executable with ZCode's license files and a note on how it was built
const exe = path.join(source, 'apps', 'zcode-cli', 'packages', 'cli', 'dist', 'zcode-windows-x64.exe');
if (!existsSync(exe)) throw new Error(`The SEA build did not produce ${exe}`);
const stage = path.join(out, 'stage');
rmSync(out, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
copyFileSync(exe, path.join(stage, 'zcode.exe'));
for (const name of ['LICENSE', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md']) copyFileSync(path.join(source, name), path.join(stage, name));
writeFileSync(path.join(stage, 'BUILD-INFO.txt'), [
  `ZCode CLI ${version} for Windows x64, a single-file Node ${NODE_VERSION} executable (Node SEA).`,
  `Built unmodified from https://github.com/zai-org/ZCode/tree/v${version} (Apache-2.0)`,
  `with pnpm ${PNPM_VERSION}: pnpm install --frozen-lockfile, pnpm run build:sea:prepare,`,
  'node apps/zcode-cli/packages/cli/scripts/build-sea.mjs --target win-x64.',
  `zcode.exe SHA-256: ${await sha256(path.join(stage, 'zcode.exe'))}`,
  `Built ${new Date().toISOString()} for Agent Parliaments (scripts/build-zcode-cli.mjs).`,
  '',
].join('\r\n'));
// ZCode unpacks its runtime tools under the home folder, so the smoke test gets one of its own
const smokeHome = path.join(work, 'smoke-home');
mkdirSync(smokeHome, { recursive: true });
run(path.join(stage, 'zcode.exe'), ['--version'], {
  env: { ...process.env, USERPROFILE: smokeHome, HOME: smokeHome, ZCODE_STORAGE_DIR: path.join(smokeHome, 'storage') },
});
const zip = path.join(out, ASSET);
run(tar, ['-a', '-cf', zip, 'zcode.exe', 'LICENSE', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md', 'BUILD-INFO.txt'], { cwd: stage });
console.log(`\n${zip}\nSHA-256 ${await sha256(zip)}`);
