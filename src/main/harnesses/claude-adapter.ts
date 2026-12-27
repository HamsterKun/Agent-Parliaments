import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { rcompare, valid } from 'semver';
import type { HarnessStatus, ModelInfo } from '../../shared/types';
import { asRecord, cmdShimCommand, existingExecutable, findOnPath, firstString, runHarnessCommand, type HarnessCommand } from './codex-adapter';
import { StreamJsonSession } from './stream-json-session';
import { t } from '../../shared/i18n';
import type { ManagedHarnessLookup } from './harness-distributions';
import type { HarnessAuthStatus } from '../../shared/harness-install';
import { AUTH_TIMEOUT_MS } from './auth-check';
import { currentUserPath } from './engine-path';
import { readClaudeQuota } from './quota';
import type { EngineQuota } from '../../shared/quota';
import type { HarnessAdapter, HarnessAgentSession, HarnessSessionConfig } from './types';

export { parseStreamJsonLine as parseClaudeStreamLine } from './stream-json-session';

const installHint = () => t('harness.claude.installHint');
const CLAUDE_EXTENDED_CONTEXT = 1_000_000;

function supportsExtendedContext(model: string): boolean {
  return /^(?:(?:opus|sonnet|opusplan)|claude-(?:opus|sonnet)-4-6)(?:\[1m\])?$/i.test(model) || /\[1m\]$/i.test(model);
}

const DEFAULT_CLAUDE_MODELS: ModelInfo[] = [
  {
    id: 'opus',
    displayName: 'Claude Opus',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'high',
    description: 'Anthropic flagship reasoning & architecture model',
  },
  {
    id: 'sonnet',
    displayName: 'Claude Sonnet',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
    description: 'Balanced speed and coding performance',
  },
  {
    id: 'haiku',
    displayName: 'Claude Haiku',
    efforts: ['low', 'medium', 'high'],
    defaultEffort: 'medium',
    description: 'Fast lightweight model',
  },
];

function npmClaude(dir: string): string | undefined {
  const pkg = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
  return existingExecutable(path.join(pkg, 'bin', 'claude.exe')) ?? existingExecutable(path.join(pkg, 'cli.js'));
}

function resolveClaudeShim(file: string | undefined): string | undefined {
  if (!file || process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return file;
  return npmClaude(path.dirname(file)) ?? file;
}

function windowsClaudeIn(dir: string): string | undefined {
  return (
    existingExecutable(path.join(dir, 'claude.exe')) ??
    npmClaude(dir) ??
    existingExecutable(path.join(dir, 'claude.cmd')) ??
    existingExecutable(path.join(dir, 'claude.bat'))
  );
}

function subfolders(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  } catch {
    return [];
  }
}

/**
 * The Claude Code that the Claude desktop app downloads for itself, newest version first. It sits at
 * <root>\claude-code\<version>\[<build>\]claude.exe and moves with every update, so it is looked up each time.
 * The desktop app's own claude.exe (the window, not the CLI) is never among these.
 */
export function desktopClaudeBinaries(env: NodeJS.ProcessEnv = process.env): string[] {
  const { LOCALAPPDATA: local, APPDATA: roaming } = env;
  const roots = [
    // Current desktop builds: one folder per installed package
    ...(local ? subfolders(path.join(local, 'Claude-Data')).map(name => path.join(local, 'Claude-Data', name)) : []),
    // The app's user data folder, and where Windows redirects it for the Store package
    ...(roaming ? [path.join(roaming, 'Claude')] : []),
    ...(local ? subfolders(path.join(local, 'Packages')).filter(name => /^Claude_/i.test(name))
      .map(name => path.join(local, 'Packages', name, 'LocalCache', 'Roaming', 'Claude')) : []),
  ];
  return roots.flatMap(root => {
    const versions = path.join(root, 'claude-code');
    return subfolders(versions).filter(version => valid(version)).flatMap(version => {
      const dir = path.join(versions, version);
      return [dir, ...subfolders(dir).map(build => path.join(dir, build))].flatMap(folder => {
        const file = path.join(folder, 'claude.exe');
        try {
          const stat = fs.statSync(file);
          return stat.isFile() ? [{ file, version, modified: stat.mtimeMs }] : [];
        } catch {
          return [];
        }
      });
    });
  }).sort((a, b) => rcompare(a.version, b.version) || b.modified - a.modified).map(candidate => candidate.file);
}

export function claudeCommand(binaryPath: string): HarnessCommand {
  if (/\.[cm]?js$/i.test(binaryPath)) {
    return { file: process.execPath, args: [binaryPath] };
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath)) {
    return cmdShimCommand(binaryPath);
  }
  return { file: binaryPath, args: [] };
}

async function findClaude(): Promise<string | undefined> {
  const configured = process.env.CLAUDE_BINARY_PATH?.trim().replace(/^"|"$/g, '');
  if (configured) {
    const override = resolveClaudeShim(existingExecutable(configured) ?? findOnPath(configured, true));
    if (override) return override;
  }

  const home = homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    const appData = process.env.APPDATA;
    const dirs = [
      path.join(home, '.local', 'bin'),
      localAppData && path.join(localAppData, 'Programs', 'claude'),
      process.env.NPM_CONFIG_PREFIX,
      appData && path.join(appData, 'npm'),
      localAppData && path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      process.env.PNPM_HOME ?? (localAppData && path.join(localAppData, 'pnpm')),
      path.join(home, '.claude', 'local', 'node_modules', '.bin'),
      path.join(home, '.bun', 'bin'),
      path.join(home, 'scoop', 'shims'),
    ];
    for (const dir of dirs) {
      if (!dir || !path.isAbsolute(dir)) continue;
      const found = windowsClaudeIn(dir);
      if (found) return found;
    }
    const inherited = resolveClaudeShim(findOnPath('claude', true));
    if (inherited && path.extname(inherited)) return inherited;
    for (const dir of await currentUserPath()) {
      const found = windowsClaudeIn(dir);
      if (found) return found;
    }
    // Last: a CLI the user installed keeps priority over the desktop app's private copy
    return desktopClaudeBinaries().map(file => existingExecutable(file)).find(Boolean);
  }

  return (
    existingExecutable(path.join(home, '.local', 'bin', 'claude')) ??
    existingExecutable(path.join(home, '.claude', 'local', 'claude')) ??
    findOnPath('claude')
  );
}

function discoverClaudeModels(): ModelInfo[] {
  const models = new Map<string, ModelInfo>();
  const settingsPath = path.join(homedir(), '.claude', 'settings.json');
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = asRecord(JSON.parse(fs.readFileSync(settingsPath, 'utf8')));
      const configuredModel = firstString(parsed.model)?.trim();
      if (configuredModel && !DEFAULT_CLAUDE_MODELS.some((m) => m.id === configuredModel)) {
        models.set(configuredModel, {
          id: configuredModel,
          displayName: configuredModel,
          efforts: ['low', 'medium', 'high', 'xhigh'],
          defaultEffort: 'medium',
          description: 'Configured in ~/.claude/settings.json',
        });
      }
    }
  } catch {
    // Ignore malformed user settings.json
  }
  for (const model of DEFAULT_CLAUDE_MODELS) {
    models.set(model.id, model);
  }
  return [...models.values()];
}

export class ClaudeAdapter implements HarnessAdapter {
  readonly id = 'claude';
  readonly name = 'Claude Code';
  readonly shortName = 'Claude';
  private readonly sessions = new Set<StreamJsonSession>();

  constructor(private readonly managed?: ManagedHarnessLookup) {}

  async checkAuth({ cwd }: { cwd: string }): Promise<HarnessAuthStatus> {
    const binary = this.managed?.()?.binaryPath ?? await findClaude();
    if (!binary) return 'missing';
    try {
      await runHarnessCommand(claudeCommand(binary), ['auth', 'status'], AUTH_TIMEOUT_MS, cwd);
      return 'ready';
    } catch (error) {
      const { code, stdout } = asRecord(error);
      if (code === 1 && typeof stdout === 'string' && asRecord(JSON.parse(stdout)).loggedIn === false) return 'login-required';
      return 'unverified';
    }
  }

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const binaryPath = this.managed?.()?.binaryPath ?? await findClaude();
    const base = {
      id: this.id,
      name: this.name,
      shortName: this.shortName,
      binaryPath,
      checkedAt: Date.now(),
    } as const;
    if (!binaryPath) {
      return { ...base, availability: 'missing', installHint: installHint(), models: [] };
    }

    const timeout = options?.timeoutMs ?? 15_000;
    try {
      const rawVersion = await runHarnessCommand(claudeCommand(binaryPath), ['--version'], timeout);
      const version = rawVersion.trim().split(/\r?\n/)[0]?.trim() || undefined;
      return {
        ...base,
        version,
        availability: 'ready',
        models: discoverClaudeModels().map(model => supportsExtendedContext(model.id)
          ? { ...model, contextWindow: { choices: [CLAUDE_EXTENDED_CONTEXT] } }
          : model),
      };
    } catch (error) {
      return {
        ...base,
        availability: 'error',
        error: error instanceof Error ? error.message : String(error),
        models: [],
      };
    }
  }

  async readQuota(): Promise<EngineQuota | undefined> {
    const binary = this.managed?.()?.binaryPath ?? await findClaude();
    return binary ? readClaudeQuota(claudeCommand(binary)) : undefined;
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const binary = this.managed?.()?.binaryPath ?? await findClaude();
    if (!binary) throw new Error('Claude Code executable not found');
    let launchModel = config.modelId;
    if (config.contextWindow !== undefined) {
      if (config.contextWindow !== CLAUDE_EXTENDED_CONTEXT || !supportsExtendedContext(config.modelId)) {
        throw new Error(t('error.member.contextWindowUnsupported'));
      }
      if (!/\[1m\]$/i.test(launchModel)) launchModel += '[1m]';
    }
    const session = new StreamJsonSession(this.id, this.name, claudeCommand(binary), config,
      () => this.sessions.delete(session), undefined, [], launchModel);
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((session) => session.dispose()));
  }
}
