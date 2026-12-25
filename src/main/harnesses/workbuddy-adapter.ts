import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { HarnessStatus, ModelInfo } from '../../shared/types';
import { asRecord, existingExecutable, findOnPath, firstString, runHarnessCommand, type HarnessCommand } from './codex-adapter';
import { StreamJsonSession } from './stream-json-session';
import { harnessCommandFor, type ManagedHarnessLookup } from './harness-distributions';
import type { HarnessAdapter, HarnessAgentSession, HarnessAuthTarget, HarnessSessionConfig } from './types';
import type { HarnessAuthResult } from '../../shared/harness-install';
import { checkCredentialTurn, withoutMemoryPlugins } from './auth-check';

import { t } from '../../shared/i18n';

const installHint = () => t('harness.workbuddy.installHint');
const loginHint = () => t('harness.workbuddy.loginHint');
const EMBEDDED_ENTRY = 'codebuddy-lite-wb.mjs';
const versionOrder = new Intl.Collator('en', { numeric: true });

interface WorkBuddyCli {
  binaryPath: string;
  command: HarnessCommand;
  embedded: boolean;
}

function versionDirectories(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^\d+\.\d+\.\d+/.test(entry.name))
      .map(entry => entry.name)
      .sort((a, b) => versionOrder.compare(b, a))
      .map(version => path.join(root, version));
  } catch {
    return [];
  }
}

function npmEntry(prefix: string): string | undefined {
  return existingExecutable(path.join(prefix, 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'));
}

function resolveCli(file: string, nodeDirectory = path.dirname(file)): WorkBuddyCli {
  const shim = process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(file);
  const binaryPath = shim ? npmEntry(path.dirname(file)) : file;
  if (!binaryPath) throw new Error(t('error.workbuddy.launcherUnresolved'));

  const embedded = path.basename(binaryPath) === EMBEDDED_ENTRY;
  const isNodeEntry = /\.[cm]?js$/i.test(binaryPath) ||
    binaryPath.endsWith(path.join('@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'));
  if (!isNodeEntry) return { binaryPath, command: { file: binaryPath, args: [] }, embedded };

  const bundledNode = embedded
    ? versionDirectories(path.join(homedir(), '.workbuddy', 'binaries', 'node', 'versions'))
        .map(dir => existingExecutable(path.join(dir, process.platform === 'win32' ? 'node.exe' : 'bin/node')))
        .find(Boolean)
    : undefined;
  const node = bundledNode ??
    existingExecutable(path.join(nodeDirectory, process.platform === 'win32' ? 'node.exe' : 'node')) ??
    findOnPath('node') ??
    (process.env.ProgramFiles ? existingExecutable(path.join(process.env.ProgramFiles, 'nodejs', 'node.exe')) : undefined);
  if (!node) throw new Error(t('error.workbuddy.nodeMissing'));
  return { binaryPath, command: { file: node, args: [binaryPath] }, embedded };
}

function findWorkBuddy(): WorkBuddyCli | undefined {
  const configured = process.env.CODEBUDDY_BINARY_PATH?.trim();
  if (configured) {
    const file = existingExecutable(configured) ?? findOnPath(configured, true);
    if (!file) throw new Error(t('error.workbuddy.binaryPathMissing'));
    return resolveCli(file);
  }

  const onPath = findOnPath('codebuddy', true);
  if (onPath) return resolveCli(onPath);
  const home = homedir();
  if (process.platform !== 'win32') {
    const native = existingExecutable(path.join(home, '.local', 'bin', 'codebuddy'));
    return native ? resolveCli(native) : undefined;
  }

  const { APPDATA, LOCALAPPDATA, ProgramFiles } = process.env;
  const npmPrefix = APPDATA ? path.join(APPDATA, 'npm') : undefined;
  const npm = npmPrefix ? npmEntry(npmPrefix) : undefined;
  if (npm) return resolveCli(npm, npmPrefix);
  const native = LOCALAPPDATA && existingExecutable(path.join(LOCALAPPDATA, 'codebuddy', 'bin', 'codebuddy.exe'));
  if (native) return resolveCli(native);

  const desktopRoots = [
    LOCALAPPDATA && path.join(LOCALAPPDATA, 'Programs', 'WorkBuddy'),
    ProgramFiles && path.join(ProgramFiles, 'WorkBuddy'),
    'D:\\Workbuddy',
  ];
  for (const root of desktopRoots) {
    if (!root) continue;
    for (const version of versionDirectories(path.join(root, 'versions'))) {
      const file = existingExecutable(path.join(version, 'resources', 'app.asar.unpacked', 'cli', 'dist', EMBEDDED_ENTRY));
      if (file) return resolveCli(file);
    }
  }
  return undefined;
}

function parseWorkBuddyHelp(help: string): string[] {
  const modelOption = help.split(/\r?\n\s+--/).find(option => /^(?:\s*--)?model\s+<[^>]+>/.test(option));
  const modelList = modelOption?.match(/\(([^()]+)\)/)?.[1];
  if (!modelList) return [];
  return modelList.split(',').map(id => id.trim()).filter(id => /^[\w./:@+-]+$/.test(id));
}

function configuredModels(): Map<string, string> {
  const models = new Map<string, string>();
  const configDir = process.env.CODEBUDDY_CONFIG_DIR || path.join(homedir(), '.codebuddy');
  try {
    const config = asRecord(JSON.parse(readFileSync(path.join(configDir, 'models.json'), 'utf8').replace(/^\uFEFF/, '')));
    if (Array.isArray(config.models)) {
      for (const entry of config.models) {
        const model = asRecord(entry);
        const id = firstString(model.id)?.trim();
        if (id) models.set(id, firstString(model.name) ?? id);
      }
    }
  } catch {
    // The CLI still provides built-in models when the optional configuration is absent.
  }
  return models;
}

function discoverModels(help: string, embedded: boolean): ModelInfo[] {
  const advertised = parseWorkBuddyHelp(help);
  const configured = embedded ? new Map<string, string>() : configuredModels();
  const ids = new Set(embedded
    ? advertised.filter(id => id.startsWith('custom-local:'))
    : [...advertised, ...configured.keys()]);
  return [...ids].map(id => ({
    id,
    displayName: configured.get(id) ?? id,
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
  }));
}

export class WorkBuddyAdapter implements HarnessAdapter {
  readonly authPerModel = true;
  readonly id = 'workbuddy';
  readonly name = 'WorkBuddy';
  readonly shortName = 'WorkBuddy';
  private readonly sessions = new Set<StreamJsonSession>();

  constructor(private readonly managed?: ManagedHarnessLookup) {}

  private findCli(): WorkBuddyCli | undefined {
    const installation = this.managed?.();
    return installation
      ? { binaryPath: installation.binaryPath, command: harnessCommandFor(installation), embedded: false }
      : findWorkBuddy();
  }

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const base = { id: this.id, name: this.name, shortName: this.shortName, checkedAt: Date.now() } as const;
    let cli: WorkBuddyCli | undefined;
    try {
      cli = this.findCli();
      if (!cli) return { ...base, availability: 'missing', installHint: installHint(), models: [] };

      const timeout = options?.timeoutMs ?? 15_000;
      const [versionOutput, help] = await Promise.all([
        runHarnessCommand(cli.command, ['--version'], timeout),
        runHarnessCommand(cli.command, ['--help'], timeout),
      ]);
      const version = versionOutput.trim().split(/\r?\n/)[0];
      const models = discoverModels(help, cli.embedded);
      if (!models.length) {
        throw new Error(cli.embedded ? t('error.workbuddy.noLocalModels') : t('error.workbuddy.modelListUnreadable'));
      }
      return {
        ...base,
        availability: 'ready',
        binaryPath: cli.binaryPath,
        version,
        models,
        contextWindow: /^\s+--context-window\b/m.test(help) ? { minimum: 32_768 } : undefined,
        description: cli.embedded ? t('harness.workbuddy.embeddedDescription') : t('harness.workbuddy.standaloneDescription', { loginHint: loginHint() }),
      };
    } catch (error) {
      return {
        ...base,
        availability: 'error',
        binaryPath: cli?.binaryPath,
        error: error instanceof Error ? error.message : String(error),
        installHint: installHint(),
        models: [],
      };
    }
  }

  async checkAuth(target: HarnessAuthTarget): Promise<HarnessAuthResult> {
    const cli = this.findCli();
    if (!cli || (cli.embedded && !target.modelId.startsWith('custom-local:'))) return 'missing';
    return checkCredentialTurn(target, config => new StreamJsonSession(
      this.id, this.name, withoutMemoryPlugins(cli.command), config, () => {}, undefined,
      ['--tools', '', '--no-session-persistence', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'],
    ));
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const cli = this.findCli();
    if (!cli) throw new Error(installHint());
    if (cli.embedded && !config.modelId.startsWith('custom-local:')) throw new Error(installHint());

    const session = new StreamJsonSession(
      this.id,
      this.name,
      cli.command,
      config,
      () => this.sessions.delete(session),
      message => /Authentication required|\/login|\b(?:401|unauthorized)\b/i.test(message) ? `${message}\n${loginHint()}` : message,
      config.contextWindow === undefined ? [] : ['--context-window', String(config.contextWindow)],
    );
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map(session => session.dispose()));
  }
}
