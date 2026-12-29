import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { HarnessAuthResult } from '../../shared/harness-install';
import { t } from '../../shared/i18n';
import type { ChatAttachment, EffortLevel, HarnessStatus, ToolActivity } from '../../shared/types';
import { logger } from '../logger';
import { checkCredentialTurn, withoutMemoryPlugins } from './auth-check';
import { asRecord, existingExecutable, findOnPath, firstString, runHarnessCommand, type HarnessCommand } from './codex-adapter';
import { harnessCommandFor, type ManagedHarnessLookup } from './harness-distributions';
import { runOneShotTurn, scriptBehindShim, sessionIdOf } from './oneshot-turn';
import { Reopened } from './reopened';
import type { HarnessAdapter, HarnessAgentSession, HarnessAuthTarget, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';

/**
 * ZCode (Zhipu / Z.ai). Its official CLI lives in the open-source ZCode repo (apps/zcode-cli) and ships no Windows
 * package, so the app finds an existing install rather than installing one. Documented headless use:
 * `zcode --prompt <text> --output-format stream-json --cwd <dir> --mode <plan|build|edit|yolo>`, `--resume <id>`;
 * the model comes from ZCode's own provider config (`--model` is not supported). Only the final `result` event of
 * stream-json is documented, so other events are read loosely and unknown ones are logged.
 */

/** Longer prompts go in a file: --prompt is an argument, and Windows command lines are limited */
const ARGUMENT_PROMPT_LIMIT = 6_000;
// Without a sign-in (or a provider in provider_config.json) ZCode has no model: "Select a model before sending a message"
const LOGIN_REQUIRED = /not (?:logged|signed) in|please (?:log|sign) in|zcode login|unauthori[sz]ed|\b401\b|authenticat|api key|select a model/i;

/** The CLI's own `Error: ...` lines from stderr, without trace IDs; the rest is progress chatter */
export function zcodeErrorLines(stderr: string): string | undefined {
  const lines = stderr.split(/\r?\n/).map(line => line.match(/^\s*Error:\s*(.+)$/)?.[1]?.replace(/\s*\(traceId: [^)]*\)\s*$/, '').trim())
    .filter((line): line is string => Boolean(line));
  return lines.length ? lines.join('\n') : undefined;
}

const installHint = () => t('harness.zcode.installHint');
const loginHint = () => t('harness.zcode.loginHint');

interface ZCodeCli {
  binaryPath: string;
  command: HarnessCommand;
}

function nodeCommand(script: string): ZCodeCli {
  const node = findOnPath('node') ??
    (process.env.ProgramFiles ? existingExecutable(path.join(process.env.ProgramFiles, 'nodejs', 'node.exe')) : undefined);
  if (!node) throw new Error(t('error.zcode.nodeMissing'));
  return { binaryPath: script, command: { file: node, args: [script] } };
}

function resolveCli(file: string): ZCodeCli {
  if (/\.(?:cmd|bat)$/i.test(file)) {
    const script = scriptBehindShim(file, name => readFileSync(name, 'utf8'));
    if (!script || !existingExecutable(script)) throw new Error(t('error.zcode.launcherUnresolved'));
    return nodeCommand(script);
  }
  if (/\.[cm]?js$/i.test(file)) return nodeCommand(file);
  return { binaryPath: file, command: { file, args: [] } };
}

/** The runtime the official install script unpacks into ~/.zcode/runtime (a zcode.cjs entry or a SEA executable) */
function findInRuntime(root: string, depth = 4): string | undefined {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const file = entries.find(entry => entry.isFile() && /^zcode(?:\.c?js|\.exe)?$/i.test(entry.name) && !(process.platform === 'win32' && entry.name === 'zcode'));
  if (file) return path.join(root, file.name);
  if (depth <= 0) return undefined;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue;
    const found = findInRuntime(path.join(root, entry.name), depth - 1);
    if (found) return found;
  }
  return undefined;
}

function findZCode(): ZCodeCli | undefined {
  const configured = process.env.ZCODE_BINARY_PATH?.trim();
  if (configured) {
    const file = existingExecutable(configured) ?? findOnPath(configured, true);
    if (!file) throw new Error(t('error.zcode.binaryPathMissing'));
    return resolveCli(file);
  }
  const onPath = findOnPath('zcode', true);
  if (onPath) return resolveCli(onPath);
  const home = homedir();
  const local = process.platform === 'win32' ? undefined : existingExecutable(path.join(home, '.local', 'bin', 'zcode'));
  if (local) return resolveCli(local);
  const runtime = findInRuntime(path.join(home, '.zcode', 'runtime'));
  return runtime ? resolveCli(runtime) : undefined;
}

function readProviderConfig(env: NodeJS.ProcessEnv) {
  const home = env.ZCODE_DATA_BASE_DIR?.trim() || homedir();
  const file = env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE?.trim() || path.join(home, '.zcode', 'v2', 'provider_config.json');
  try {
    const json = asRecord(JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')));
    const config = asRecord(json.config);
    const selection = asRecord(config.defaultModelSelection);
    return { json, config, modelId: firstString(selection.modelId), providerId: firstString(selection.providerId) };
  } catch {
    return undefined;
  }
}

function contextWindowConfig(env: NodeJS.ProcessEnv, contextWindow: number): string {
  const provider = readProviderConfig(env);
  if (!provider?.providerId || !provider.modelId) throw new Error(t('error.member.contextWindowUnsupported'));
  const { json, config, providerId, modelId } = provider;
  const rules = asRecord(config.modelConfigRules);
  const manual = Array.isArray(rules.manualProviderModelRules) ? rules.manualProviderModelRules : [];
  const smart = Array.isArray(rules.providerModelRules) ? rules.providerModelRules : [];
  const matches = (entry: unknown) => asRecord(entry).providerId === providerId && asRecord(entry).modelId === modelId;
  const target = asRecord(manual.find(matches) ?? smart.find(matches) ?? { providerId, modelId });
  if (!manual.includes(target) && !smart.includes(target)) smart.push(target);
  const modelConfig = asRecord(target.config);
  target.config = { ...modelConfig, properties: { ...asRecord(modelConfig.properties), contextWindow } };
  config.modelConfigRules = { ...rules, providerModelRules: smart, manualProviderModelRules: manual };
  return JSON.stringify(json);
}

export interface ZCodeEvent {
  type?: string;
  sessionId?: string;
  text?: string;
  thinking?: string;
  tool?: string;
  /** What the tool works on (command, file, pattern) */
  toolDetail?: string;
  /** The final reply, from the `result` event */
  final?: string;
  done?: boolean;
  error?: string;
  /** A recognised event with nothing to show */
  known?: boolean;
}

/**
 * One line of `--output-format stream-json`. Each session event is a protocol envelope
 * `{type, sessionId, turnId, payload}` (zcode-cli bootstrap/zcode-protocol/session-mapper.ts), and the stream
 * ends with `{type: "result", sessionId, response, usage}` (cli/src/prompt-command.ts).
 */
export function parseZCodeLine(line: string): ZCodeEvent | null {
  let raw: Record<string, unknown>;
  try {
    raw = asRecord(JSON.parse(line));
  } catch {
    return null;
  }
  const payload = asRecord(raw.payload);
  const type = firstString(raw.type)?.trim();
  const event: ZCodeEvent = { type, sessionId: sessionIdOf(raw) };
  const errorText = (value: unknown) => {
    const error = asRecord(value);
    return firstString(error.message, error.detail, value);
  };

  switch (type) {
    case 'result':
      return { ...event, done: true, final: firstString(raw.response) ?? '' };
    case 'model.streaming': {
      const delta = typeof payload.delta === 'string' ? payload.delta : '';
      if (!delta) return { ...event, known: true };
      if (payload.kind === 'reasoning_delta') return { ...event, thinking: delta };
      if (payload.kind === undefined || payload.kind === 'text_delta') return { ...event, text: delta };
      return { ...event, known: true };
    }
    case 'tool.updated':
      // "scheduled" carries the tool's name and input; the later started/progress/result updates repeat the call
      if (payload.kind === 'scheduled') {
        const name = firstString(payload.toolName) ?? 'Tool';
        return { ...event, tool: name, toolDetail: toolSummary(payload.input) };
      }
      return { ...event, known: true };
    case 'turn.failed':
      return { ...event, error: errorText(payload.error) ?? 'ZCode turn failed' };
    case 'error':
      return { ...event, error: errorText(raw.error) ?? errorText(raw.message) ?? 'ZCode error', done: true };
    default:
      return { ...event, known: type !== undefined && KNOWN_EVENT_TYPES.has(type) };
  }
}

/** Envelope types that carry nothing a seat shows */
const KNOWN_EVENT_TYPES = new Set([
  'session.created', 'session.resumed', 'session.titleUpdated', 'session.closed', 'session.updated',
  'turn.started', 'turn.completed', 'turn.steerQueued', 'turn.steerDrained', 'message.upserted',
  'permission.requested', 'permission.resolved', 'checkpoint.created', 'rewind.triggered', 'streamRecovery.updated',
]);

/** A short label for a tool call's input: the command, file or pattern it works on */
function toolSummary(input: unknown): string | undefined {
  const record = asRecord(input);
  const value = firstString(record.command, record.file_path, record.filePath, record.path, record.pattern, record.query, record.url, record.description);
  if (!value) return undefined;
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

const toolKind = (name: string): ToolActivity['kind'] =>
  /bash|shell|exec|command/i.test(name) ? 'cmd' : /edit|write|patch/i.test(name) ? 'patch' : /search|grep|glob|fetch/i.test(name) ? 'search' : 'tool';

function withLoginHint(message: string): string {
  return LOGIN_REQUIRED.test(message) ? `${message}\n${loginHint()}` : message;
}

export class ZCodeSession implements HarnessAgentSession {
  readonly harnessId = 'zcode' as const;
  private sessionId?: string;
  private readonly reopened: Reopened;
  private stop?: () => Promise<void>;
  private disposed = false;
  private providerConfig?: string;
  private readonly unknownTypes = new Set<string>();

  constructor(
    private readonly command: HarnessCommand,
    private readonly config: HarnessSessionConfig,
    private readonly onDispose: () => void,
  ) {
    this.sessionId = config.resumeId;
    this.reopened = new Reopened(config.resumeId, () => { this.sessionId = undefined; });
  }

  get resumeId() {
    return this.sessionId;
  }

  get modelId() {
    return this.config.modelId;
  }

  get effort(): EffortLevel {
    return this.config.effort;
  }

  /** The command line for one turn, and the prompt file to delete afterwards (exported for tests) */
  argsFor(prompt: string, attachments: ChatAttachment[] = []): { args: string[]; promptFile?: string } {
    // No system-prompt flag is documented: the instructions open the first prompt of the session
    const text = !this.sessionId && this.config.systemInstructions.trim() ? `${this.config.systemInstructions.trim()}\n\n${prompt}` : prompt;
    const args: string[] = [];
    let promptFile: string | undefined;
    if (text.length > ARGUMENT_PROMPT_LIMIT) {
      promptFile = path.join(tmpdir(), `parliaments-zcode-${randomUUID()}.md`);
      writeFileSync(promptFile, text, 'utf8');
      args.push('--prompt', `Your complete task is in the attached file ${promptFile}. Read all of it and follow it exactly, then reply here.`,
        '--attach', promptFile);
    } else {
      args.push('--prompt', text);
    }
    // --prompt defaults to yolo (auto-approve everything): read-only seats plan, writers may edit. There is no flag to
    // allow single tools: guarded runs commands too, but refuses dangerous ones (rm -rf, a forced push) with nobody to ask.
    const writer = this.config.allowCommands ? 'guarded' : 'edit';
    args.push('--output-format', 'stream-json', '--cwd', this.config.cwd,
      '--mode', this.config.sandbox === 'workspace-write' ? writer : 'plan');
    if (this.sessionId) args.push('--resume', this.sessionId);
    for (const attachment of attachments) if (attachment.path) args.push('--attach', attachment.path);
    return { args, promptFile };
  }

  sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal, attachments: ChatAttachment[] = []): Promise<TurnResult> {
    return this.reopened.send(prompt, callbacks, signal, (text, watched) => this.runTurn(text, watched, signal, attachments));
  }

  private async runTurn(prompt: string, callbacks: TurnCallbacks, signal?: AbortSignal, attachments: ChatAttachment[] = []): Promise<TurnResult> {
    if (this.disposed) throw new Error('ZCode session closed');
    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    let final: string | undefined;
    let done = false;
    let error: string | undefined;
    let providerDir: string | undefined;
    const { args, promptFile } = this.argsFor(prompt, attachments);
    try {
      let command = this.command;
      if (this.config.contextWindow !== undefined) {
        const env = command.env ?? process.env;
        this.providerConfig ??= contextWindowConfig(env, this.config.contextWindow);
        providerDir = mkdtempSync(path.join(tmpdir(), 'parliaments-zcode-provider-'));
        const file = path.join(providerDir, 'provider_config.json');
        writeFileSync(file, this.providerConfig, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        command = { ...command, env: { ...env, ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: file } };
      }
      const outcome = await runOneShotTurn({
        command, args, cwd: this.config.cwd, signal,
        onSpawn: stop => { this.stop = stop; },
        onLine: line => {
          callbacks.onActivity?.();
          const event = parseZCodeLine(line);
          if (!event) return;
          this.sessionId = event.sessionId ?? this.sessionId;
          if (event.text) {
            result.text += event.text;
            callbacks.onDelta?.(event.text);
          } else if (event.thinking) {
            result.thinking += event.thinking;
            callbacks.onThinking?.(event.thinking);
          } else if (event.tool) {
            const text = event.toolDetail ? `${event.tool}: ${event.toolDetail}` : event.tool;
            const activity: ToolActivity = { id: randomUUID(), kind: toolKind(event.tool), text, timestamp: Date.now() };
            result.toolEvents.push(activity);
            callbacks.onToolActivity?.(activity);
          } else if (!event.done && !event.known && !event.error && event.type && this.unknownTypes.size < 30 && !this.unknownTypes.has(event.type)) {
            this.unknownTypes.add(event.type);
            logger.info('zcode', `Unrecognised stream-json event type "${event.type}"`, line.slice(0, 400));
          }
          if (event.error) error = event.error;
          if (event.final !== undefined) final = event.final;
          if (event.done) done = true;
        },
      });
      this.stop = undefined;
      if (outcome.aborted) return { ...result, aborted: true };
      if (error) throw new Error(withLoginHint(error));
      if (!done && outcome.code !== 0) {
        logger.error('zcode', `ZCode exited (${outcome.signal ?? outcome.code}) without a result`, outcome.stderr || undefined);
        const reason = zcodeErrorLines(outcome.stderr) ?? outcome.stderr;
        throw new Error(withLoginHint(`ZCode exited (${outcome.signal ?? outcome.code})${reason ? `\n${reason}` : ''}`));
      }
      if (final?.trim()) {
        if (!result.text) callbacks.onDelta?.(final);
        result.text = final;
      }
      return result;
    } finally {
      if (providerDir) rmSync(providerDir, { recursive: true, force: true });
      if (promptFile) rmSync(promptFile, { force: true });
    }
  }

  async interrupt(): Promise<void> {
    await this.stop?.();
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

export class ZCodeAdapter implements HarnessAdapter {
  readonly id = 'zcode';
  readonly name = 'ZCode';
  readonly shortName = 'ZCode';
  private readonly sessions = new Set<ZCodeSession>();

  /** The app's managed install (built from zai-org/ZCode, from this app's releases) wins over one on PATH */
  constructor(private readonly managed?: ManagedHarnessLookup) {}

  private findCli(): ZCodeCli | undefined {
    const installation = this.managed?.();
    return installation ? { binaryPath: installation.binaryPath, command: harnessCommandFor(installation) } : findZCode();
  }

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const base = { id: this.id, name: this.name, shortName: this.shortName, checkedAt: Date.now() } as const;
    let cli: ZCodeCli | undefined;
    try {
      cli = this.findCli();
      if (!cli) return { ...base, availability: 'missing', installHint: installHint(), models: [] };
      const version = (await runHarnessCommand(cli.command, ['--version'], options?.timeoutMs ?? 15_000)).trim().split(/\r?\n/)[0];
      const provider = readProviderConfig(cli.command.env ?? process.env);
      return {
        ...base, availability: 'ready', binaryPath: cli.binaryPath, version,
        // The CLI takes no --model: seats use whatever ZCode is configured with
        models: [{ id: 'default', displayName: provider?.modelId ?? t('harness.zcode.defaultModel'), efforts: ['medium'], defaultEffort: 'medium' }],
        contextWindow: provider?.providerId && provider.modelId ? { minimum: 1 } : undefined,
        description: t('harness.zcode.description', { loginHint: loginHint() }),
      };
    } catch (error) {
      return {
        ...base, availability: 'error', binaryPath: cli?.binaryPath,
        error: error instanceof Error ? error.message : String(error), installHint: installHint(), models: [],
      };
    }
  }

  async checkAuth(target: HarnessAuthTarget): Promise<HarnessAuthResult> {
    const cli = this.findCli();
    if (!cli) return 'missing';
    const result = await checkCredentialTurn(target, config => new ZCodeSession(withoutMemoryPlugins(cli.command), config, () => {}));
    // ZCode's "no model" error means nobody signed in: the shared check doesn't know that wording
    return typeof result === 'object' && result.status === 'unverified' && LOGIN_REQUIRED.test(result.detail ?? '')
      ? { ...result, status: 'login-required' }
      : result;
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const cli = this.findCli();
    if (!cli) throw new Error(installHint());
    const session = new ZCodeSession(cli.command, config, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map(session => session.dispose()));
  }
}
