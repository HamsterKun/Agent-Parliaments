import { readTokenUsage, type TokenUsage } from '../../shared/usage';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { dump, load } from 'js-yaml';
import { findModel, type EffortLevel, type EngineExtension, type EngineExtensionSelection, type HarnessStatus, type ModelInfo, type ToolActivity } from '../../shared/types';
import {
  asEffort,
  asRecord,
  existingExecutable,
  findOnPath,
  cmdShimCommand,
  firstString,
  killHarnessTree,
  runHarnessCommand,
  spawnHarness,
  type HarnessCommand,
} from './codex-adapter';
import { dshHomeDir, dshSchema, extractDshEntryBlock } from './dsh-config';
import { applyDshExtensions, dshSkillPatch, listDshExtensions } from './dsh-extensions';
import { harnessCommandFor, type ManagedHarnessLookup } from './harness-distributions';
import { t } from '../../shared/i18n';
import { logger } from '../logger';
import type { HarnessAuthResult } from '../../shared/harness-install';
import { checkCredentialTurn, withoutMemoryPlugins } from './auth-check';
import { Reopened } from './reopened';
import type {
  HarnessAdapter,
  HarnessAgentSession,
  HarnessAuthTarget,
  HarnessSessionConfig,
  TurnCallbacks,
  TurnResult,
} from './types';

const STARTUP_TIMEOUT = 15_000;
// An absolute safety cap only: the orchestrator ends turns that finish without saying so or go quiet much sooner.
const TURN_TIMEOUT = 30 * 60_000;
const installHint = () => t('harness.deepseek.installHint');

interface DshModelEntry {
  model: ModelInfo;
  provider?: string;
}

const DEFAULT_DSH_MODELS: DshModelEntry[] = [
  {
    provider: 'deepseek-account',
    model: {
      id: 'deepseek-flash',
      displayName: 'DeepSeek Flash',
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
      description: 'DeepSeek Account built-in model',
    },
  },
  {
    provider: 'deepseek-account',
    model: {
      id: 'deepseek-v4-pro',
      displayName: 'DeepSeek V4 Pro',
      // Listed under this name up to v1.5.7, which the DeepSeek API refuses
      formerIds: ['deepseek-pro'],
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'high',
      description: 'DeepSeek Account flagship reasoning model',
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

export function dshCommand(binaryPath: string, nodePath?: string): HarnessCommand {
  if (nodePath) return harnessCommandFor({ binaryPath, nodePath });
  if (/\.[cm]?js$/i.test(binaryPath)) {
    return { file: process.execPath, args: [binaryPath] };
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath)) {
    return cmdShimCommand(binaryPath);
  }
  return { file: binaryPath, args: [] };
}

function dshDesktopCliFromDir(installDir: string | undefined): string | undefined {
  if (!installDir?.trim()) return undefined;
  return existingExecutable(path.join(installDir.trim(), 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
}

async function findWindowsDshDesktop(timeout: number): Promise<string | undefined> {
  const quickDirs = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness') : undefined,
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'DeepSeek Harness') : undefined,
    'D:\\DSH',
  ];
  for (const dir of quickDirs) {
    const cli = dshDesktopCliFromDir(dir);
    if (cli) return cli;
  }

  try {
    const script = [
      "$paths = @(",
      "  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
      "  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
      "  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
      ");",
      "Get-ItemProperty $paths -ErrorAction SilentlyContinue |",
      "  Where-Object { $_.DisplayName -match 'DeepSeek.*Harness' } |",
      "  ForEach-Object { if ($_.InstallLocation) { $_.InstallLocation } elseif ($_.DisplayIcon) { Split-Path ($_.DisplayIcon -replace ',.*$','') } }",
    ].join(' ');
    const output = await runHarnessCommand(
      { file: 'powershell.exe', args: [] },
      ['-NoProfile', '-NonInteractive', '-Command', script],
      timeout,
    );
    for (const dir of output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
      const cli = dshDesktopCliFromDir(dir.replace(/^"|"$/g, ''));
      if (cli) return cli;
    }
  } catch {
    // Registry lookup may be restricted
  }

  return undefined;
}

async function findDsh(timeout = STARTUP_TIMEOUT): Promise<string | undefined> {
  const configured = process.env.DSH_BINARY_PATH;
  if (configured) {
    const override = resolveDshShim(existingExecutable(configured) ?? findOnPath(configured, true));
    if (override) return override;
  }

  const home = homedir();
  if (process.platform === 'win32') {
    const desktopCli = await findWindowsDshDesktop(timeout);
    if (desktopCli) return desktopCli;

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
    existingExecutable('/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh') ??
    findOnPath('dsh')
  );
}

/**
 * Extracts top-level `- id: llm-pi-ai` YAML entry from a Cordis patch file so
 * headless runs inherit custom providers configured in DeepSeek Harness Desktop.
 */
export function extractLlmPiAiPatchBlock(yamlContent: string): string | undefined {
  return extractDshEntryBlock(yamlContent, 'llm-pi-ai');
}

/**
 * Parses configured providers/models (including reasoningEfforts) and agent-default-model
 * from DSH `$DSH_HOME` YAML config / cordis.patch.yml files.
 */
export function parseDshConfigModels(yamlContent: string): DshModelEntry[] {
  const results = new Map<string, DshModelEntry>();
  const lines = yamlContent.split(/\r?\n/);
  const unquote = (raw: string) => raw.trim().replace(/^['"]|['"]$/g, '').trim();

  // 1. Check agent-default-model entry
  let inDefaultModel = false;
  let defaultProvider: string | undefined;
  let defaultModel: string | undefined;
  for (const rawLine of lines) {
    const clean = rawLine.replace(/\s+#.*$/, '');
    if (!clean.trim()) continue;
    if (/^-\s+id\s*:\s*['"]?agent-default-model['"]?\s*$/.test(clean.trim())) {
      inDefaultModel = true;
      continue;
    }
    if (inDefaultModel && /^-\s+/.test(clean)) {
      inDefaultModel = false;
    }
    if (inDefaultModel) {
      const p = /^\s+provider\s*:\s*(.+)$/.exec(clean);
      const m = /^\s+model\s*:\s*(.+)$/.exec(clean);
      if (p) defaultProvider = unquote(p[1]);
      if (m) defaultModel = unquote(m[1]);
    }
  }
  if (defaultModel) {
    const builtIn = DEFAULT_DSH_MODELS.find(entry => entry.model.id === defaultModel);
    results.set(defaultModel, {
      provider: defaultProvider,
      model: {
        id: defaultModel,
        displayName: builtIn?.model.displayName ?? defaultModel,
        // Only on the same account: an old seat must not move to another provider's model unasked
        ...(builtIn?.model.formerIds && builtIn.provider === defaultProvider ? { formerIds: builtIn.model.formerIds } : {}),
        efforts: ['low', 'medium', 'high'],
        defaultEffort: /pro|reason|r1|r2/i.test(defaultModel) ? 'high' : 'medium',
        description: defaultProvider ? `DSH default (${defaultProvider})` : undefined,
      },
    });
  }

  // 2. Parse llm-pi-ai providers -> models
  let inProviders = false;
  let providersIndent = -1;
  let currentProvider: string | undefined;
  let providerIndent = -1;
  let inModels = false;
  let modelsIndent = -1;
  let modelItemIndent = -1;
  let inNestedSubkey = false;
  let nestedSubkeyIndent = -1;
  let inEfforts = false;
  let effortsIndent = -1;
  let pendingId: string | undefined;
  let pendingName: string | undefined;
  let pendingEfforts: EffortLevel[] = [];
  const duplicates: string[] = [];

  const flushModel = () => {
    if (!pendingId) return;
    const id = pendingId.trim();
    // The same model ID can be listed under several providers. The one DSH itself is set to use
    // (agent-default-model) wins, otherwise the first listing does; later ones would silently switch accounts.
    const existing = results.get(id);
    const claimedElsewhere = Boolean(existing?.provider && currentProvider && existing.provider !== currentProvider);
    if (id && claimedElsewhere && !(id === defaultModel && existing?.provider === defaultProvider)) {
      duplicates.push(`${id}: ${existing?.provider} / ${currentProvider}`);
    }
    if (id && !claimedElsewhere) {
      const efforts: EffortLevel[] = pendingEfforts.length ? pendingEfforts : ['low', 'medium', 'high'];
      results.set(id, {
        provider: currentProvider ?? existing?.provider,
        model: {
          id,
          displayName: pendingName?.trim() || id,
          efforts,
          defaultEffort: efforts.includes('medium')
            ? 'medium'
            : efforts.includes('high')
              ? 'high'
              : efforts[0],
          description: currentProvider ? `DSH provider: ${currentProvider}` : undefined,
        },
      });
    }
    pendingId = undefined;
    pendingName = undefined;
    pendingEfforts = [];
    inEfforts = false;
    effortsIndent = -1;
    inNestedSubkey = false;
    nestedSubkeyIndent = -1;
  };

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
      modelItemIndent = -1;
      continue;
    }

    if (inProviders && indent <= providersIndent) {
      flushModel();
      inProviders = false;
      currentProvider = undefined;
      inModels = false;
      modelItemIndent = -1;
    }

    if (!inProviders) continue;

    if (inEfforts && indent <= effortsIndent) {
      inEfforts = false;
      effortsIndent = -1;
    }
    if (inNestedSubkey && indent <= nestedSubkeyIndent) {
      inNestedSubkey = false;
      nestedSubkeyIndent = -1;
    }

    if (inModels && indent <= modelsIndent && !trimmed.startsWith('-')) {
      flushModel();
      inModels = false;
      modelItemIndent = -1;
    }

    if (!inModels) {
      // Provider IDs are YAML keys: possibly quoted, with spaces or non-ASCII characters (e.g. "火山方舟")
      const providerMatch = /^("[^"]+"|'[^']+'|[^\s"'#:][^:#]*?)\s*:\s*$/.exec(trimmed);
      if (providerMatch && (providerIndent < 0 || indent <= providerIndent || !currentProvider)) {
        if (providerMatch[1] === 'models' && currentProvider) {
          inModels = true;
          modelsIndent = indent;
          modelItemIndent = -1;
        } else {
          currentProvider = unquote(providerMatch[1]);
          providerIndent = indent;
        }
        continue;
      }
      if (/^models\s*:\s*$/.test(trimmed) && currentProvider) {
        inModels = true;
        modelsIndent = indent;
        modelItemIndent = -1;
        continue;
      }
    } else if (inEfforts) {
      const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed);
      if (kv) {
        const val = unquote(kv[2]);
        const level = val && val !== 'null' ? asEffort(kv[1]) ?? asEffort(val) : undefined;
        if (level && !pendingEfforts.includes(level)) {
          pendingEfforts.push(level);
        }
      }
    } else if (inNestedSubkey) {
      // Ignore nested arrays/maps like `input: [ - text, - image ]` inside a model entry
      continue;
    } else {
      const listIdMatch = /^-\s+id\s*:\s*(.+)$/.exec(trimmed);
      if (listIdMatch && (modelItemIndent < 0 || indent === modelItemIndent)) {
        flushModel();
        modelItemIndent = indent;
        pendingId = unquote(listIdMatch[1]);
        continue;
      }
      const listScalarMatch = /^-\s+([^\s:]+)\s*$/.exec(trimmed);
      if (listScalarMatch && (modelItemIndent < 0 || indent === modelItemIndent)) {
        flushModel();
        modelItemIndent = indent;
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
      if (/^reasoningEfforts\s*:\s*$/.test(trimmed) && pendingId) {
        inEfforts = true;
        effortsIndent = indent;
        continue;
      }
      if (/^[a-zA-Z0-9_-]+\s*:\s*$/.test(trimmed) && pendingId) {
        inNestedSubkey = true;
        nestedSubkeyIndent = indent;
        continue;
      }
    }
  }
  flushModel();

  if (duplicates.length) {
    logger.warn('dsh', 'Model IDs listed under more than one DSH provider; using the first (or the DSH default)', duplicates);
  }
  return [...results.values()];
}

/** Provider IDs declared in an llm-pi-ai block, for the log */
function providerNames(block: string): string[] {
  const lines = block.split(/\r?\n/);
  const start = lines.findIndex(line => /^\s*providers\s*:\s*$/.test(line));
  if (start < 0) return [];
  const indent = lines[start].search(/\S/);
  let childIndent = -1;
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const at = line.search(/\S/);
    if (at <= indent) break;
    if (childIndent < 0) childIndent = at;
    const key = /^\s*("[^"]+"|'[^']+'|[^\s"'#:][^:#]*?)\s*:\s*$/.exec(line);
    if (at === childIndent && key) names.push(key[1].replace(/^['"]|['"]$/g, ''));
  }
  return names;
}

export function discoverDshCatalog(dshHome = dshHomeDir()): {
  models: ModelInfo[];
  providers: Map<string, string>;
  llmPiAiBlock?: string;
} {
  const entries = new Map<string, DshModelEntry>();
  let llmPiAiBlock: string | undefined;

  const configFiles = [
    path.join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'),
    path.join(dshHome, 'profiles', 'web', 'cordis.patch.yml'),
    path.join(dshHome, 'profiles', 'headless', 'cordis.patch.yml'),
    path.join(dshHome, 'cordis.patch.yml'),
    path.join(dshHome, 'settings.yaml'),
  ];

  for (const file of configFiles) {
    try {
      if (!fs.existsSync(file)) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (!llmPiAiBlock) {
        llmPiAiBlock = extractLlmPiAiPatchBlock(content);
      }
      for (const entry of parseDshConfigModels(content)) {
        if (!entries.has(entry.model.id)) {
          entries.set(entry.model.id, entry);
        }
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
  return { models, providers, llmPiAiBlock };
}

export function buildDshRuntimePatchYaml(options: {
  modelId: string;
  provider?: string;
  llmPiAiBlock?: string;
}): string {
  const blocks: string[] = [
    [
      '- id: authorization',
      '  disabled: false',
      '- id: credentials',
      '  disabled: false',
      '- id: deepseek-account',
      '  disabled: false',
    ].join('\n'),
  ];

  if (options.llmPiAiBlock?.trim()) {
    blocks.push(options.llmPiAiBlock.trim());
  }

  if (options.modelId && options.modelId !== 'default') {
    const modelLines = ['- id: agent-default-model', '  config:'];
    if (options.provider) {
      modelLines.push(`    provider: ${JSON.stringify(options.provider)}`);
    }
    modelLines.push(`    model: ${JSON.stringify(options.modelId)}`);
    blocks.push(modelLines.join('\n'));
  }

  return `${blocks.join('\n')}\n`;
}

function dshContextPlugin(provider: string | undefined, customBlock: string | undefined) {
  if (provider === 'deepseek-account') return 'llm-deepseek-account';
  if (provider && customBlock && providerNames(customBlock).includes(provider)) return 'llm-pi-ai';
  return undefined;
}

function dshContextOverlay(composed: string, pluginId: string, provider: string, modelId: string, contextWindow: number): string {
  const block = extractDshEntryBlock(composed, pluginId);
  if (!block) throw new Error(t('error.member.contextWindowUnsupported'));
  const entries: unknown = load(block, { schema: dshSchema });
  const config = asRecord(asRecord(Array.isArray(entries) ? entries[0] : undefined).config);
  const route = pluginId === 'llm-pi-ai' ? asRecord(asRecord(config.providers)[provider]) : config;
  const models = Array.isArray(route.models) ? route.models : [];
  const entry = models.find(model => asRecord(model).id === modelId);
  if (entry) {
    asRecord(entry).contextWindow = contextWindow;
  } else {
    const overrides = asRecord(route.modelOverrides);
    route.modelOverrides = { ...overrides, [modelId]: { ...asRecord(overrides[modelId]), contextWindow } };
  }
  if (pluginId === 'llm-pi-ai') config.providers = { ...asRecord(config.providers), [provider]: route };
  return dump([{ id: pluginId, config }], { schema: dshSchema, noRefs: true });
}

async function applyDshContextWindow(command: HarnessCommand, patch: string, pluginId: string,
  provider: string, config: HarnessSessionConfig): Promise<string> {
  if (config.contextWindow === undefined) return patch;
  const file = path.join(tmpdir(), `parliaments-dsh-context-${randomUUID()}.yml`);
  try {
    fs.writeFileSync(file, patch, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    const composed = await runHarnessCommand(command, ['--profile', 'headless', '--patch', file, '--dump-config'], STARTUP_TIMEOUT, config.cwd);
    // A Cordis overlay replaces the entire plugin config, so start from the composed route.
    return patch + dshContextOverlay(composed, pluginId, provider, config.modelId, config.contextWindow);
  } catch {
    throw new Error(t('error.member.contextWindowUnsupported'));
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export interface DshJsonEvent {
  sessionId?: string;
  text?: string;
  thinking?: string;
  tool?: Pick<ToolActivity, 'kind' | 'text'>;
  finalText?: string;
  error?: string;
  usage?: TokenUsage;
}

export function parseDshJsonLine(line: string): DshJsonEvent | null {
  let msg: Record<string, unknown>;
  try {
    msg = asRecord(JSON.parse(line));
  } catch {
    return null;
  }

  const type = firstString(msg.type)?.toLowerCase();
  if (!type) return null;

  if (type === 'session') {
    const sessionId = firstString(msg.sessionId, msg.session_id);
    return sessionId ? { sessionId } : null;
  }

  if (type === 'text' || type === 'text_delta') {
    const text = firstString(msg.text, msg.delta, msg.content);
    return text ? { text } : null;
  }

  if (type === 'thinking' || type === 'reasoning' || type === 'thinking_delta') {
    const thinking = firstString(msg.text, msg.delta, msg.thinking);
    return thinking ? { thinking } : null;
  }

  if (type.startsWith('tool')) {
    const name = firstString(msg.toolName, msg.tool_name, msg.name, asRecord(msg.tool).name) ?? 'Tool';
    const state = firstString(msg.status, msg.state, type);
    const lower = name.toLowerCase();
    const kind: ToolActivity['kind'] =
      lower.includes('bash') || lower.includes('pwsh') || lower.includes('shell')
        ? 'cmd'
        : lower.includes('edit') || lower.includes('write') || lower.includes('patch')
          ? 'patch'
          : lower.includes('search') || lower.includes('grep') || lower.includes('web')
            ? 'search'
            : 'tool';
    return { tool: { kind, text: state ? `${name} (${state})` : name } };
  }

  if (type === 'final' || type === 'error') {
    const sessionId = firstString(msg.sessionId, msg.session_id);
    const reason = asRecord(msg.reason);
    const reasonKind = firstString(reason.kind)?.toLowerCase();
    const errObj = asRecord(reason.error ?? msg.error);
    if (type === 'error' || reasonKind === 'error' || Object.keys(errObj).length > 0) {
      const error =
        firstString(errObj.message, msg.message, typeof msg.error === 'string' ? msg.error : undefined) ??
        'DeepSeek Harness turn failed';
      return { sessionId, error };
    }
    return {
      sessionId,
      finalText: firstString(msg.text, msg.result),
      usage: readTokenUsage(msg),
    };
  }

  return null;
}

class DeepSeekSession implements HarnessAgentSession {
  readonly harnessId = 'deepseek';
  private dshSessionId?: string;
  private readonly reopened: Reopened;
  private activeChild?: ReturnType<typeof spawnHarness>;
  private activeAbort?: () => void;
  private disposed = false;

  constructor(
    private readonly command: HarnessCommand,
    private readonly config: HarnessSessionConfig,
    private readonly provider: string | undefined,
    private readonly llmPiAiBlock: string | undefined,
    private readonly runtimePatch: string,
    private readonly onDispose: () => void,
  ) {
    this.dshSessionId = config.resumeId;
    this.reopened = new Reopened(config.resumeId, () => { this.dshSessionId = undefined; });
  }

  get resumeId() {
    return this.dshSessionId;
  }

  get modelId() {
    return this.config.modelId;
  }

  get effort(): EffortLevel {
    return this.config.effort;
  }

  sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnResult> {
    return this.reopened.send(prompt, callbacks, signal, (text, watched) => this.runTurn(text, watched, signal));
  }

  private async runTurn(
    prompt: string,
    callbacks: TurnCallbacks,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    if (this.disposed) throw new Error('DeepSeek Harness session closed');
    if (this.activeChild) throw new Error('A DeepSeek Harness turn is already active');

    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };

    const patchFile = path.join(tmpdir(), `parliaments-dsh-${randomUUID()}.yml`);
    fs.writeFileSync(patchFile, this.runtimePatch, { encoding: 'utf8', mode: 0o600, flag: 'wx' });

    const args = [
      '--profile', 'headless',
      '--patch', patchFile,
      '--json',
      '--permission-mode', this.config.sandbox === 'workspace-write' ? 'workspace-write' : 'read-only',
      '--approval-policy', 'never',
    ];
    if (this.dshSessionId) {
      args.push('--session-id', this.dshSessionId);
    }
    // Pass '-' so dsh headless reads the full prompt from stdin (avoids Windows 8KB argv limit).
    args.push('-');

    logger.info('dsh', `Turn: model ${this.modelId} via ${this.provider ? `provider ${this.provider}` : 'the DSH default provider'}`, {
      profile: 'headless', customProviders: this.llmPiAiBlock ? providerNames(this.llmPiAiBlock) : [], resumed: Boolean(this.dshSessionId),
    });
    const child = spawnHarness(this.command, args, this.config.cwd);
    this.activeChild = child;

    let rawStderr = '';
    let jsonError: string | undefined;
    let settled = false;
    let aborted = false;

    const cleanupPatch = () => {
      try {
        fs.unlinkSync(patchFile);
      } catch {
        // Ignore temp file cleanup error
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

      createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
        if (settled || aborted) return;
        const event = parseDshJsonLine(line);
        if (!event) return;

        if (event.sessionId) {
          this.dshSessionId = event.sessionId;
        }
        if (event.error) {
          jsonError = event.error;
        }
        if (event.thinking) {
          result.thinking += event.thinking;
          callbacks.onThinking?.(event.thinking);
        }
        if (event.text) {
          result.text += event.text;
          callbacks.onDelta?.(event.text);
        }
        if (event.tool) {
          const activity: ToolActivity = { ...event.tool, id: randomUUID(), timestamp: Date.now() };
          result.toolEvents.push(activity);
          callbacks.onToolActivity?.(activity);
        }
        if (event.usage) result.usage = event.usage;
        if (event.finalText !== undefined && !result.text && event.finalText) {
          result.text = event.finalText;
          callbacks.onDelta?.(event.finalText);
        }
      });

      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        if (settled || aborted) return;
        rawStderr = (rawStderr + chunk).slice(-4_096);
      });

      child.on('error', (error) => finish(error));
      child.stdin.on('error', () => {
        // Process may exit early on startup error; 'close' reports the diagnostic message
      });

      child.on('close', (code, sig) => {
        if (aborted) {
          finish();
          return;
        }
        if (jsonError) {
          logger.error('dsh', `Turn failed: model ${this.modelId}, provider ${this.provider ?? '(DSH default)'}`, {
            error: jsonError, stderr: rawStderr.trim().slice(-1500) || undefined,
          });
          finish(new Error(jsonError));
          return;
        }
        if (code === 0) {
          result.text = result.text.trim();
          finish();
          return;
        }
        const detail = rawStderr.trim();
        logger.error('dsh', `DeepSeek Harness exited (${sig ?? code}): model ${this.modelId}, provider ${this.provider ?? '(DSH default)'}`, detail.slice(-1500) || undefined);
        finish(
          new Error(
            `DeepSeek Harness exited (${sig ?? code})${detail ? `\n${detail}` : ''}`,
          ),
        );
      });

      const fullPrompt =
        !this.dshSessionId && this.config.systemInstructions.trim()
          ? `${this.config.systemInstructions.trim()}\n\n${prompt}`
          : prompt;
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
  readonly authPerModel = true;
  readonly id = 'deepseek';
  readonly name = 'DeepSeek Harness';
  readonly shortName = 'DeepSeek';
  private binary?: Promise<string | undefined>;
  private readonly sessions = new Set<DeepSeekSession>();
  private modelProviders = new Map<string, string>();
  private llmPiAiBlock?: string;

  constructor(private readonly managed?: ManagedHarnessLookup) {}

  private findBinary(timeout = STARTUP_TIMEOUT, refresh = false): Promise<string | undefined> {
    const installation = this.managed?.();
    if (installation) return Promise.resolve(installation.binaryPath);
    if (refresh || !this.binary) this.binary = findDsh(timeout);
    return this.binary;
  }

  async probe(options?: { forceRefresh?: boolean; timeoutMs?: number }): Promise<HarnessStatus> {
    const timeout = options?.timeoutMs ?? STARTUP_TIMEOUT;
    const binaryPath = await this.findBinary(timeout, options?.forceRefresh);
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

    const cmd = dshCommand(binaryPath, this.managed?.()?.nodePath);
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
    this.llmPiAiBlock = catalog.llmPiAiBlock;
    return {
      ...base,
      version,
      availability: 'ready',
      extensionsAvailable: listDshExtensions().filter(extension => !extension.enabled).length,
      models: catalog.models.map(model => dshContextPlugin(catalog.providers.get(model.id), catalog.llmPiAiBlock)
        ? { ...model, contextWindow: { minimum: 1 } }
        : model),
    };
  }

  createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    return this.openSession(config, command => command);
  }

  private async openSession(config: HarnessSessionConfig, prepare: (command: HarnessCommand) => HarnessCommand): Promise<HarnessAgentSession> {
    const binary = await this.findBinary();
    if (!binary) throw new Error('DeepSeek Harness (dsh) executable not found');
    if (this.modelProviders.size === 0) {
      const catalog = discoverDshCatalog();
      this.modelProviders = catalog.providers;
      this.llmPiAiBlock = catalog.llmPiAiBlock;
    }
    let provider = this.modelProviders.get(config.modelId);
    if (!provider && config.modelId && config.modelId !== 'default') {
      // The DSH config may have changed since the last probe (a provider added in DSH Desktop)
      const catalog = discoverDshCatalog();
      this.modelProviders = catalog.providers;
      this.llmPiAiBlock = catalog.llmPiAiBlock;
      const model = findModel(catalog.models, config.modelId);
      if (model && model.id !== config.modelId) config = { ...config, modelId: model.id };
      provider = catalog.providers.get(config.modelId);
      if (!provider && !model) {
        // Without a provider DSH would send the model to its default account, which then answers with a
        // misleading "model not activated" error: say what is actually wrong instead.
        logger.error('dsh', `Model ${config.modelId} is not configured in DeepSeek Harness`, { configDir: dshHomeDir() });
        throw new Error(t('error.dsh.unknownModel', { model: config.modelId }));
      }
    }
    const command = prepare(dshCommand(binary, this.managed?.()?.nodePath));
    let runtimePatch = buildDshRuntimePatchYaml({ modelId: config.modelId, provider, llmPiAiBlock: this.llmPiAiBlock }) + dshSkillPatch();
    if (config.contextWindow !== undefined) {
      const pluginId = dshContextPlugin(provider, this.llmPiAiBlock);
      if (!provider || !pluginId) throw new Error(t('error.member.contextWindowUnsupported'));
      runtimePatch = await applyDshContextWindow(command, runtimePatch, pluginId, provider, config);
    }
    const session = new DeepSeekSession(
      command,
      config,
      provider,
      this.llmPiAiBlock,
      runtimePatch,
      () => this.sessions.delete(session),
    );
    this.sessions.add(session);
    return session;
  }

  async listExtensions(): Promise<EngineExtension[]> {
    return listDshExtensions();
  }

  async applyExtensions(selection: EngineExtensionSelection): Promise<void> {
    const binary = await this.findBinary();
    if (!binary) throw new Error(installHint());
    await applyDshExtensions(dshCommand(binary, this.managed?.()?.nodePath), selection);
  }

  async checkAuth(target: HarnessAuthTarget): Promise<HarnessAuthResult> {
    if (!await this.findBinary(STARTUP_TIMEOUT, true)) return 'missing';
    return checkCredentialTurn(target, config => this.openSession(config, withoutMemoryPlugins));
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((session) => session.dispose()));
  }
}
