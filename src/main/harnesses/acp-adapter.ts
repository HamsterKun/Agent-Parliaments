import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { t } from '../../shared/i18n';
import type { ChatAttachment, EffortLevel, HarnessStatus, ModelInfo, ToolActivity } from '../../shared/types';
import type { HarnessAuthResult } from '../../shared/harness-install';
import { readTokenUsage } from '../../shared/usage';
import { AcpConnection, AcpError } from './acp-connection';
import { asRecord, existingExecutable, findOnPath, firstString, runHarnessCommand, type HarnessCommand } from './codex-adapter';
import { within } from './engine-path';
import { parseGrokQuota } from './quota';
import type { EngineQuota } from '../../shared/quota';
import { ACP_PACKAGES, acpNpmEntry, GROK_PACKAGE, harnessCommandFor, type AcpHarnessId, type ManagedHarnessLookup } from './harness-distributions';
import type { HarnessAdapter, HarnessAgentSession, HarnessAuthTarget, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';

type AcpId = AcpHarnessId;
type RecordValue = Record<string, unknown>;
const ACP_ARGS: Record<AcpId, string[]> = { kimi: ['acp'], qwen: ['--acp'], grok: ['agent', 'stdio'] };
/**
 * Session modes to ask for, preferred first. Grok's are default (agent), plan and ask, and its plan and ask modes
 * turn tools off; its default mode asks before any edit or non-read-only command, so the permission answers below
 * keep a read-only seat read-only.
 */
const MODE_IDS: Record<AcpId, Record<HarnessSessionConfig['sandbox'], string[]>> = {
  kimi: { 'read-only': ['plan'], 'workspace-write': ['manual', 'default'] },
  qwen: { 'read-only': ['plan'], 'workspace-write': ['manual', 'default'] },
  grok: { 'read-only': ['default'], 'workspace-write': ['default'] },
};
const NAMES: Record<AcpId, { name: string; shortName: string }> = {
  kimi: { name: 'Kimi Code', shortName: 'Kimi' },
  qwen: { name: 'Qwen Code', shortName: 'Qwen' },
  grok: { name: 'Grok Build', shortName: 'Grok' },
};
const INSTALL_PACKAGES: Record<AcpId, string> = { ...ACP_PACKAGES, grok: GROK_PACKAGE };
const EFFORTS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh'];
const SESSION_OPTIONS = { mcpServers: [] };
const array = (value: unknown): RecordValue[] => Array.isArray(value) ? value.map(asRecord) : [];

export function isAcpHarness(id: string): id is AcpId {
  return Object.hasOwn(ACP_ARGS, id);
}

function configOption(options: unknown, id: string, category: string): RecordValue | undefined {
  return array(options).find(option => option.id === id || option.category === category);
}

const flatOptions = (option?: RecordValue): RecordValue[] =>
  array(option?.options).flatMap(item => item.options ? array(item.options) : [item]);

/** Reasoning efforts the agent offers through ACP's thought_level option (Grok's reasoning_effort) */
function effortsOf(options: unknown): { efforts: EffortLevel[]; defaultEffort: EffortLevel } {
  const option = configOption(options, 'reasoning_effort', 'thought_level');
  const offered = new Set(flatOptions(option).map(item => firstString(item.value)));
  const efforts = EFFORTS.filter(effort => offered.has(effort));
  if (!efforts.length) return { efforts: ['medium'], defaultEffort: 'medium' };
  const current = firstString(option?.currentValue) as EffortLevel | undefined;
  const defaultEffort = current && efforts.includes(current) ? current : efforts.includes('medium') ? 'medium' : efforts[0];
  return { efforts, defaultEffort };
}

export function acpCommand(id: AcpId, command: HarnessCommand): HarnessCommand {
  const env = command.env ?? process.env;
  if (id !== 'kimi' || process.platform !== 'win32' || env.KIMI_SHELL_PATH) return command;
  const git = findOnPath('git');
  const bash = git && existingExecutable(path.resolve(path.dirname(git), '../bin/bash.exe'));
  return bash ? { ...command, env: { ...env, KIMI_SHELL_PATH: bash } } : command;
}

function qwenStandalone(shim: string): HarnessCommand | undefined {
  let innerShim = shim;
  try {
    // The official installer generates an outer wrapper that calls the bundled bin\qwen.cmd.
    const forwarded = /\bcall\s+"([^"]+\\bin\\qwen\.cmd)"\s+%\*/i.exec(readFileSync(shim, 'utf8'))?.[1];
    if (forwarded && path.isAbsolute(forwarded)) innerShim = forwarded;
  } catch {
    return undefined;
  }
  const root = path.resolve(path.dirname(innerShim), '..');
  const runtime = existingExecutable(path.join(root, 'node', 'node.exe'));
  const entry = existingExecutable(path.join(root, 'lib', 'cli-entry.js'));
  if (runtime && entry) return harnessCommandFor({ binaryPath: entry, nodePath: runtime });
}

/** Where Grok's installer and npm launcher keep grok.exe: $GROK_HOME\bin, else ~\.grok\bin */
function grokHomeBinary(): string | undefined {
  const home = process.env.GROK_HOME?.trim() || path.join(homedir(), '.grok');
  return existingExecutable(path.join(home, 'bin', process.platform === 'win32' ? 'grok.exe' : 'grok'));
}

export function findAcpCommand(id: AcpId): { binaryPath: string; command: HarnessCommand } | undefined {
  const home = homedir();
  const binaryPath = (id === 'grok' ? findOnPath(id) ?? grokHomeBinary() : undefined) ?? findOnPath(id, true) ??
    existingExecutable(path.join(home, '.local', 'bin', process.platform === 'win32' ? id + '.exe' : id)) ??
    (process.platform === 'win32' && process.env.APPDATA
      ? existingExecutable(path.join(process.env.APPDATA, 'npm', id + '.cmd')) : undefined) ??
    (id === 'qwen' && process.platform === 'win32' && process.env.LOCALAPPDATA
      ? existingExecutable(path.join(process.env.LOCALAPPDATA, 'qwen-code', 'bin', 'qwen.cmd')) : undefined);
  if (!binaryPath) return undefined;
  if (!/\.(cmd|bat)$/i.test(binaryPath)) return { binaryPath, command: acpCommand(id, { file: binaryPath, args: [] }) };
  const standalone = id === 'qwen' ? qwenStandalone(binaryPath) : undefined;
  if (standalone) return { binaryPath, command: standalone };

  // Resolve npm's Windows launcher to its real JavaScript entry to keep stdio and process cancellation direct.
  const dir = path.dirname(binaryPath);
  const candidates = [path.join(dir, 'node_modules'), path.dirname(dir)];
  const entry = candidates.map(root => acpNpmEntry(path.join(root, INSTALL_PACKAGES[id]), id)).find(Boolean);
  const nodePath = existingExecutable(path.join(dir, 'node.exe')) ?? findOnPath('node');
  if (entry && nodePath && existingExecutable(entry)) {
    return { binaryPath, command: acpCommand(id, harnessCommandFor({ binaryPath: entry, nodePath })) };
  }
  return undefined;
}

export function availableModels(session: RecordValue): ModelInfo[] {
  const options = flatOptions(configOption(session.configOptions, 'model', 'model'));
  const efforts = effortsOf(session.configOptions);
  const model = (id: string, displayName: string): ModelInfo => ({ id, displayName, ...efforts });
  const models = (options.length ? options : array(asRecord(session.models).availableModels)).flatMap(item => {
    const id = firstString(item.value, item.modelId);
    return id ? [model(id, firstString(item.name) ?? id)] : [];
  });
  return [model('default', t('harness.acp.defaultModel')), ...models.filter(item => item.id !== 'default')];
}

function loginRequired(error: unknown): boolean {
  return error instanceof AcpError && error.code === -32000 ||
    /not (?:logged|signed) in|auth(?:entication|orization) (?:is )?required|unauthorized|no auth (?:method|type)|select an auth|please (?:log|sign) in|api key.*(?:missing|required|not found)/i.test(String(error));
}

async function initialize(connection: AcpConnection, signal: AbortSignal): Promise<RecordValue> {
  const result = await connection.request('initialize', {
    protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Agent Parliaments', version: '1' },
  }, signal);
  if (result.protocolVersion !== 1) throw new Error(t('harness.acp.protocolVersion'));
  return asRecord(result.agentCapabilities);
}

/** Real paths prevent a permission request from using a link to leave the selected workspace. */
function inWorkspace(cwd: string, file: string): boolean {
  try {
    const workspace = realpathSync(cwd);
    let target = path.resolve(cwd, file);
    while (within(workspace, target)) {
      try {
        return within(workspace, realpathSync(target));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false;
        target = path.dirname(target);
      }
    }
  } catch {
    return false;
  }
  return false;
}

export class AcpSession implements HarnessAgentSession {
  private connection?: AcpConnection;
  private sessionId?: string;
  private capabilities: RecordValue = {};
  private active?: { result: TurnResult; callbacks: TurnCallbacks; streaming: boolean; interrupted?: boolean };
  private disposed = false;

  constructor(
    readonly harnessId: AcpId,
    private readonly command: HarnessCommand,
    private readonly config: HarnessSessionConfig,
    private readonly onDispose: () => void,
  ) {
    this.sessionId = config.resumeId;
  }

  get modelId() { return this.config.modelId; }
  get effort() { return this.config.effort; }
  get resumeId() { return this.sessionId; }

  private receive(message: RecordValue): void {
    const params = asRecord(message.params);
    if (message.method === 'session/request_permission') {
      const tool = asRecord(params.toolCall);
      const locations = array(tool.locations).map(location => firstString(location.path));
      const canWrite = this.active?.streaming && params.sessionId === this.sessionId && this.config.sandbox === 'workspace-write';
      const allowEdit = canWrite &&
        (tool.kind === 'edit' || tool.kind === 'delete') &&
        locations.length > 0 && locations.every(file => file && inWorkspace(this.config.cwd, file));
      const raw = asRecord(tool.rawInput);
      const commandCwd = firstString(raw.cwd, raw.work_dir, raw.directory, raw.workingDirectory) ?? this.config.cwd;
      const allowCommand = canWrite && this.config.allowCommands &&
        tool.kind === 'execute' && inWorkspace(this.config.cwd, commandCwd);
      const { readableDir } = this.config;
      const allowRead = this.active?.streaming && params.sessionId === this.sessionId && readableDir &&
        (tool.kind === 'read' || tool.kind === 'search') &&
        locations.length > 0 && locations.every(file => file && inWorkspace(readableDir, path.resolve(this.config.cwd, file)));
      const options = array(params.options);
      const choice = ((allowEdit || allowCommand || allowRead) && options.find(option => option.kind === 'allow_once')) ||
        options.find(option => option.kind === 'reject_once');
      const optionId = firstString(choice && choice.optionId);
      this.connection?.respond(message.id, { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } });
      return;
    }
    if (message.id !== undefined) {
      this.connection?.unsupported(message.id);
      return;
    }
    const active = this.active;
    if (!active?.streaming || message.method !== 'session/update' || params.sessionId !== this.sessionId) return;
    const update = asRecord(params.update);
    const content = asRecord(update.content);
    active.callbacks.onActivity?.();
    if (update.sessionUpdate === 'agent_message_chunk' && typeof content.text === 'string') {
      active.result.text += content.text;
      active.callbacks.onDelta?.(content.text);
    } else if (update.sessionUpdate === 'agent_thought_chunk' && typeof content.text === 'string') {
      active.result.thinking += content.text;
      active.callbacks.onThinking?.(content.text);
    } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      const title = firstString(update.title);
      if (!title) return;
      const kind = update.kind === 'execute' ? 'cmd' : update.kind === 'edit' ? 'patch' : 'tool';
      const text = firstString(update.status) ? `${title} (${update.status})` : title;
      const activity: ToolActivity = { id: randomUUID(), kind, text, timestamp: Date.now() };
      active.result.toolEvents.push(activity);
      active.callbacks.onToolActivity?.(activity);
    }
  }

  private async connect(signal: AbortSignal): Promise<AcpConnection> {
    const connection = new AcpConnection(this.command, ACP_ARGS[this.harnessId], this.config.cwd, message => this.receive(message));
    this.connection = connection;
    const startup = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    this.capabilities = await initialize(connection, startup);
    const params = { ...SESSION_OPTIONS, cwd: this.config.cwd };
    let session: RecordValue | undefined;
    if (this.sessionId && this.capabilities.loadSession) {
      try {
        session = await connection.request('session/load', { ...params, sessionId: this.sessionId }, startup);
      } catch (error) {
        if (startup.aborted || loginRequired(error)) throw error;
      }
    }
    if (!session) {
      session = await connection.request('session/new', params, startup);
      this.sessionId = firstString(session.sessionId);
    }
    const sessionId = this.sessionId;
    if (!sessionId) throw new Error(t('harness.acp.sessionMissing'));
    const modes = array(asRecord(session.modes).availableModes);
    const modeIds = MODE_IDS[this.harnessId][this.config.sandbox];
    const modeId = modeIds.find(id => modes.some(mode => mode.id === id));
    if (!modeId) throw new Error(t('harness.acp.modeMissing', { mode: modeIds[0] }));
    await connection.request('session/set_mode', { sessionId, modeId }, startup);

    let options = session.configOptions;
    if (this.modelId !== 'default') {
      const option = configOption(options, 'model', 'model');
      if (option) {
        const updated = await connection.request('session/set_config_option', { sessionId, configId: option.id, value: this.modelId }, startup);
        if (Array.isArray(updated.configOptions)) options = updated.configOptions;
      } else {
        await connection.request('session/set_model', { sessionId, modelId: this.modelId }, startup);
      }
    }
    // Only where the agent offers this effort for the chosen model: the rest have no effort to set
    const effort = configOption(options, 'reasoning_effort', 'thought_level');
    if (effort && firstString(effort.currentValue) !== this.effort && flatOptions(effort).some(item => item.value === this.effort)) {
      await connection.request('session/set_config_option', { sessionId, configId: effort.id, value: this.effort }, startup);
    }
    return connection;
  }

  async sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal, attachments: ChatAttachment[] = []): Promise<TurnResult> {
    if (this.active || this.disposed) throw new Error('ACP session is not available for a new turn');
    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    const deadline = AbortSignal.timeout(30 * 60_000);
    const turn = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const active = { result, callbacks, streaming: false, interrupted: false };
    this.active = active;
    try {
      const needsInstructions = !this.connection;
      const earlier = this.sessionId;
      const connection = this.connection ?? await this.connect(turn);
      if (earlier && this.sessionId !== earlier) prompt = callbacks.restartPrompt ?? prompt;
      const supportsImages = asRecord(this.capabilities.promptCapabilities).image === true;
      const blocks: RecordValue[] = [{
        type: 'text',
        text: (needsInstructions ? this.config.systemInstructions + '\n\n' : '') + prompt,
      }];
      for (const attachment of attachments) {
        const image = supportsImages && attachment.kind === 'image'
          ? attachment.previewDataUrl?.match(/^data:(image\/[\w.+-]+);base64,(.+)$/)
          : undefined;
        blocks.push(image ? { type: 'image', mimeType: image[1], data: image[2] } : {
          type: 'text', text: `Attachment: ${attachment.name}\n${attachment.extractedText ?? attachment.path}`,
        });
      }
      active.streaming = true;
      const response = await connection.request('session/prompt', { sessionId: this.sessionId, prompt: blocks }, turn);
      result.usage = readTokenUsage(response);
      if (response.stopReason === 'cancelled') result.aborted = true;
      return result;
    } catch (error) {
      const interrupted = active.interrupted;
      await this.interrupt();
      if (signal?.aborted || this.disposed || interrupted) return { ...result, aborted: true };
      throw error;
    } finally {
      this.active = undefined;
    }
  }

  async interrupt(): Promise<void> {
    if (this.active) this.active.interrupted = true;
    const connection = this.connection;
    this.connection = undefined;
    await connection?.close(this.sessionId);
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

export class AcpAdapter implements HarnessAdapter {
  readonly name: string;
  readonly shortName: string;
  private readonly sessions = new Set<AcpSession>();

  /** Of the ACP engines only Grok reports its account's usage over the protocol */
  readonly readQuota?: () => Promise<EngineQuota | undefined>;

  constructor(readonly id: AcpId, private readonly managed: ManagedHarnessLookup) {
    ({ name: this.name, shortName: this.shortName } = NAMES[id]);
    if (id === 'grok') this.readQuota = () => this.readBilling();
  }

  private async readBilling(): Promise<EngineQuota | undefined> {
    const cli = this.findCli();
    if (!cli) return undefined;
    const connection = new AcpConnection(cli.command, ACP_ARGS[this.id], homedir(), message => {
      if (message.id !== undefined) connection.unsupported(message.id);
    });
    try {
      const signal = AbortSignal.timeout(20_000);
      await initialize(connection, signal);
      // ACP marks extension methods with a leading underscore
      return parseGrokQuota(await connection.request('_x.ai/billing', {}, signal));
    } finally {
      await connection.close();
    }
  }

  private findCli() {
    const managed = this.managed();
    return managed
      ? { binaryPath: managed.binaryPath, command: acpCommand(this.id, harnessCommandFor(managed)) }
      : findAcpCommand(this.id);
  }

  private async discover(command: HarnessCommand, cwd: string, timeout: number): Promise<RecordValue> {
    const connection = new AcpConnection(command, ACP_ARGS[this.id], cwd, message => {
      if (message.id !== undefined) connection.unsupported(message.id);
    });
    try {
      const signal = AbortSignal.timeout(timeout);
      await initialize(connection, signal);
      return await connection.request('session/new', { ...SESSION_OPTIONS, cwd }, signal);
    } finally {
      await connection.close();
    }
  }

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const base = { id: this.id, name: this.name, shortName: this.shortName, checkedAt: Date.now() };
    const installHint = t('harness.acp.installHint', { package: INSTALL_PACKAGES[this.id] });
    const cli = this.findCli();
    if (!cli) return { ...base, models: [], availability: 'missing', installHint };
    const timeout = options?.timeoutMs ?? 15_000;
    const description = t(`install.loginInstructions.${this.id}` as const);
    try {
      const version = (await runHarnessCommand(cli.command, ['--version'], timeout)).trim().split(/\r?\n/)[0];
      let config: RecordValue = {};
      try {
        config = await this.discover(cli.command, homedir(), timeout);
      } catch (error) {
        if (!loginRequired(error)) throw error;
      }
      return { ...base, version, availability: 'ready', binaryPath: cli.binaryPath, models: availableModels(config), description };
    } catch (error) {
      return { ...base, availability: 'error', binaryPath: cli.binaryPath, models: [], error: String(error), description };
    }
  }

  async checkAuth(target: HarnessAuthTarget): Promise<HarnessAuthResult> {
    const cli = this.findCli();
    if (!cli) return 'missing';
    try {
      await this.discover(cli.command, target.cwd, 20_000);
      return 'ready';
    } catch (error) {
      return { status: loginRequired(error) ? 'login-required' : 'unverified', detail: String(error) };
    }
  }

  async createSession(config: HarnessSessionConfig): Promise<AcpSession> {
    const cli = this.findCli();
    if (!cli) throw new Error(t('install.cliNotInstalled'));
    const session = new AcpSession(this.id, cli.command, config, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map(session => session.dispose()));
  }
}
