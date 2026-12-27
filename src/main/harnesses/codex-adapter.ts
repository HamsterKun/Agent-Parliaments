import { readTokenUsage, usageSince, type TokenUsage } from '../../shared/usage';
import { execFile, spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { ChatAttachment, EffortLevel, HarnessStatus, ModelInfo, SandboxMode, ToolActivity } from '../../shared/types';
import type { HarnessAdapter, HarnessAgentSession, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';
import type { ManagedHarnessLookup } from './harness-distributions';
import type { HarnessAuthStatus } from '../../shared/harness-install';
import { AUTH_TIMEOUT_MS } from './auth-check';
import { parseCodexQuota, QuotaError } from './quota';
import type { EngineQuota } from '../../shared/quota';
import { logger } from '../logger';

const runFile = promisify(execFile);
const STARTUP_TIMEOUT = 15_000;
// An absolute safety cap only: the orchestrator ends turns that finish without saying so or go quiet much sooner.
const TURN_TIMEOUT = 30 * 60_000;
const childClosures = new WeakMap<ChildProcess, Promise<void>>();

export interface HarnessCommand {
  file: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** file is cmd.exe and args a .cmd/.bat launcher (and its arguments) for it to run */
  cmdShim?: boolean;
}

/** Windows runs a .cmd or .bat launcher only through cmd.exe */
export function cmdShimCommand(launcher: string): HarnessCommand {
  return { file: process.env.ComSpec || 'cmd.exe', args: [launcher], cmdShim: true };
}

/** One argument quoted the way Node quotes it on Windows (libuv's quote_cmd_arg) */
export function quoteWindowsArg(arg: string): string {
  if (!arg) return '""';
  if (!/[\s"]/.test(arg)) return arg;
  if (!/["\\]/.test(arg)) return `"${arg}"`;
  let quoted = '"';
  let slashes = 0;
  for (const char of arg) {
    if (char === '\\') {
      slashes++;
      continue;
    }
    quoted += '\\'.repeat(char === '"' ? slashes * 2 + 1 : slashes) + char;
    slashes = 0;
  }
  return `${quoted}${'\\'.repeat(slashes * 2)}"`;
}

/** The program, arguments and quoting a command is started with */
export function launchSpec(command: HarnessCommand, args: string[]): { file: string; args: string[]; verbatim: boolean } {
  if (!command.cmdShim) return { file: command.file, args: [...command.args, ...args], verbatim: false };
  // `cmd /s /c` drops the first and last quote of the line before running it. Wrapped in one more pair, a launcher
  // path or argument with spaces (C:\Program Files\..., a user name like "John Doe") stays one piece.
  const line = [...command.args, ...args].map(quoteWindowsArg).join(' ');
  return { file: command.file, args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
}

export function existingExecutable(file: string | undefined): string | undefined {
  if (!file) return undefined;
  try {
    const absolute = path.resolve(file);
    accessSync(absolute, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return statSync(absolute).isFile() ? absolute : undefined;
  } catch {
    return undefined;
  }
}

export function findOnPath(name: string, includeShims = false): string | undefined {
  return executablesOnPath(name, includeShims).next().value;
}

function* executablesOnPath(name: string, includeShims = false): Generator<string, undefined> {
  const extensions = process.platform === 'win32' && !path.extname(name)
    ? (includeShims ? ['.exe', '.com', '.cmd', '.bat', ''] : ['.exe', '.com', ''])
    : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const file = existingExecutable(path.join(dir.replace(/^"|"$/g, ''), name + extension));
      if (file) yield file;
    }
  }
  return undefined;
}

// Windows console programs (cmd.exe itself among them) write in the console code page, not UTF-8: on a Chinese
// system cmd's "is not recognized" arrives as GBK. Text that is not valid UTF-8 is read in that code page instead.
const CONSOLE_ENCODINGS: Record<number, string> = {
  437: 'ibm866', 850: 'windows-1252', 852: 'windows-1250', 866: 'ibm866', 932: 'shift_jis', 936: 'gbk',
  949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252',
};
let consoleEncoding: Promise<string | undefined> | undefined;

function windowsConsoleEncoding(): Promise<string | undefined> {
  consoleEncoding ??= runFile('reg.exe', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'OEMCP'],
    { windowsHide: true, timeout: 5_000 })
    .then(({ stdout }) => CONSOLE_ENCODINGS[Number(/OEMCP\s+REG_SZ\s+(\d+)/i.exec(stdout)?.[1])], () => undefined);
  return consoleEncoding;
}

export async function decodeConsoleOutput(output: Buffer | string | undefined, platform = process.platform,
  encoding: () => Promise<string | undefined> = windowsConsoleEncoding): Promise<string> {
  if (output === undefined) return '';
  if (typeof output === 'string') return output;
  const text = output.toString('utf8');
  if (platform !== 'win32' || !text.includes('\uFFFD')) return text;
  const label = await encoding();
  try {
    return label ? new TextDecoder(label).decode(output) : text;
  } catch {
    return text;
  }
}

function harnessEnv(command: HarnessCommand) {
  return process.versions.electron && command.file === process.execPath
    ? { ...(command.env ?? process.env), ELECTRON_RUN_AS_NODE: '1' } : command.env;
}

export async function runHarnessCommand(command: HarnessCommand, args: string[], timeout: number, cwd?: string): Promise<string> {
  const launch = launchSpec(command, args);
  try {
    const { stdout } = await runFile(launch.file, launch.args,
      { timeout, windowsHide: true, env: harnessEnv(command), cwd, windowsVerbatimArguments: launch.verbatim, encoding: 'buffer' });
    return await decodeConsoleOutput(stdout);
  } catch (error) {
    const failure = error as Error & { stdout?: Buffer | string; stderr?: Buffer | string; cmd?: string };
    if (!failure || typeof failure !== 'object' || failure.stderr === undefined) throw error;
    const [stdout, stderr] = await Promise.all([decodeConsoleOutput(failure.stdout), decodeConsoleOutput(failure.stderr)]);
    // execFile wrote the raw bytes into the message as UTF-8: rebuild it from the decoded text
    if (failure.cmd && failure.message.startsWith('Command failed')) failure.message = `Command failed: ${failure.cmd}\n${stderr}`;
    failure.stdout = stdout;
    failure.stderr = stderr;
    throw failure;
  }
}

export function spawnHarness(command: HarnessCommand, args: string[], cwd?: string): ChildProcessWithoutNullStreams {
  const launch = launchSpec(command, args);
  const child = spawn(launch.file, launch.args, {
    cwd, stdio: 'pipe', windowsHide: true, detached: process.platform !== 'win32', windowsVerbatimArguments: launch.verbatim,
    env: harnessEnv(command),
  });
  childClosures.set(child, new Promise(resolve => child.once('close', resolve)));
  return child;
}

export async function killHarnessTree(child: ChildProcess): Promise<void> {
  if (child.pid && process.platform === 'win32') {
    try {
      if (child.exitCode === null && child.signalCode === null) {
        await runFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5_000 });
      }
    } catch {
      child.kill();
    }
  } else if (child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  }
  const closed = childClosures.get(child);
  if (closed) {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([closed, new Promise<void>(resolve => { timer = setTimeout(resolve, 5_000); })]);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string' && value.length > 0);
}

export function asEffort(value: unknown): EffortLevel | undefined {
  const effort = typeof value === 'string' ? value.toLowerCase() : undefined;
  if (effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'xhigh') return effort;
  return undefined;
}

async function* windowsCodexCandidates(timeout: number): AsyncGenerator<string> {
  const { SystemRoot: systemRoot, ProgramW6432: nativeProgramFiles, ProgramFiles: programFiles } = process.env;
  const systemPowerShell = systemRoot && path.isAbsolute(systemRoot)
    ? existingExecutable(path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')) : undefined;
  const query = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " +
    "Get-AppxPackage -Name 'OpenAI.Codex' | Sort-Object Version -Descending | Select-Object -ExpandProperty InstallLocation";
  try {
    const output = await runHarnessCommand({ file: systemPowerShell ?? 'powershell.exe', args: [] }, [
      '-NoProfile', '-NonInteractive', '-Command', query,
    ], Math.min(timeout, 5_000));
    for (const dir of output.split(/\r?\n/).map(line => line.trim()).filter(dir => path.isAbsolute(dir))) {
      const binary = existingExecutable(path.join(dir, 'app', 'resources', 'codex.exe'));
      if (binary) yield binary;
    }
  } catch {
    // AppX discovery may be unavailable for the current account.
  }
  const programDir = nativeProgramFiles || programFiles;
  if (!programDir) return;
  const windowsApps = path.join(programDir, 'WindowsApps');
  try {
    const packages = readdirSync(windowsApps)
      .filter(entry => /^OpenAI\.Codex_/i.test(entry))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const dir of packages) {
      const binary = existingExecutable(path.join(windowsApps, dir, 'app', 'resources', 'codex.exe'));
      if (binary) yield binary;
    }
  } catch {
    // The current account may be unable to list WindowsApps.
  }
}

function codexCommand(binaryPath: string): HarnessCommand {
  return /\.[cm]?js$/i.test(binaryPath)
    ? { file: process.execPath, args: [binaryPath] }
    : { file: binaryPath, args: [] };
}

// On Windows, Codex's preferred sandbox runs each command as a separate local sandbox user. Where policy denies that
// user's logon (common on managed machines: CreateProcessWithLogonW error 1385), every command fails, so a read-only
// seat cannot even read a file. Codex's unelevated sandbox keeps the same read-only or workspace-only limits under a
// restricted token of the signed-in user; it is used only when the default fails that way and Codex accepts it.
const LOGON_DENIED = /CreateProcessWithLogonW failed/i;
const UNELEVATED_SANDBOX = ['-c', 'windows.sandbox="unelevated"'];
const PROBE_EXIT = 7;

async function probeCodexSandbox(binaryPath: string, extra: string[]): Promise<{ ran: boolean; output: string }> {
  const command = codexCommand(binaryPath);
  const env = harnessEnv(command);
  try {
    const pending = runFile(command.file, [...command.args, 'sandbox', ...extra, 'cmd', '/d', '/c', `exit ${PROBE_EXIT}`],
      { timeout: 10_000, windowsHide: true, cwd: tmpdir(), env });
    // Nothing is typed in: a build without the sandbox command must not sit waiting for input
    pending.child.stdin?.end();
    await pending;
    return { ran: false, output: '' };
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: string; stderr?: string };
    return { ran: failure.code === PROBE_EXIT, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}`.trim() };
  }
}

/** Extra app-server arguments that let sandboxed commands run on this machine; none where the default sandbox works. */
export async function codexSandboxArgs(binaryPath: string, platform = process.platform, probe = probeCodexSandbox): Promise<string[]> {
  if (platform !== 'win32') return [];
  const preferred = await probe(binaryPath, []);
  if (preferred.ran || !LOGON_DENIED.test(preferred.output)) return [];
  const fallback = await probe(binaryPath, UNELEVATED_SANDBOX);
  if (!fallback.ran) {
    logger.warn('codex', 'Codex sandbox cannot start commands on this machine', { preferred: preferred.output, unelevated: fallback.output });
    return [];
  }
  logger.warn('codex', 'Windows denies the logon of the Codex sandbox user; using the unelevated sandbox', { detail: preferred.output });
  return UNELEVATED_SANDBOX;
}

function resolveCodexShim(file: string | undefined): string | undefined {
  if (!file || process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return file;
  return existingExecutable(path.join(path.dirname(file), 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
}

function desktopCodexBinaries(directory: string): string[] {
  let folders: string[];
  try {
    folders = readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => path.join(directory, entry.name));
  } catch {
    return [];
  }
  return [directory, ...folders].flatMap(folder => {
    const binaryPath = path.join(folder, 'codex.exe');
    try {
      const stat = statSync(binaryPath);
      return stat.isFile() ? [{ binaryPath, modified: stat.mtimeMs }] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => b.modified - a.modified).map(candidate => candidate.binaryPath);
}

async function* codexCandidates(deadline: number, priority: (string | undefined)[]): AsyncGenerator<string | undefined> {
  yield* priority;
  if (process.platform !== 'win32') {
    yield* executablesOnPath('codex');
    return;
  }

  const { LOCALAPPDATA: local, APPDATA: roaming, CODEX_HOME: codexHome } = process.env;
  if (local) {
    yield existingExecutable(path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'));
    yield* desktopCodexBinaries(path.join(local, 'OpenAI', 'Codex', 'bin'));
    yield* desktopCodexBinaries(path.join(local, 'Packages', 'OpenAI.Codex_2p2nqsd0c76g0', 'LocalCache', 'Local', 'OpenAI', 'Codex', 'bin'));
  }

  const standalone = path.join(codexHome || path.join(homedir(), '.codex'), 'packages', 'standalone', 'current');
  yield existingExecutable(path.join(standalone, 'bin', 'codex.exe'));
  yield existingExecutable(path.join(standalone, 'codex.exe'));
  if (roaming) yield existingExecutable(path.join(roaming, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));

  const storePaths: string[] = [];
  for (const file of executablesOnPath('codex', true)) {
    const binary = resolveCodexShim(file);
    if (!binary) continue;
    if (/[\\/]WindowsApps[\\/]/i.test(binary)) storePaths.push(binary);
    else yield binary;
  }
  // Store executables can be readable while Windows denies launching them from this app.
  const remaining = deadline - Date.now();
  if (remaining > 0) yield* windowsCodexCandidates(remaining);
  yield* storePaths;
}

export function parseCodexModels(value: unknown): ModelInfo[] {
  const data = asRecord(value).data ?? asRecord(value).models ?? value;
  const models = new Map<string, ModelInfo>();
  if (!Array.isArray(data)) return [];
  for (const entry of data) {
    const model = asRecord(entry);
    const id = firstString(model.id, model.slug, model.model)?.trim();
    if (!id || model.hidden === true) continue;
    const supported = model.supportedReasoningEfforts ?? model.efforts;
    const efforts: EffortLevel[] = [];
    if (Array.isArray(supported)) {
      for (const option of supported) {
        const effort = asEffort(asRecord(option).reasoningEffort ?? asRecord(option).effort ?? option);
        if (effort && !efforts.includes(effort)) efforts.push(effort);
      }
    }
    const defaultEffort = asEffort(model.defaultReasoningEffort ?? model.defaultEffort);
    models.set(id, {
      id, displayName: firstString(model.displayName, model.name, model.model) ?? id, efforts,
      defaultEffort: defaultEffort && efforts.includes(defaultEffort) ? defaultEffort : undefined,
      description: firstString(model.description),
    });
  }
  return [...models.values()];
}

export function buildCodexSandboxPolicy(mode: SandboxMode, cwd: string) {
  if (mode === 'read-only') return { type: 'readOnly' as const, access: { type: 'fullAccess' as const } };
  return {
    type: 'workspaceWrite' as const, writableRoots: [path.resolve(cwd)], networkAccess: false,
    excludeTmpdirEnvVar: true, excludeSlashTmp: true,
  };
}

type RpcObject = Record<string, unknown>;

class CodexConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private stderr = '';
  private failure?: Error;
  private closing?: Promise<void>;
  onNotification?: (method: string, params: RpcObject) => void;
  onFailure?: (error: Error) => void;

  constructor(file: string, cwd?: string, extraArgs: string[] = []) {
    this.child = spawnHarness(codexCommand(file), ['app-server', ...extraArgs, '--stdio'], cwd);
    this.child.stderr.setEncoding('utf8').on('data', (text: string) => { this.stderr = (this.stderr + text).slice(-4_096); });
    this.child.on('error', error => this.fail(error));
    this.child.stdin.on('error', error => this.fail(error));
    this.child.stdout.on('error', error => this.fail(error));
    this.child.on('close', (code, signal) => this.fail(new Error(
      `Codex app-server exited (${signal ?? code})${this.stderr.trim() ? `: ${this.stderr.trim()}` : ''}`,
    )));
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', line => this.read(line));
  }

  private fail(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    for (const request of this.pending.values()) request.reject(error);
    this.onFailure?.(error);
  }

  private read(line: string): void {
    let message: RpcObject;
    try {
      message = asRecord(JSON.parse(line));
    } catch {
      return;
    }
    const { id, method, result, error } = message;
    if (typeof method === 'string') {
      if (typeof id === 'number' || typeof id === 'string') {
        const lower = method.toLowerCase();
        if (lower.includes('permissions')) this.write({ id, result: { permissions: {} } });
        else if (lower.includes('approval')) this.write({ id, result: { decision: 'decline' } });
        else this.write({ id, error: { code: -32601, message: 'Unsupported client request' } });
      } else {
        this.onNotification?.(method, asRecord(message.params));
      }
    } else if (typeof id === 'number') {
      const request = this.pending.get(id);
      if (error != null) request?.reject(new Error(firstString(asRecord(error).message) ?? 'Codex RPC failed'));
      else request?.resolve(result);
    }
  }

  private write(message: RpcObject): void {
    if (!this.failure) this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  async request(method: string, params: RpcObject, timeout = STARTUP_TIMEOUT): Promise<unknown> {
    if (this.failure) throw this.failure;
    const id = ++this.nextId;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await new Promise<unknown>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        timer = setTimeout(() => reject(new Error(`Codex ${method} timed out`)), timeout);
        this.write({ id, method, params });
      });
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  async initialize(timeout?: number): Promise<void> {
    await this.request('initialize', {
      clientInfo: { name: 'agent-parliaments', version: '0.1.0' }, capabilities: {},
    }, timeout);
    this.write({ method: 'initialized', params: {} });
  }

  dispose(): Promise<void> {
    this.fail(new Error('Codex app-server closed'));
    this.closing ??= killHarnessTree(this.child).finally(() => this.child.stdin.destroy());
    return this.closing;
  }
}

const codexToolKinds: ReadonlyMap<string, ToolActivity['kind']> = new Map([
  ['commandExecution', 'cmd'], ['fileChange', 'patch'], ['mcpToolCall', 'tool'], ['webSearch', 'search'], ['plan', 'plan'],
]);

interface CodexTurn {
  id?: string;
  callbacks: TurnCallbacks;
  result: TurnResult;
  streamedItems: Set<unknown>;
  finish: (error?: Error) => void;
  interrupting?: Promise<void>;
  interruptTimer?: NodeJS.Timeout;
  /** The thread's running token total when this turn started */
  usageBaseline?: TokenUsage;
}

class CodexSession implements HarnessAgentSession {
  readonly harnessId = 'codex';
  private active?: CodexTurn;
  /** Running token total Codex reports for the thread (thread/tokenUsage/updated) */
  private threadUsage?: TokenUsage;

  constructor(
    private readonly rpc: CodexConnection, private readonly threadId: string,
    private readonly config: HarnessSessionConfig, private readonly onDispose: () => void,
    /** A continued thread: its first usage report also counts the turns of earlier runs */
    private resumed = false,
    /** Begun because the earlier thread is gone */
    private lost = false,
  ) {
    rpc.onNotification = (method, params) => this.onNotification(method, params);
    rpc.onFailure = error => this.active?.finish(error);
  }

  get modelId() { return this.config.modelId; }
  get effort() { return this.config.effort; }
  get resumeId() { return this.threadId; }

  private onNotification(method: string, params: RpcObject): void {
    if (method === 'thread/tokenUsage/updated' && params.threadId === this.threadId) {
      const total = readTokenUsage(asRecord(params.tokenUsage).total);
      if (total) {
        if (this.resumed && !this.threadUsage && this.active && !this.active.usageBaseline) {
          // Before this report the thread held total minus its latest model call
          const last = readTokenUsage(asRecord(params.tokenUsage).last);
          this.active.usageBaseline = last ? usageSince(total, last) : total;
        }
        this.resumed = false;
        this.threadUsage = total;
        if (this.active) this.active.result.usage = usageSince(total, this.active.usageBaseline);
      }
      return;
    }
    const active = this.active;
    if (!active || params.threadId !== this.threadId) return;
    const turn = asRecord(params.turn);
    const turnId = firstString(params.turnId, turn.id);
    if (!turnId || (active.id && active.id !== turnId)) return;
    active.id = turnId;
    if (active.result.aborted && method !== 'turn/completed') {
      void this.requestInterrupt(active);
      return;
    }

    const delta = firstString(params.delta);
    // Codex says what it is about to do in messages of their own; each one starts a new paragraph
    const say = (text: string, startsMessage: boolean) => {
      const piece = startsMessage && active.result.text ? `\n\n${text}` : text;
      active.result.text += piece;
      active.callbacks.onDelta?.(piece);
    };
    if (method === 'item/agentMessage/delta' && delta) {
      const startsMessage = !active.streamedItems.has(params.itemId);
      active.streamedItems.add(params.itemId);
      say(delta, startsMessage);
    } else if (method === 'item/reasoning/summaryTextDelta' && delta) {
      active.result.thinking += delta;
      active.callbacks.onThinking?.(delta);
    } else if (method === 'item/started' || method === 'item/completed') {
      const item = asRecord(params.item);
      const itemType = firstString(item.type) ?? '';
      const kind = codexToolKinds.get(itemType);
      if (kind) {
        const detail = firstString(item.command, item.query, item.tool, item.text, item.name) ?? itemType;
        const state = firstString(item.status) ?? (method === 'item/started' ? 'started' : 'completed');
        const activity = { id: randomUUID(), kind, text: `${detail} (${state})`, timestamp: Date.now() };
        active.result.toolEvents.push(activity);
        active.callbacks.onToolActivity?.(activity);
      }
      if (method === 'item/completed' && itemType === 'agentMessage' && typeof item.text === 'string'
          && !active.streamedItems.has(item.id) && !active.streamedItems.has(undefined)) {
        say(item.text, true);
      }
    } else if (method === 'turn/completed') {
      if (turn.status === 'interrupted') active.result.aborted = true;
      const { message, codexErrorInfo } = asRecord(turn.error);
      const text = firstString(message) ?? 'Codex turn failed';
      active.finish(turn.status !== 'failed' ? undefined
        : /^(?:usageLimit|\w+SpendLimit|sessionBudget)Exceeded$/.test(String(codexErrorInfo)) ? new QuotaError(text) : new Error(text));
    }
  }

  async sendTurn(
    prompt: string,
    callbacks: TurnCallbacks = {},
    signal?: AbortSignal,
    attachments: ChatAttachment[] = [],
  ): Promise<TurnResult> {
    if (this.active) throw new Error('A Codex turn is already active');
    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };

    const text = this.lost ? callbacks.restartPrompt ?? prompt : prompt;
    this.lost = false;
    const inputItems: Array<Record<string, unknown>> = [
      { type: 'text', text, text_elements: [] },
      ...attachments
        .filter(att => att.kind === 'image' && Boolean(att.path) && existingExecutable(att.path))
        .map(att => ({ type: 'localImage', path: att.path })),
    ];

    const abort = () => { void this.interrupt(); };
    return new Promise<TurnResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        active.finish(new Error('Codex turn timed out'));
        void this.dispose();
      }, TURN_TIMEOUT);
      const active: CodexTurn = {
        callbacks, result, streamedItems: new Set(), usageBaseline: this.threadUsage,
        finish: (error) => {
          if (this.active !== active) return;
          this.active = undefined;
          clearTimeout(timer);
          clearTimeout(active.interruptTimer);
          signal?.removeEventListener('abort', abort);
          if (error && !result.aborted) reject(error);
          else resolve(result);
        },
      };
      this.active = active;
      signal?.addEventListener('abort', abort, { once: true });
      void this.rpc.request('turn/start', {
        threadId: this.threadId,
        input: inputItems,
        model: this.modelId, effort: this.effort, cwd: this.config.cwd, approvalPolicy: 'never',
        sandboxPolicy: buildCodexSandboxPolicy(this.config.sandbox, this.config.cwd),
      }).then(response => {
        if (this.active !== active) return;
        active.id = firstString(asRecord(asRecord(response).turn).id) ?? active.id;
        if (!active.id) active.finish(new Error('Codex turn/start returned no turn ID'));
        else if (result.aborted) void this.requestInterrupt(active);
      }).catch(error => {
        if (this.active !== active) return;
        active.finish(error);
        void this.dispose();
      });
    });
  }

  private requestInterrupt(active: CodexTurn): Promise<void> {
    if (!active.id) return Promise.resolve();
    active.interrupting ??= this.rpc.request('turn/interrupt', { threadId: this.threadId, turnId: active.id }, 5_000)
      .then(() => undefined, async () => { if (this.active === active) await this.dispose(); });
    return active.interrupting;
  }

  async interrupt(): Promise<void> {
    const active = this.active;
    if (!active) return;
    active.result.aborted = true;
    active.interruptTimer ??= setTimeout(() => { void this.dispose(); }, 5_000);
    await this.requestInterrupt(active);
  }

  dispose(): Promise<void> {
    return this.rpc.dispose().finally(this.onDispose);
  }
}

export class CodexAdapter implements HarnessAdapter {
  readonly id = 'codex';
  readonly name = 'OpenAI Codex';
  readonly shortName = 'Codex';
  private binary?: string;
  private readonly connections = new Set<CodexConnection>();
  // Probed once per executable: it only changes when the machine's policy does
  private readonly sandboxArgs = new Map<string, Promise<string[]>>();

  constructor(private readonly managed?: ManagedHarnessLookup) {}

  private sandboxArgsFor(binaryPath: string): Promise<string[]> {
    const key = binaryPath.toLowerCase();
    let args = this.sandboxArgs.get(key);
    if (!args) {
      args = codexSandboxArgs(binaryPath).catch(() => []);
      this.sandboxArgs.set(key, args);
    }
    return args;
  }

  private async connect(cwd?: string, timeout = STARTUP_TIMEOUT, refresh = false, forSession = false): Promise<{ binaryPath: string; rpc: CodexConnection } | undefined> {
    const deadline = Date.now() + timeout;
    const configured = process.env.CODEX_BINARY_PATH;
    const override = configured ? resolveCodexShim(existingExecutable(configured) ?? findOnPath(configured, true)) : undefined;
    const priority = [this.managed?.()?.binaryPath, override, refresh ? undefined : this.binary];
    const attempted = new Set<string>();
    let launchError: Error | undefined;
    for await (const binaryPath of codexCandidates(deadline, priority)) {
      if (!binaryPath) continue;
      const key = process.platform === 'win32' ? binaryPath.toLowerCase() : binaryPath;
      if (attempted.has(key)) continue;
      attempted.add(key);
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;

      let rpc: CodexConnection | undefined;
      try {
        const extraArgs = forSession ? await this.sandboxArgsFor(binaryPath) : [];
        rpc = new CodexConnection(binaryPath, cwd, extraArgs);
        this.connections.add(rpc);
        await rpc.initialize(Math.max(1_000, deadline - Date.now()));
        this.binary = binaryPath;
        return { binaryPath, rpc };
      } catch (error) {
        if (rpc) await this.closeConnection(rpc).catch(() => {});
        launchError ??= new Error(`${error instanceof Error ? error.message : String(error)} (${binaryPath})`);
      }
    }
    if (launchError) throw launchError;
    return undefined;
  }

  private async closeConnection(rpc: CodexConnection): Promise<void> {
    try {
      await rpc.dispose();
    } finally {
      this.connections.delete(rpc);
    }
  }

  async checkAuth({ cwd }: { cwd: string }): Promise<HarnessAuthStatus> {
    const connection = await this.connect(cwd, AUTH_TIMEOUT_MS);
    if (!connection) return 'missing';
    const { rpc } = connection;
    try {
      const state = asRecord(await rpc.request('account/read', { refreshToken: false }));
      if (state.requiresOpenaiAuth === false || firstString(asRecord(state.account).type)) return 'ready';
      return state.requiresOpenaiAuth === true && state.account === null ? 'login-required' : 'unverified';
    } finally {
      await this.closeConnection(rpc);
    }
  }

  async probe(options?: { forceRefresh?: boolean; timeoutMs?: number }): Promise<HarnessStatus> {
    const timeout = options?.timeoutMs ?? STARTUP_TIMEOUT;
    const base = { id: this.id, name: this.name, shortName: this.shortName, checkedAt: Date.now() } as const;
    let connection;
    try {
      connection = await this.connect(undefined, timeout, options?.forceRefresh);
    } catch (error) {
      return { ...base, availability: 'error', models: [], error: error instanceof Error ? error.message : String(error) };
    }
    if (!connection) return { ...base, availability: 'missing', models: [], installHint: 'npm install -g @openai/codex' };

    const { rpc, binaryPath } = connection;
    try {
      const deadline = Date.now() + timeout;
      const models: ModelInfo[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      do {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error('Codex model/list timed out');
        const result = await rpc.request('model/list', cursor ? { cursor } : {}, remaining);
        models.push(...parseCodexModels(result));
        cursor = firstString(asRecord(result).nextCursor);
        if (cursor && seen.has(cursor)) throw new Error('Codex model/list repeated a pagination cursor');
        if (cursor) seen.add(cursor);
      } while (cursor);
      if (!models.length) throw new Error('Codex model/list returned no supported models');
      return { ...base, binaryPath, availability: 'ready', models, contextWindow: { minimum: 1 } };
    } catch (error) {
      return { ...base, binaryPath, availability: 'error', models: [], error: (error as Error).message };
    } finally {
      await this.closeConnection(rpc);
    }
  }

  async readQuota(): Promise<EngineQuota | undefined> {
    const connection = await this.connect(undefined, STARTUP_TIMEOUT);
    if (!connection) return undefined;
    try {
      return parseCodexQuota(await connection.rpc.request('account/rateLimits/read', {}));
    } finally {
      await this.closeConnection(connection.rpc);
    }
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const connection = await this.connect(config.cwd, STARTUP_TIMEOUT, false, true);
    if (!connection) throw new Error('Codex executable not found');
    const { rpc } = connection;
    try {
      const settings = {
        cwd: config.cwd, model: config.modelId, sandbox: config.sandbox, approvalPolicy: 'never',
        config: { model_reasoning_effort: config.effort, model_context_window: config.contextWindow },
        developerInstructions: config.systemInstructions,
      };
      if (config.resumeId) {
        // Carry on in the seat's earlier thread; one Codex no longer has (archived, deleted) gives way to a new thread
        const resumed = await rpc.request('thread/resume', { ...settings, threadId: config.resumeId, excludeTurns: true })
          .then(response => firstString(asRecord(asRecord(response).thread).id), () => undefined);
        if (resumed) return new CodexSession(rpc, resumed, config, () => this.connections.delete(rpc), true);
      }
      const response = asRecord(await rpc.request('thread/start', settings));
      const threadId = firstString(asRecord(response.thread).id);
      if (!threadId) throw new Error('Codex thread/start returned no thread ID');
      return new CodexSession(rpc, threadId, config, () => this.connections.delete(rpc), false, Boolean(config.resumeId));
    } catch (error) {
      await this.closeConnection(rpc);
      throw error;
    }
  }

  async dispose(): Promise<void> {
    const connections = [...this.connections];
    this.connections.clear();
    await Promise.all(connections.map(rpc => rpc.dispose()));
  }
}
