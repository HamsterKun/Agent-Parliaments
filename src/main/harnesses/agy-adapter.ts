import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { EffortLevel, HarnessStatus, ModelInfo, ToolActivity } from '../../shared/types';
import {
  asEffort, asRecord, existingExecutable, findOnPath, firstString, killHarnessTree, runHarnessCommand, spawnHarness,
} from './codex-adapter';
import type { ManagedHarnessLookup } from './harness-distributions';
import type { HarnessAuthStatus } from '../../shared/harness-install';
import { AUTH_TIMEOUT_MS, LOGIN_REQUIRED } from './auth-check';
import { Reopened } from './reopened';
import { readAgyQuota } from './quota';
import type { EngineQuota } from '../../shared/quota';
import type { HarnessAdapter, HarnessAgentSession, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';

import { t } from '../../shared/i18n';
import { readTokenUsage, type TokenUsage } from '../../shared/usage';

const installHint = () => t('harness.agy.installHint');
// An absolute safety cap only: the orchestrator ends turns that finish without saying so or go quiet much sooner.
const TURN_TIMEOUT = 30 * 60_000;
const MODEL_LIST_TIMEOUT_MS = 45_000;

function findAgy(): string | undefined {
  const configured = process.env.AGY_BINARY_PATH;
  const localAppData = process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined;
  return existingExecutable(configured)
    ?? (configured ? findOnPath(configured) : undefined)
    ?? (localAppData ? existingExecutable(path.join(localAppData, 'agy', 'bin', 'agy.exe')) : undefined)
    ?? existingExecutable(path.join(homedir(), '.local', 'bin', 'agy'))
    ?? findOnPath('agy');
}

function parseEfforts(value: unknown): EffortLevel[] {
  const options: unknown[] = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,\/|]+/) : [];
  return [...new Set(options.map(option => asEffort(
    asRecord(option).reasoningEffort ?? asRecord(option).effort ?? asRecord(option).id ?? option,
  )).filter((effort): effort is EffortLevel => effort !== undefined))];
}

const slugPattern = /^[\w.]+(?:[-/:][\w.]+)+$/;
const EFFORT_ORDER: EffortLevel[] = ['low', 'medium', 'high', 'xhigh'];
const EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh)$/i;
const DISPLAY_EFFORT_SUFFIX_RE = /\s*\((?:low|medium|high|xhigh)\)\s*$/i;

export interface ParsedAgyCatalog {
  models: ModelInfo[];
  variantSlugs: Map<string, Partial<Record<EffortLevel, string>>>;
}

function sortEfforts(efforts: Iterable<EffortLevel>): EffortLevel[] {
  const unique = new Set(efforts);
  return EFFORT_ORDER.filter(level => unique.has(level));
}

export function parseAgyCatalog(output: string): ParsedAgyCatalog {
  const clean = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim();
  const models = new Map<string, ModelInfo>();
  const variantSlugs = new Map<string, Partial<Record<EffortLevel, string>>>();

  function add(value: unknown): void {
    const model = asRecord(value);
    const rawId = firstString(model.id, model.slug, model.modelId, model.model_id, model.model, value)?.trim();
    if (!rawId || /\s/.test(rawId)) return;

    const rawDisplay = firstString(model.displayName, model.display_name, model.name);
    const suffixMatch = EFFORT_SUFFIX_RE.exec(rawId);
    const fixedEffort = asEffort(suffixMatch?.[1]);

    if (fixedEffort && suffixMatch) {
      const baseId = rawId.slice(0, -suffixMatch[0].length);
      if (baseId) {
        const cleanDisplay = rawDisplay?.replace(DISPLAY_EFFORT_SUFFIX_RE, '').trim() || baseId;
        const slugs = variantSlugs.get(baseId) ?? {};
        slugs[fixedEffort] = rawId;
        variantSlugs.set(baseId, slugs);

        const existing = models.get(baseId);
        const mergedEfforts = sortEfforts([...(existing?.efforts ?? []), fixedEffort]);
        const preferred = existing?.defaultEffort;
        models.set(baseId, {
          id: baseId,
          displayName: existing?.displayName && existing.displayName !== baseId ? existing.displayName : cleanDisplay,
          efforts: mergedEfforts,
          defaultEffort: preferred && mergedEfforts.includes(preferred)
            ? preferred
            : mergedEfforts.find(effort => effort === 'medium')
              ?? mergedEfforts.find(effort => effort === 'high')
              ?? mergedEfforts[0],
          description: existing?.description ?? firstString(model.description),
        });
        return;
      }
    }

    const supported = model.efforts ?? model.supportedReasoningEfforts ?? model.reasoningEfforts ?? model.supported_efforts;
    const efforts: EffortLevel[] = supported === undefined ? ['low', 'medium', 'high'] : sortEfforts(parseEfforts(supported));
    const preferred = asEffort(model.defaultEffort ?? model.defaultReasoningEffort ?? model.default_effort);
    models.set(rawId, {
      id: rawId, displayName: rawDisplay ?? rawId, efforts,
      defaultEffort: preferred && efforts.includes(preferred) ? preferred : efforts.find(effort => effort === 'medium') ?? efforts[0],
      description: firstString(model.description),
    });
  }

  try {
    const value: unknown = JSON.parse(clean);
    const data = asRecord(value).data ?? value;
    const entries = asRecord(data).models ?? data;
    if (Array.isArray(entries)) entries.forEach(add);
    else if (asRecord(entries).id || asRecord(entries).slug || asRecord(entries).model) add(entries);
    return { models: [...models.values()], variantSlugs };
  } catch {
    // agy also prints a table or a list, depending on the version and terminal.
  }

  let columns: string[] = [];
  for (const line of clean.split(/\r?\n/)) {
    const row = line.trim().replace(/^[-*•✓›]\s+/, '').replace(/^[|│┃]\s*|\s*[|│┃]$/g, '');
    const cells = row.split(/\s*[|│┃]\s*|\s{2,}|\t+/).map(cell => cell.replace(/`/g, '').trim());
    const header = cells.map(cell => cell.toLowerCase().replace(/[ _-]/g, ''));
    if (header.some(cell => ['id', 'modelid', 'slug', 'modelslug', 'identifier'].includes(cell))) {
      columns = header;
      continue;
    }
    const idIndex = columns.findIndex(cell => ['id', 'modelid', 'slug', 'modelslug', 'identifier'].includes(cell));
    const nameIndex = columns.findIndex((cell, index) => index !== idIndex && ['name', 'displayname', 'model'].includes(cell));
    const effortIndex = columns.findIndex(cell => /effort/.test(cell));
    const cellIndex = idIndex >= 0 ? idIndex : cells.findIndex(cell => slugPattern.test(cell));
    if (cellIndex >= 0 && slugPattern.test(cells[cellIndex] ?? '')) {
      const label = cells[nameIndex] ?? (idIndex < 0 ? cells.find((cell, index) => index !== cellIndex
        && cell.length > 0 && parseEfforts(cell).length === 0) : undefined);
      const efforts = parseEfforts(cells[effortIndex] ?? cells.slice(cellIndex + 1).join(' '));
      add({ id: cells[cellIndex], displayName: label, efforts: efforts.length ? efforts : undefined });
      continue;
    }
    const inline = /^(?:`?([\w.:/-]+)`?)(?:\s*[—–:]\s*|\s+-\s+|$)(.*)$/.exec(row);
    const parenthetical = /^(.+?)\s+\(([\w.:/-]+)\)(?:\s.*)?$/.exec(row);
    if (inline && slugPattern.test(inline[1])) add({ id: inline[1], displayName: inline[2] });
    else if (parenthetical && slugPattern.test(parenthetical[2])) add({ id: parenthetical[2], displayName: parenthetical[1] });
  }
  return { models: [...models.values()], variantSlugs };
}

export function parseAgyModelsOutput(output: string): ModelInfo[] {
  return parseAgyCatalog(output).models;
}

export interface AgyStreamEvent {
  text?: string;
  thinking?: string;
  tool?: Pick<ToolActivity, 'kind' | 'text'>;
  done?: boolean;
  response?: string;
  aborted?: boolean;
  error?: string;
  usage?: TokenUsage;
}

export function parseAgyStreamLine(line: string): AgyStreamEvent | null {
  let message: Record<string, unknown>;
  try {
    message = asRecord(JSON.parse(line));
  } catch {
    return null;
  }
  const eventName = firstString(message.event, message.type);
  const type = eventName?.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[./-]/g, '_');
  if (!type) return null;
  const payload = asRecord((eventName ? message[eventName] : undefined) ?? message[type] ?? message.data ?? message.payload);
  if (['result', 'done', 'turn_completed', 'turn_complete', 'error'].includes(type)) {
    const status = firstString(payload.status, message.status)?.toLowerCase();
    const error = payload.error ?? message.error;
    const aborted = ['aborted', 'cancelled', 'canceled', 'interrupted'].includes(status ?? '');
    const failed = type === 'error' || ['error', 'failed', 'failure'].includes(status ?? '')
      || Boolean(error) || payload.is_error === true || message.is_error === true;
    return {
      done: true,
      usage: readTokenUsage(payload) ?? readTokenUsage(message),
      response: firstString(payload.response, payload.text, payload.content, message.response, message.text, message.result),
      ...(aborted ? { aborted: true } : failed ? {
        error: firstString(error, asRecord(error).message, payload.message, message.message) ?? 'Antigravity turn failed',
      } : {}),
    };
  }

  const stepType = firstString(payload.step_type, payload.type, message.step_type)?.toLowerCase();
  const delta = asRecord(message.delta ?? payload.delta);
  if (stepType === 'user_input' || message.role === 'user') return null;
  const tool = asRecord(payload.tool_info ?? payload.tool_call ?? payload.toolCall ?? message.tool_call ?? message.tool ?? delta.tool_call);
  if (stepType === 'tool' || type === 'tool' || /tool_(?:call|use|result)/.test(type) || Object.keys(tool).length) {
    const name = firstString(tool.name, tool.tool_name, payload.tool_name, payload.name, message.name, message.tool_name) ?? 'Tool';
    const state = firstString(payload.state, message.status);
    return { tool: { kind: 'tool', text: state ? `${name} (${state})` : name } };
  }

  const thoughtEvent = /think|thought|reasoning/.test(`${type} ${stepType ?? ''} ${firstString(delta.type) ?? ''}`)
    || payload.thought === true || message.thought === true;
  const text = firstString(payload.text_delta, payload.textDelta, message.text_delta, message.textDelta, delta.text, payload.delta, message.delta,
    payload.text, message.text, payload.content, message.content);
  const thinking = firstString(payload.thought_delta, payload.thoughtDelta, payload.thinking_delta, payload.thinkingDelta,
    message.thought_delta, message.thoughtDelta, message.thinking_delta, message.thinkingDelta,
    delta.thinking, delta.thought, thoughtEvent ? text : undefined);
  if (thinking || (!thoughtEvent && text)) return { thinking, text: thoughtEvent ? undefined : text };
  return null;
}

interface AgyTurn {
  result: TurnResult;
  callbacks: TurnCallbacks;
  finish: (error?: Error) => void;
}

class AgySession implements HarnessAgentSession {
  readonly harnessId = 'antigravity';
  private child?: ReturnType<typeof spawnHarness>;
  private cleanup?: Promise<void>;
  private disposed = false;
  private active?: AgyTurn;
  private stderr = '';
  /** Antigravity's own id for the conversation: a later process carries on in it */
  private conversationId?: string;
  private readonly reopened: Reopened;

  constructor(
    private readonly file: string,
    private readonly config: HarnessSessionConfig,
    private readonly launchModelId: string,
    private readonly onDispose: () => void,
  ) {
    this.conversationId = config.resumeId;
    this.reopened = new Reopened(config.resumeId, () => {
      this.conversationId = undefined;
      void this.closeChild();
    });
  }

  get resumeId() { return this.conversationId; }

  get modelId() { return this.config.modelId; }
  get effort() { return this.config.effort; }

  private launch(): NonNullable<AgySession['child']> {
    const child = spawnHarness({ file: this.file, args: [] }, [
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', this.launchModelId, '--effort', this.effort,
      ...(this.config.readableDir ? ['--add-dir', this.config.readableDir] : []),
      ...(this.conversationId ? ['--conversation', this.conversationId] : []),
    ], this.config.cwd);
    this.child = child;
    this.stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      if (this.child === child) this.stderr = (this.stderr + text).slice(-4_096);
    });
    const fail = (error: Error) => {
      if (this.child !== child) return;
      this.active?.finish(error);
      void this.closeChild();
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.on('close', (code, signal) => fail(this.diagnostic(`Antigravity exited (${signal ?? code})`)));
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (this.child !== child) return;
      this.conversationId = /"conversation_id"\s*:\s*"([^"\\]+)"/.exec(line)?.[1] ?? this.conversationId;
      if (!this.active) return;
      const event = parseAgyStreamLine(line);
      if (event) this.onEvent(this.active, event);
    });
    return child;
  }

  private diagnostic(message: string): Error {
    const stderr = this.stderr.trim();
    return new Error(stderr ? `${message}\n${stderr}` : message);
  }

  private onEvent(active: AgyTurn, event: AgyStreamEvent): void {
    if (event.error) {
      active.finish(this.diagnostic(event.error));
      return;
    }
    let text = event.text;
    if (!text && event.response?.startsWith(active.result.text)) text = event.response.slice(active.result.text.length);
    if (text) {
      active.result.text += text;
      active.callbacks.onDelta?.(text);
    }
    if (event.thinking) {
      active.result.thinking += event.thinking;
      active.callbacks.onThinking?.(event.thinking);
    }
    if (event.tool) {
      const activity = { ...event.tool, id: randomUUID(), timestamp: Date.now() };
      active.result.toolEvents.push(activity);
      active.callbacks.onToolActivity?.(activity);
    }
    if (event.aborted) active.result.aborted = true;
    if (event.usage) active.result.usage = event.usage;
    if (event.done) {
      if (event.response !== undefined) active.result.text = event.response;
      active.finish();
    }
  }

  sendTurn(prompt: string, callbacks: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnResult> {
    return this.reopened.send(prompt, callbacks, signal, (text, watched) => this.runTurn(text, watched, signal));
  }

  private async runTurn(prompt: string, callbacks: TurnCallbacks, signal?: AbortSignal): Promise<TurnResult> {
    await this.cleanup;
    if (this.disposed) throw new Error('Antigravity session closed');
    if (this.active) throw new Error('An Antigravity turn is already active');
    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };
    const firstTurn = !this.child;
    const child = this.child ?? this.launch();
    const content = firstTurn && this.config.systemInstructions
      ? `${this.config.systemInstructions}\n\n${prompt}` : prompt;
    const abort = () => { void this.interrupt(); };
    return new Promise<TurnResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.active?.finish(this.diagnostic('Antigravity turn timed out'));
        void this.closeChild();
      }, TURN_TIMEOUT);
      this.active = {
        result, callbacks,
        finish: (error) => {
          this.active = undefined;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve(result);
        },
      };
      signal?.addEventListener('abort', abort, { once: true });
      child.stdin.write(`${JSON.stringify({ event: 'user', message: { content } })}\n`);
    });
  }

  private closeChild(): Promise<void> {
    const child = this.child;
    this.child = undefined;
    if (child) this.cleanup = killHarnessTree(child).finally(() => child.stdin.destroy());
    return this.cleanup ?? Promise.resolve();
  }

  async interrupt(): Promise<void> {
    if (!this.active) return;
    this.active.result.aborted = true;
    this.active.finish();
    await this.closeChild();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    try {
      await this.interrupt();
      await this.closeChild();
    } finally {
      this.onDispose();
    }
  }
}

export class AntigravityAdapter implements HarnessAdapter {
  readonly id = 'antigravity';
  readonly name = 'Google Antigravity';
  readonly shortName = 'Antigravity';
  private readonly sessions = new Set<AgySession>();
  private variantSlugs = new Map<string, Partial<Record<EffortLevel, string>>>();

  constructor(private readonly managed?: ManagedHarnessLookup) {}

  async checkAuth({ cwd }: { cwd: string }): Promise<HarnessAuthStatus> {
    const binary = this.managed?.()?.binaryPath ?? findAgy();
    if (!binary) return 'missing';
    try {
      await runHarnessCommand({ file: binary, args: [] }, ['login', '--status'], AUTH_TIMEOUT_MS, cwd);
      return 'ready';
    } catch (error) {
      const { code, stdout, stderr } = asRecord(error);
      const output = [stdout, stderr].filter(value => typeof value === 'string').join('\n');
      return code === 1 && LOGIN_REQUIRED.test(output) ? 'login-required' : 'unverified';
    }
  }

  async readQuota(): Promise<EngineQuota | undefined> {
    const binary = this.managed?.()?.binaryPath ?? findAgy();
    return binary ? readAgyQuota({ file: binary, args: [] }) : undefined;
  }

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const binaryPath = this.managed?.()?.binaryPath ?? findAgy();
    const base = { id: this.id, name: this.name, shortName: this.shortName, binaryPath, checkedAt: Date.now() } as const;
    if (!binaryPath) return { ...base, availability: 'missing', installHint: installHint(), models: [] };

    const command = { file: binaryPath, args: [] };
    const modelTimeout = options?.timeoutMs ?? MODEL_LIST_TIMEOUT_MS;
    const [versionResult, modelResult] = await Promise.allSettled([
      runHarnessCommand(command, ['--version'], options?.timeoutMs ?? 15_000),
      runHarnessCommand(command, ['models'], modelTimeout),
    ]);
    const version = versionResult.status === 'fulfilled' ? versionResult.value.trim() : undefined;
    const catalog = modelResult.status === 'fulfilled' ? parseAgyCatalog(modelResult.value) : null;
    const models = catalog?.models ?? [];
    if (!models.length) {
      let error = 'Antigravity returned no model identifiers';
      if (modelResult.status === 'rejected') {
        error = asRecord(modelResult.reason).killed === true
          ? t('harness.agy.modelsTimeout', { seconds: Math.ceil(modelTimeout / 1_000) })
          : String(modelResult.reason);
      }
      return { ...base, version, availability: 'error', error, models: [] };
    }
    this.variantSlugs = catalog!.variantSlugs;
    return { ...base, version, availability: 'ready', models };
  }

  private resolveLaunchModelId(modelId: string, effort: EffortLevel): string {
    const variants = this.variantSlugs.get(modelId);
    if (!variants) return modelId;
    return variants[effort] ?? Object.values(variants)[0] ?? modelId;
  }

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const file = this.managed?.()?.binaryPath ?? findAgy();
    if (!file) throw new Error('Antigravity executable not found');
    const launchModelId = this.resolveLaunchModelId(config.modelId, config.effort);
    const session = new AgySession(file, config, launchModelId, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map(session => session.dispose()));
  }
}
