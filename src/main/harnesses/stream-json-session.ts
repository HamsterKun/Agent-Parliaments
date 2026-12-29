import { QuotaError } from './quota';
import { readTokenUsage, type TokenUsage } from '../../shared/usage';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import type { ChatAttachment, EffortLevel, HarnessId, ToolActivity } from '../../shared/types';
import { asRecord, firstString, killHarnessTree, spawnHarness, type HarnessCommand } from './codex-adapter';
import type { HarnessAgentSession, HarnessSessionConfig, TurnCallbacks, TurnResult } from './types';

// An absolute safety cap only: the orchestrator ends turns that finish without saying so or go quiet much sooner.
const TURN_TIMEOUT = 30 * 60_000;

function mapToolKind(name: string): ToolActivity['kind'] {
  const lower = name.toLowerCase();
  if (lower.includes('bash') || lower.includes('shell') || lower.includes('exec')) return 'cmd';
  if (lower.includes('edit') || lower.includes('write') || lower.includes('patch')) return 'patch';
  if (lower.includes('search') || lower.includes('grep') || lower.includes('glob') || lower.includes('fetch')) {
    return 'search';
  }
  if (lower.includes('todo') || lower.includes('plan')) return 'plan';
  return 'tool';
}

export interface StreamJsonEvent {
  text?: string;
  thinking?: string;
  tool?: Pick<ToolActivity, 'kind' | 'text'>;
  assistantText?: string;
  assistantThinking?: string;
  assistantTools?: Array<Pick<ToolActivity, 'kind' | 'text'>>;
  toolPermissionRequestId?: string;
  /** The CLI's id for the conversation, which --resume continues */
  sessionId?: string;
  done?: boolean;
  response?: string;
  aborted?: boolean;
  error?: string;
  usage?: TokenUsage;
}

export function parseStreamJsonLine(line: string, name = 'Claude Code'): StreamJsonEvent | null {
  let msg: Record<string, unknown>;
  try {
    msg = asRecord(JSON.parse(line));
  } catch {
    return null;
  }

  const type = firstString(msg.type)?.toLowerCase();
  if (!type) return null;

  if (type === 'system') {
    const sessionId = firstString(msg.session_id);
    return sessionId ? { sessionId } : null;
  }

  if (type === 'control_request' && asRecord(msg.request).subtype === 'can_use_tool') {
    const toolPermissionRequestId = firstString(msg.request_id);
    return toolPermissionRequestId ? { toolPermissionRequestId } : null;
  }

  if (type === 'stream_event') {
    const event = asRecord(msg.event);
    const eventType = firstString(event.type)?.toLowerCase();
    if (eventType === 'content_block_delta') {
      const delta = asRecord(event.delta);
      const deltaType = firstString(delta.type)?.toLowerCase();
      if (deltaType === 'text_delta') {
        const text = firstString(delta.text);
        return text ? { text } : null;
      }
      if (deltaType === 'thinking_delta') {
        const thinking = firstString(delta.thinking, delta.text);
        return thinking ? { thinking } : null;
      }
      return null;
    }
    if (eventType === 'content_block_start') {
      const block = asRecord(event.content_block);
      if (firstString(block.type)?.toLowerCase() === 'tool_use') {
        const name = firstString(block.name) ?? 'Tool';
        return { tool: { kind: mapToolKind(name), text: name } };
      }
    }
    return null;
  }

  if (type === 'assistant') {
    const inner = asRecord(msg.message);
    const content = inner.content;
    if (!Array.isArray(content)) return null;
    let assistantText = '';
    let assistantThinking = '';
    const assistantTools: Array<Pick<ToolActivity, 'kind' | 'text'>> = [];
    for (const rawBlock of content) {
      const block = asRecord(rawBlock);
      const blockType = firstString(block.type)?.toLowerCase();
      if (blockType === 'text') {
        assistantText += firstString(block.text) ?? '';
      } else if (blockType === 'thinking') {
        assistantThinking += firstString(block.thinking, block.text) ?? '';
      } else if (blockType === 'tool_use') {
        const name = firstString(block.name) ?? 'Tool';
        assistantTools.push({ kind: mapToolKind(name), text: name });
      }
    }
    if (!assistantText && !assistantThinking && assistantTools.length === 0) return null;
    return {
      assistantText: assistantText || undefined,
      assistantThinking: assistantThinking || undefined,
      assistantTools: assistantTools.length ? assistantTools : undefined,
    };
  }

  if (type === 'result') {
    const subtype = firstString(msg.subtype)?.toLowerCase() ?? '';
    const isError = msg.is_error === true || subtype.startsWith('error');
    const aborted = subtype.includes('interrupt') || subtype.includes('cancel') || subtype.includes('abort');
    if (aborted) {
      return { done: true, aborted: true };
    }
    if (isError) {
      const errors = Array.isArray(msg.errors) ? msg.errors.filter((x): x is string => typeof x === 'string') : [];
      const errMsg =
        firstString(msg.error, asRecord(msg.error).message, errors.join('; '), msg.result) ??
        `${name} turn failed`;
      return { done: true, error: errMsg };
    }
    return {
      done: true,
      response: firstString(msg.result),
      usage: readTokenUsage(msg),
    };
  }

  if (type === 'error') {
    const errMsg = firstString(asRecord(msg.error).message, msg.error, msg.message) ?? `${name} error`;
    return { done: true, error: errMsg };
  }

  return null;
}

function buildUserPayload(prompt: string, attachments: ChatAttachment[]): Record<string, unknown> {
  const imageBlocks: Array<Record<string, unknown>> = [];
  for (const att of attachments) {
    if (att.kind !== 'image') continue;
    let base64 = '';
    if (att.previewDataUrl) {
      const match = /^data:([^;]+);base64,(.+)$/i.exec(att.previewDataUrl);
      if (match) base64 = match[2];
    } else if (att.path && fs.existsSync(att.path)) {
      try {
        const buf = fs.readFileSync(att.path);
        if (buf.length <= 10 * 1024 * 1024) base64 = buf.toString('base64');
      } catch {
        // Ignore unreadable image
      }
    }
    if (base64) {
      imageBlocks.push({
        type: 'image',
        source: { type: 'base64', media_type: att.mimeType || 'image/png', data: base64 },
      });
    }
  }

  const content =
    imageBlocks.length > 0 ? [{ type: 'text', text: prompt }, ...imageBlocks] : prompt;
  return {
    type: 'user',
    message: { role: 'user', content },
  };
}

/** A turn's output so far; deltas win over the whole-message copies some CLIs also send */
export interface StreamJsonAccumulator {
  result: TurnResult;
  streamedText: boolean;
  streamedThinking: boolean;
  streamedTools: boolean;
}

/** `rate_limit_event`: sent when a plan's limit refuses a request (and, with other statuses, on the way there) */
function refusedByLimit(line: string): { resetsAt?: number } | undefined {
  if (!line.includes('rate_limit_event')) return undefined;
  try {
    const message = asRecord(JSON.parse(line));
    const info = asRecord(message.rate_limit_info);
    if (message.type !== 'rate_limit_event' || info.status !== 'rejected') return undefined;
    const at = typeof info.resetsAt === 'number' ? info.resetsAt : undefined;
    return { resetsAt: at === undefined ? undefined : at < 1e11 ? at * 1000 : at };
  } catch {
    return undefined;
  }
}

/** The CLI no longer has the conversation it was asked to resume (Claude Code and CodeBuddy word it the same) */
const CONVERSATION_LOST = /no conversation found/i;

interface StreamJsonTurn extends StreamJsonAccumulator {
  callbacks: TurnCallbacks;
  finish: (error?: Error) => void;
}

export function newStreamJsonAccumulator(): StreamJsonAccumulator {
  return { result: { text: '', thinking: '', toolEvents: [] }, streamedText: false, streamedThinking: false, streamedTools: false };
}

/**
 * Folds one Claude-Code-style stream-json event into the turn (errors are left to the caller).
 * Returns true when the event ends the turn.
 */
export function applyStreamJsonEvent(active: StreamJsonAccumulator, event: StreamJsonEvent, callbacks: TurnCallbacks): boolean {
  if (event.text) {
    active.streamedText = true;
    active.result.text += event.text;
    callbacks.onDelta?.(event.text);
  }
  if (event.thinking) {
    active.streamedThinking = true;
    active.result.thinking += event.thinking;
    callbacks.onThinking?.(event.thinking);
  }
  if (event.tool) {
    active.streamedTools = true;
    const activity: ToolActivity = { ...event.tool, id: randomUUID(), timestamp: Date.now() };
    active.result.toolEvents.push(activity);
    callbacks.onToolActivity?.(activity);
  }
  if (event.assistantThinking && !active.streamedThinking) {
    active.result.thinking += event.assistantThinking;
    callbacks.onThinking?.(event.assistantThinking);
  }
  if (event.assistantTools && !active.streamedTools) {
    for (const tool of event.assistantTools) {
      const activity: ToolActivity = { ...tool, id: randomUUID(), timestamp: Date.now() };
      active.result.toolEvents.push(activity);
      callbacks.onToolActivity?.(activity);
    }
  }
  if (event.assistantText && !active.streamedText) {
    active.result.text += event.assistantText;
    callbacks.onDelta?.(event.assistantText);
  }
  if (event.aborted) active.result.aborted = true;
  if (event.usage) active.result.usage = event.usage;
  if (!event.done) return false;
  if (event.response !== undefined && !active.result.text) {
    active.result.text = event.response;
    callbacks.onDelta?.(event.response);
  }
  return true;
}

export class StreamJsonSession implements HarnessAgentSession {
  private child?: ReturnType<typeof spawnHarness>;
  private cleanup?: Promise<void>;
  private disposed = false;
  private active?: StreamJsonTurn;
  private stderr = '';
  /** The conversation to continue whenever the CLI is (re)started: the earlier one, then the one the CLI reports */
  private sessionId?: string;
  /** The running CLI was asked to continue a conversation and has not confirmed it yet */
  private resuming = false;
  /** The running CLI was started with --resume */
  private resumed = false;
  private pendingPayload?: string;
  /** The turn's prompt for a conversation that has to be begun again */
  private restartPayload?: string;
  /** Claude Code said the account's allowance is used up, and until when */
  private refused?: { resetsAt?: number };

  constructor(
    readonly harnessId: HarnessId,
    private readonly name: string,
    private readonly command: HarnessCommand,
    private readonly config: HarnessSessionConfig,
    private readonly onDispose: () => void,
    private readonly formatError = (message: string) => message,
    private readonly extraArgs: string[] = [],
    private readonly launchModel = config.modelId,
  ) {
    this.sessionId = config.resumeId;
  }

  get resumeId(): string | undefined {
    return this.sessionId;
  }

  get modelId() {
    return this.config.modelId;
  }

  get effort(): EffortLevel {
    return this.config.effort;
  }

  private launch(): NonNullable<StreamJsonSession['child']> {
    const allowed = [
      // Edits are accepted in acceptEdits mode, but commands still need approval, which nobody is there to give.
      // Windows builds run commands through the PowerShell tool rather than Bash.
      ...(this.config.allowCommands && this.config.sandbox === 'workspace-write' ? ['Bash', 'PowerShell'] : []),
      // So does reading outside the working folder. --add-dir would let Claude Code write there too, and does nothing in CodeBuddy.
      ...(this.config.readableDir ? ['Read', 'Glob', 'Grep'] : []),
    ];
    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model', this.launchModel,
      '--effort', this.effort,
      '--permission-mode', this.config.sandbox === 'workspace-write' ? 'acceptEdits' : 'plan',
      // One argument per tool: CodeBuddy documents a comma-separated list but takes it as the name of a single tool,
      // and so allows nothing
      ...(allowed.length ? ['--allowedTools', ...allowed] : []),
      ...this.extraArgs,
      ...(this.sessionId ? ['--resume', this.sessionId] : []),
    ];
    this.resuming = this.resumed = Boolean(this.sessionId);
    if (this.config.systemInstructions.trim()) {
      args.push('--append-system-prompt', this.config.systemInstructions);
    }

    const child = spawnHarness(this.command, args, this.config.cwd);
    this.child = child;
    this.stderr = '';

    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      if (this.child === child) this.stderr = (this.stderr + text).slice(-4_096);
    });

    const fail = (error: Error) => {
      if (this.child !== child) return;
      if (this.resuming && this.beginAnew()) return;
      this.active?.finish(error);
      void this.closeChild();
    };

    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.on('close', (code, signal) => fail(this.diagnostic(`${this.name} exited (${signal ?? code})`)));

    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (this.child !== child) return;
      this.refused = refusedByLimit(line) ?? this.refused;
      const event = parseStreamJsonLine(line, this.name);
      if (event?.sessionId) {
        this.sessionId = event.sessionId;
        this.resuming = false;
        if (Object.keys(event).length === 1) return;
      }
      if (event?.toolPermissionRequestId) {
        child.stdin.write(`${JSON.stringify({
          type: 'control_response',
          response: {
            subtype: 'success',
            request_id: event.toolPermissionRequestId,
            response: {
              allowed: false,
              behavior: 'deny',
              message: 'Agent Parliaments runs this session without interactive tool approvals.',
            },
          },
        })}\n`);
      } else if (event && this.active) {
        this.onEvent(this.active, event);
      }
    });

    return child;
  }

  private diagnostic(message: string): Error {
    const stderr = this.stderr.trim();
    const text = this.formatError(stderr ? `${message}\n${stderr}` : message);
    return this.refused ? new QuotaError(text, this.refused.resetsAt) : new Error(text);
  }

  /** The earlier conversation is gone (cleared, or kept by another machine): has a new one take the turn */
  private beginAnew(): boolean {
    const { child } = this;
    const payload = this.restartPayload ?? this.pendingPayload;
    if (!child || !this.active || payload === undefined) return false;
    this.sessionId = undefined;
    this.child = undefined;
    void killHarnessTree(child).finally(() => child.stdin.destroy());
    this.launch().stdin.write(payload);
    return true;
  }

  private onEvent(active: StreamJsonTurn, event: StreamJsonEvent): void {
    if (event.error) {
      // Reported as an ordinary error, by a CLI that may well stay open afterwards
      if (this.resumed && CONVERSATION_LOST.test(event.error) && this.beginAnew()) return;
      active.finish(this.diagnostic(event.error));
      return;
    }
    if (applyStreamJsonEvent(active, event, active.callbacks)) active.finish();
  }

  async sendTurn(
    prompt: string,
    callbacks: TurnCallbacks = {},
    signal?: AbortSignal,
    attachments: ChatAttachment[] = [],
  ): Promise<TurnResult> {
    await this.cleanup;
    if (this.disposed) throw new Error(`${this.name} session closed`);
    if (this.active) throw new Error(`A ${this.name} turn is already active`);

    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };

    const child = this.child ?? this.launch();
    this.refused = undefined;
    const payload = buildUserPayload(prompt, attachments);
    const abort = () => {
      void this.interrupt();
    };

    return new Promise<TurnResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.active?.finish(this.diagnostic(`${this.name} turn timed out`));
        void this.closeChild();
      }, TURN_TIMEOUT);

      this.active = {
        result,
        callbacks,
        streamedText: false,
        streamedThinking: false,
        streamedTools: false,
        finish: (error) => {
          this.active = undefined;
          this.pendingPayload = undefined;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve(result);
        },
      };

      signal?.addEventListener('abort', abort, { once: true });
      this.pendingPayload = `${JSON.stringify(payload)}\n`;
      this.restartPayload = callbacks.restartPrompt === undefined ? undefined
        : `${JSON.stringify(buildUserPayload(callbacks.restartPrompt, attachments))}\n`;
      child.stdin.write(this.pendingPayload);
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
