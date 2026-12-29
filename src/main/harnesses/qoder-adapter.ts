import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { HarnessAuthResult } from '../../shared/harness-install';
import { t } from '../../shared/i18n';
import type { ChatAttachment, EffortLevel, HarnessStatus, ModelInfo } from '../../shared/types';
import { logger } from '../logger';
import { checkCredentialTurn, withoutMemoryPlugins } from './auth-check';
import { asRecord, existingExecutable, findOnPath, runHarnessCommand, type HarnessCommand } from './codex-adapter';
import { harnessCommandFor, type ManagedHarnessLookup } from './harness-distributions';
import { runOneShotTurn, scriptBehindShim, sessionIdOf } from './oneshot-turn';
import { applyStreamJsonEvent, newStreamJsonAccumulator, parseStreamJsonLine } from './stream-json-session';
import { Reopened } from './reopened';
import { readQoderQuota } from './quota';
import type { EngineQuota } from '../../shared/quota';
import type { HarnessAdapter, HarnessAgentSession, HarnessAuthTarget, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';

/**
 * Qoder ships as two separate products with separate accounts: the international one (qoder.com) and
 * Qoder CN (qoder.cn, formerly Tongyi Lingma) for mainland-China accounts. Same CLI and flags, different
 * command, npm package, token variable and config folder.
 */
export interface QoderEdition {
  id: 'qoder' | 'qodercn';
  /** Localised: "Qoder国际版" / "Qoder中国版" in Chinese, Qoder / Qoder CN in English */
  readonly name: string;
  /** Commands to look for on PATH, preferred first */
  commands: string[];
  /** The npm package's CLI bundle, under an npm prefix (its dispatcher bin opens the IDE for path-like arguments) */
  npmBundle: string[];
  dispatcher: RegExp;
  binaryEnv: string;
  configDir: string;
}

export const QODER_EDITIONS: Record<QoderEdition['id'], QoderEdition> = {
  qoder: {
    id: 'qoder', get name() { return t('harness.qoder.name'); }, commands: ['qodercli', 'qoder'],
    npmBundle: ['node_modules', '@qoder-ai', 'qodercli', 'bundle', 'qodercli.js'],
    dispatcher: /qoder-npm-dispatcher\.cjs$/i, binaryEnv: 'QODER_BINARY_PATH', configDir: '.qoder',
  },
  qodercn: {
    id: 'qodercn', get name() { return t('harness.qodercn.name'); }, commands: ['qoderclicn', 'qodercn'],
    npmBundle: ['node_modules', '@qodercn-ai', 'qoderclicn', 'bundle', 'qoderclicn.js'],
    dispatcher: /qodercn-npm-dispatcher\.cjs$/i, binaryEnv: 'QODERCN_BINARY_PATH', configDir: '.qoder-cn',
  },
};
/** Model tiers the docs give as --model examples, used when `--list-models` cannot be read */
const FALLBACK_MODELS = ['auto', 'performance', 'lite'];
const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh'];
const LOGIN_REQUIRED = /not (?:logged|signed) in|please (?:log|sign) in|\/login|unauthori[sz]ed|\b401\b|authenticat|access token/i;

const installHint = (edition: QoderEdition) => t(edition.id === 'qoder' ? 'harness.qoder.installHint' : 'harness.qodercn.installHint');
const loginHint = (edition: QoderEdition) => t(edition.id === 'qoder' ? 'harness.qoder.loginHint' : 'harness.qodercn.loginHint');

interface QoderCli {
  binaryPath: string;
  command: HarnessCommand;
}

function nodeCommand(script: string, edition: QoderEdition): QoderCli {
  const node = findOnPath('node') ??
    (process.env.ProgramFiles ? existingExecutable(path.join(process.env.ProgramFiles, 'nodejs', 'node.exe')) : undefined);
  if (!node) throw new Error(t('error.qoder.nodeMissing', { name: edition.name }));
  return { binaryPath: script, command: { file: node, args: [script] } };
}

function resolveCli(file: string, edition: QoderEdition): QoderCli {
  if (/\.(?:cmd|bat)$/i.test(file)) {
    const bundle = existingExecutable(path.join(path.dirname(file), ...edition.npmBundle));
    const script = bundle ?? scriptBehindShim(file, name => readFileSync(name, 'utf8'))
      ?.replace(edition.dispatcher, edition.npmBundle[edition.npmBundle.length - 1]);
    if (!script || !existingExecutable(script)) throw new Error(t('error.qoder.launcherUnresolved', { name: edition.name, env: edition.binaryEnv }));
    return nodeCommand(script, edition);
  }
  if (/\.[cm]?js$/i.test(file)) return nodeCommand(file, edition);
  return { binaryPath: file, command: { file, args: [] } };
}

/** The standalone installer's executable, the npm install, or whatever the edition's *_BINARY_PATH names */
function findQoder(edition: QoderEdition): QoderCli | undefined {
  const configured = process.env[edition.binaryEnv]?.trim();
  if (configured) {
    const file = existingExecutable(configured) ?? findOnPath(configured, true);
    if (!file) throw new Error(t('error.qoder.binaryPathMissing', { env: edition.binaryEnv }));
    return resolveCli(file, edition);
  }
  for (const name of edition.commands) {
    const file = findOnPath(name, true);
    if (file) return resolveCli(file, edition);
  }
  const home = homedir();
  const command = edition.commands[edition.commands.length - 1];
  const candidates = process.platform === 'win32'
    ? [
      process.env.APPDATA && path.join(process.env.APPDATA, 'npm', ...edition.npmBundle),
      path.join(home, edition.configDir, 'bin', `${command}.exe`),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', command, `${command}.exe`),
    ]
    : [path.join(home, '.local', 'bin', command), path.join(home, edition.configDir, 'bin', command)];
  const found = candidates.map(file => existingExecutable(file || undefined)).find(Boolean);
  return found ? resolveCli(found, edition) : undefined;
}

/**
 * `qoder --list-models` prints a `MODEL` header, then one model per line: `Display name (key)`, or the key alone when
 * the two are the same. `--model` takes the key (or the display name, which it also matches); a key longer than 40
 * characters is shortened with "…", so the display name stands in for it.
 */
export function parseQoderModels(output: string): Array<Pick<ModelInfo, 'id' | 'displayName'>> {
  const models: Array<Pick<ModelInfo, 'id' | 'displayName'>> = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^models?:?$/i.test(line)) continue;
    const named = /^(.+?)\s+\(([^()\s]+)\)$/.exec(line);
    // A line with spaces and no "(key)" is a message, not a model
    if (!named && /\s/.test(line)) continue;
    const displayName = named ? named[1].trim() : line;
    const key = named?.[2];
    const id = key && !key.endsWith('…') ? key : displayName;
    if (!models.some(model => model.id === id)) models.push({ id, displayName });
  }
  return models.slice(0, 60);
}

function withLoginHint(message: string, edition: QoderEdition): string {
  return LOGIN_REQUIRED.test(message) ? `${message}\n${loginHint(edition)}` : message;
}

/**
 * One `qoder -p` process per turn, with the prompt on stdin and Claude-Code-style stream-json on stdout;
 * later turns resume the CLI's own session by ID.
 */
export class QoderSession implements HarnessAgentSession {
  readonly harnessId: QoderEdition['id'];
  private sessionId?: string;
  private readonly reopened: Reopened;
  private stop?: () => Promise<void>;
  private disposed = false;

  constructor(
    private readonly command: HarnessCommand,
    private readonly config: HarnessSessionConfig,
    private readonly onDispose: () => void,
    private readonly edition: QoderEdition = QODER_EDITIONS.qoder,
  ) {
    this.harnessId = edition.id;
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

  /** The command line for one turn (exported for tests) */
  argsFor(attachments: ChatAttachment[] = []): string[] {
    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--model', this.config.modelId || 'auto',
      '--reasoning-effort', this.config.effort,
      // Headless runs deny anything that would ask: read-only seats keep the default rules, writers may edit files
      '--permission-mode', this.config.sandbox === 'workspace-write' ? 'accept_edits' : 'default',
      // Edits only: commands, and reading outside the working folder, have to be allowed by tool, with the flag repeated for each
      ...[
        ...(this.config.allowCommands && this.config.sandbox === 'workspace-write' ? ['Bash', 'PowerShell'] : []),
        ...(this.config.readableDir ? ['Read', 'Glob', 'Grep'] : []),
      ].flatMap(tool => ['--allowed-tools', tool]),
      '--cwd', this.config.cwd,
    ];
    if (this.config.contextWindow !== undefined) args.push('--context-window', String(this.config.contextWindow));
    if (this.config.systemInstructions.trim()) args.push('--append-system-prompt', this.config.systemInstructions);
    if (this.sessionId) args.push('--resume', this.sessionId);
    for (const attachment of attachments) if (attachment.path) args.push('--attachment', attachment.path);
    return args;
  }

  sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal, attachments: ChatAttachment[] = []): Promise<TurnResult> {
    return this.reopened.send(prompt, callbacks, signal, (text, watched) => this.runTurn(text, watched, signal, attachments));
  }

  private async runTurn(prompt: string, callbacks: TurnCallbacks, signal?: AbortSignal, attachments: ChatAttachment[] = []): Promise<TurnResult> {
    if (this.disposed) throw new Error(`${this.edition.name} session closed`);
    const turn = newStreamJsonAccumulator();
    let done = false;
    let error: string | undefined;
    const outcome = await runOneShotTurn({
      command: this.command,
      args: this.argsFor(attachments),
      cwd: this.config.cwd,
      stdin: prompt,
      signal,
      onSpawn: stop => { this.stop = stop; },
      onLine: line => {
        callbacks.onActivity?.();
        let raw: Record<string, unknown> = {};
        try {
          raw = asRecord(JSON.parse(line));
        } catch {
          return;
        }
        this.sessionId = sessionIdOf(raw) ?? this.sessionId;
        const event = parseStreamJsonLine(line, this.edition.name);
        if (!event) return;
        if (event.error) {
          error = event.error;
          done = true;
          return;
        }
        if (applyStreamJsonEvent(turn, event, callbacks)) done = true;
      },
    });
    this.stop = undefined;
    if (outcome.aborted) return { ...turn.result, aborted: true };
    if (error) throw new Error(withLoginHint(error, this.edition));
    if (!done && outcome.code !== 0) {
      const detail = outcome.stderr ? `\n${outcome.stderr}` : '';
      logger.error(this.edition.id, `${this.edition.name} exited (${outcome.signal ?? outcome.code}) without a result`, outcome.stderr || undefined);
      throw new Error(withLoginHint(`${this.edition.name} exited (${outcome.signal ?? outcome.code})${detail}`, this.edition));
    }
    return turn.result;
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

export class QoderAdapter implements HarnessAdapter {
  readonly id: QoderEdition['id'];
  private readonly sessions = new Set<QoderSession>();

  constructor(private readonly managed?: ManagedHarnessLookup, private readonly edition: QoderEdition = QODER_EDITIONS.qoder) {
    this.id = edition.id;
  }

  get name() { return this.edition.name; }
  get shortName() { return this.edition.name; }

  private findCli(): QoderCli | undefined {
    const installation = this.managed?.();
    return installation ? { binaryPath: installation.binaryPath, command: harnessCommandFor(installation) } : findQoder(this.edition);
  }

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const base = { id: this.id, name: this.name, shortName: this.shortName, checkedAt: Date.now() } as const;
    let cli: QoderCli | undefined;
    try {
      cli = this.findCli();
      if (!cli) return { ...base, availability: 'missing', installHint: installHint(this.edition), models: [] };
      const timeout = options?.timeoutMs ?? 15_000;
      const [versionOutput, help] = await Promise.all([
        runHarnessCommand(cli.command, ['--version'], timeout),
        runHarnessCommand(cli.command, ['--help'], timeout).catch(() => ''),
      ]);
      const version = versionOutput.trim().split(/\r?\n/)[0];
      let listed: Array<Pick<ModelInfo, 'id' | 'displayName'>> = [];
      try {
        listed = parseQoderModels(await runHarnessCommand(cli.command, ['--list-models'], timeout));
      } catch (error) {
        // Most often not signed in yet: the full list appears once the engine is refreshed after login
        logger.warn(this.edition.id, 'Could not list models; offering the documented tiers', error);
      }
      const models: ModelInfo[] = (listed.length ? listed : FALLBACK_MODELS.map(id => ({ id, displayName: id }))).map(model => ({
        ...model, efforts: EFFORTS, defaultEffort: 'medium',
      }));
      return {
        ...base, availability: 'ready', binaryPath: cli.binaryPath, version, models,
        contextWindow: /^\s+--context-window\b/m.test(help) ? { minimum: 1 } : undefined,
        description: t('harness.qoder.description', { name: this.edition.name, loginHint: loginHint(this.edition) }),
      };
    } catch (error) {
      return {
        ...base, availability: 'error', binaryPath: cli?.binaryPath,
        error: error instanceof Error ? error.message : String(error), installHint: installHint(this.edition), models: [],
      };
    }
  }

  async checkAuth(target: HarnessAuthTarget): Promise<HarnessAuthResult> {
    const cli = this.findCli();
    if (!cli) return 'missing';
    return checkCredentialTurn(target, config => new QoderSession(withoutMemoryPlugins(cli.command), config, () => {}, this.edition));
  }

  async readQuota(): Promise<EngineQuota | undefined> {
    const cli = this.findCli();
    return cli ? readQoderQuota(withoutMemoryPlugins(cli.command)) : undefined;
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const cli = this.findCli();
    if (!cli) throw new Error(installHint(this.edition));
    const session = new QoderSession(cli.command, config, () => this.sessions.delete(session), this.edition);
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map(session => session.dispose()));
  }
}
