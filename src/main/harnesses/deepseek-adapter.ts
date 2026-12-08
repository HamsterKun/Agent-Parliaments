import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { EffortLevel, HarnessStatus, ModelInfo } from '../../shared/types';
import {
  existingExecutable,
  findOnPath,
  killHarnessTree,
  runHarnessCommand,
  spawnHarness,
  type HarnessCommand,
} from './codex-adapter';
import type {
  HarnessAdapter,
  HarnessAgentSession,
  HarnessSessionConfig,
  TurnCallbacks,
  TurnResult,
} from './types';

const INSTALL_HINT =
  'npm install -g @deepseek-ai/dsh (安装后配置 DEEPSEEK_API_KEY 或运行 dsh web 完成登录)';
const TURN_TIMEOUT = 5 * 60_000;

interface DshModelEntry {
  model: ModelInfo;
  provider?: string;
}

const DEFAULT_DSH_MODELS: DshModelEntry[] = [
  {
    model: {
      id: 'default',
      displayName: 'Profile 默认模型',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
      description: '使用当前 $DSH_HOME headless profile 默认配置的模型',
    },
  },
  {
    provider: 'deepseek-official',
    model: {
      id: 'deepseek-reasoner',
      displayName: 'DeepSeek Reasoner',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'high',
      description: 'DeepSeek official reasoning model',
    },
  },
  {
    provider: 'deepseek-official',
    model: {
      id: 'deepseek-chat',
      displayName: 'DeepSeek Chat',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
      description: 'DeepSeek official general-purpose model',
    },
  },
];

function resolveDshShim(file: string | undefined): string | undefined {
  if (!file || process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return file;
  const dir = path.dirname(file);
  return (
    existingExecutable(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')) ??
    file
  );
}

export function dshCommand(binaryPath: string): HarnessCommand {
  if (/\.[cm]?js$/i.test(binaryPath)) {
    return { file: process.execPath, args: [binaryPath] };
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath)) {
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', binaryPath] };
  }
  return { file: binaryPath, args: [] };
}

function findDsh(): string | undefined {
  const configured = process.env.DSH_BINARY_PATH;
  if (configured) {
    const override = resolveDshShim(existingExecutable(configured) ?? findOnPath(configured, true));
    if (override) return override;
  }

  const home = homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA;
    const localAppData = process.env.LOCALAPPDATA;
    return (
      (appData
        ? existingExecutable(path.join(appData, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
        : undefined) ??
      existingExecutable(path.join(home, '.local', 'bin', 'dsh.exe')) ??
      (localAppData ? existingExecutable(path.join(localAppData, 'dsh', 'bin', 'dsh.exe')) : undefined) ??
      resolveDshShim(findOnPath('dsh', true))
    );
  }

  return (
    existingExecutable(path.join(home, '.local', 'bin', 'dsh')) ??
    findOnPath('dsh')
  );
}

/**
 * Lightweight YAML scanner for DSH `$DSH_HOME` settings.yaml / cordis.patch.yml files.
 * Extracts `providers -> <providerKey> -> models -> [{ id, name }]` and `agent-default-model`.
 */
export function parseDshConfigModels(yamlContent: string): DshModelEntry[] {
  const results = new Map<string, DshModelEntry>();
  const lines = yamlContent.split(/\r?\n/);

  let inProviders = false;
  let providersIndent = -1;
  let currentProvider: string | undefined;
  let providerIndent = -1;
  let inModels = false;
  let modelsIndent = -1;
  let pendingId: string | undefined;
  let pendingName: string | undefined;

  const flushModel = () => {
    if (!pendingId) return;
    const id = pendingId.trim();
    if (id) {
      results.set(id, {
        provider: currentProvider,
        model: {
          id,
          displayName: pendingName?.trim() || id,
          efforts: ['low', 'medium', 'high'],
          defaultEffort: /reason|r1|r2|think/i.test(id) ? 'high' : 'medium',
          description: currentProvider ? `DSH provider: ${currentProvider}` : undefined,
        },
      });
    }
    pendingId = undefined;
    pendingName = undefined;
  };

  const unquote = (raw: string) => raw.trim().replace(/^['"]|['"]$/g, '').trim();

  for (const rawLine of lines) {
    const clean = rawLine.replace(/\s+#.*$/, '');
    if (!clean.trim()) continue;
    const indent = clean.search(/\S/);
    const trimmed = clean.trim();

    if (/^providers\s*:\s*$/.test(trimmed)) {
      flushModel();
      inProviders = true;
      providersIndent = indent;
      currentProvider = undefined;
      inModels = false;
      continue;
    }

    if (inProviders && indent <= providersIndent) {
      flushModel();
      inProviders = false;
      currentProvider = undefined;
      inModels = false;
    }

    if (!inProviders) continue;

    if (inModels && indent <= modelsIndent && !trimmed.startsWith('-')) {
      flushModel();
      inModels = false;
    }

    if (!inModels) {
      const providerMatch = /^([a-zA-Z0-9_.-]+)\s*:\s*$/.exec(trimmed);
      if (providerMatch && (providerIndent < 0 || indent <= providerIndent || !currentProvider)) {
        if (providerMatch[1] === 'models' && currentProvider) {
          inModels = true;
          modelsIndent = indent;
        } else {
          currentProvider = providerMatch[1];
          providerIndent = indent;
        }
        continue;
      }
      if (/^models\s*:\s*$/.test(trimmed) && currentProvider) {
        inModels = true;
        modelsIndent = indent;
        continue;
      }
    } else {
      const listIdMatch = /^-\s+id\s*:\s*(.+)$/.exec(trimmed);
      if (listIdMatch) {
        flushModel();
        pendingId = unquote(listIdMatch[1]);
        continue;
      }
      const listScalarMatch = /^-\s+([^\s:]+)\s*$/.exec(trimmed);
      if (listScalarMatch) {
        flushModel();
        pendingId = unquote(listScalarMatch[1]);
        flushModel();
        continue;
      }
      const idMatch = /^id\s*:\s*(.+)$/.exec(trimmed);
      if (idMatch) {
        if (pendingId) flushModel();
        pendingId = unquote(idMatch[1]);
        continue;
      }
      const nameMatch = /^(?:name|displayName)\s*:\s*(.+)$/.exec(trimmed);
      if (nameMatch && pendingId) {
        pendingName = unquote(nameMatch[1]);
        continue;
      }
    }
  }
  flushModel();

  return [...results.values()];
}

export function discoverDshCatalog(dshHome = process.env.DSH_HOME || path.join(homedir(), '.dsh')): {
  models: ModelInfo[];
  providers: Map<string, string>;
} {
  const entries = new Map<string, DshModelEntry>();
  const configFiles = [
    path.join(dshHome, 'settings.yaml'),
    path.join(dshHome, 'cordis.patch.yml'),
    path.join(dshHome, 'profiles', 'web', 'cordis.patch.yml'),
    path.join(dshHome, 'profiles', 'headless', 'cordis.patch.yml'),
  ];

  for (const file of configFiles) {
    try {
      if (!fs.existsSync(file)) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const entry of parseDshConfigModels(content)) {
        entries.set(entry.model.id, entry);
      }
    } catch {
      // Ignore unreadable individual config files
    }
  }

  for (const fallback of DEFAULT_DSH_MODELS) {
    if (!entries.has(fallback.model.id)) {
      entries.set(fallback.model.id, fallback);
    }
  }

  const models: ModelInfo[] = [];
  const providers = new Map<string, string>();
  for (const entry of entries.values()) {
    models.push(entry.model);
    if (entry.provider) {
      providers.set(entry.model.id, entry.provider);
    }
  }
  return { models, providers };
}

export function buildDshModelPatchYaml(modelId: string, provider?: string): string {
  const lines = ['- id: agent-default-model', '  config:'];
  if (provider) {
    lines.push(`    provider: ${JSON.stringify(provider)}`);
  }
  lines.push(`    model: ${JSON.stringify(modelId)}`);
  return `${lines.join('\n')}\n`;
}

interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

class DeepSeekSession implements HarnessAgentSession {
  readonly harnessId = 'deepseek';
  private readonly history: HistoryTurn[] = [];
  private activeChild?: ReturnType<typeof spawnHarness>;
  private activeAbort?: () => void;
  private disposed = false;

  constructor(
    private readonly binaryPath: string,
    private readonly config: HarnessSessionConfig,
    private readonly provider: string | undefined,
    private readonly onDispose: () => void,
  ) {}

  get modelId() {
    return this.config.modelId;
  }

  get effort(): EffortLevel {
    return this.config.effort;
  }

  private composePrompt(currentPrompt: string): string {
    const sections: string[] = [];
    if (this.config.systemInstructions.trim()) {
      sections.push(`# System Instructions\n${this.config.systemInstructions.trim()}`);
    }
    if (this.history.length > 0) {
      const transcript = this.history
        .map((turn) => `${turn.role === 'user' ? '## User' : '## Assistant'}\n${turn.content}`)
        .join('\n\n');
      sections.push(`# Prior Conversation\n${transcript}`);
    }
    sections.push(this.history.length > 0 ? `# Current Turn\n${currentPrompt}` : currentPrompt);
    return sections.join('\n\n');
  }

  async sendTurn(
    prompt: string,
    callbacks: TurnCallbacks = {},
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    if (this.disposed) throw new Error('DeepSeek Harness session closed');
    if (this.activeChild) throw new Error('A DeepSeek Harness turn is already active');

    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };

    const args = ['--profile', 'headless'];
    let patchFile: string | undefined;
    if (this.modelId && this.modelId !== 'default') {
      patchFile = path.join(tmpdir(), `parliaments-dsh-${randomUUID()}.yml`);
      fs.writeFileSync(patchFile, buildDshModelPatchYaml(this.modelId, this.provider), 'utf8');
      args.push('--patch', patchFile);
    }
    // Pass '-' so dsh headless reads the full prompt from stdin (avoids Windows 8KB argv limit).
    args.push('-');

    const child = spawnHarness(dshCommand(this.binaryPath), args, this.config.cwd);
    this.activeChild = child;

    let rawStderr = '';
    let inReasoning = false;
    let settled = false;
    let aborted = false;

    const cleanupPatch = () => {
      if (patchFile) {
        try {
          fs.unlinkSync(patchFile);
        } catch {
          // Ignore temp file cleanup error
        }
        patchFile = undefined;
      }
    };

    return new Promise<TurnResult>((resolve, reject) => {
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (this.activeChild === child) {
          this.activeChild = undefined;
          this.activeAbort = undefined;
        }
        cleanupPatch();
        if (aborted) {
          result.aborted = true;
          resolve(result);
        } else if (error) {
          reject(error);
        } else {
          this.history.push({ role: 'user', content: prompt });
          this.history.push({ role: 'assistant', content: result.text });
          resolve(result);
        }
      };

      const onAbort = () => {
        aborted = true;
        void killHarnessTree(child).finally(() => finish());
      };
      this.activeAbort = onAbort;
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        void killHarnessTree(child).finally(() =>
          finish(new Error('DeepSeek Harness turn timed out')),
        );
      }, TURN_TIMEOUT);

      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        if (settled || aborted) return;
        result.text += chunk;
        callbacks.onDelta?.(chunk);
      });

      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        if (settled || aborted) return;
        rawStderr = (rawStderr + chunk).slice(-4_096);
        const marker = 'dsh: reasoning:';
        const markerIdx = chunk.indexOf(marker);
        if (markerIdx >= 0) {
          inReasoning = true;
          const after = chunk.slice(markerIdx + marker.length);
          if (after) {
            result.thinking += after;
            callbacks.onThinking?.(after);
          }
        } else if (inReasoning) {
          result.thinking += chunk;
          callbacks.onThinking?.(chunk);
        }
      });

      child.on('error', (error) => finish(error));
      child.stdin.on('error', () => {
        // Process may close early on startup error; 'close' handler reports diagnostic stderr
      });

      child.on('close', (code, sig) => {
        if (aborted) {
          finish();
          return;
        }
        if (code === 0) {
          result.text = result.text.trim();
          finish();
          return;
        }
        const detail = rawStderr.trim();
        finish(
          new Error(
            `DeepSeek Harness exited (${sig ?? code})${detail ? `\n${detail}` : ''}`,
          ),
        );
      });

      const fullPrompt = this.composePrompt(prompt);
      child.stdin.end(`${fullPrompt}\n`);
    });
  }

  async interrupt(): Promise<void> {
    this.activeAbort?.();
    if (this.activeChild) {
      await killHarnessTree(this.activeChild);
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    try {
      await this.interrupt();
    } finally {
      this.onDispose();
    }
  }
}

export class DeepSeekAdapter implements HarnessAdapter {
  readonly id = 'deepseek';
  readonly name = 'DeepSeek Harness';
  readonly shortName = 'DeepSeek';
  private readonly sessions = new Set<DeepSeekSession>();
  private modelProviders = new Map<string, string>();

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const binaryPath = findDsh();
    const base = {
      id: this.id,
      name: this.name,
      shortName: this.shortName,
      binaryPath,
      checkedAt: Date.now(),
    } as const;
    if (!binaryPath) {
      return { ...base, availability: 'missing', installHint: INSTALL_HINT, models: [] };
    }

    const timeout = options?.timeoutMs ?? 15_000;
    const cmd = dshCommand(binaryPath);
    let version: string | undefined;
    try {
      const raw = await runHarnessCommand(cmd, ['--version'], timeout);
      version = raw.trim().split(/\r?\n/)[0]?.trim() || undefined;
    } catch {
      try {
        await runHarnessCommand(cmd, ['--help'], timeout);
      } catch (error) {
        return {
          ...base,
          availability: 'error',
          error: error instanceof Error ? error.message : String(error),
          models: [],
        };
      }
    }

    const catalog = discoverDshCatalog();
    this.modelProviders = catalog.providers;
    return {
      ...base,
      version,
      availability: 'ready',
      models: catalog.models,
    };
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const binary = findDsh();
    if (!binary) throw new Error('DeepSeek Harness (dsh) executable not found');
    const provider = this.modelProviders.get(config.modelId);
    const session = new DeepSeekSession(binary, config, provider, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((session) => session.dispose()));
  }
}
