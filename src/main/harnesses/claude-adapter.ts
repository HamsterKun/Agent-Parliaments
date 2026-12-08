import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { ChatAttachment, EffortLevel, HarnessStatus, ModelInfo, ToolActivity } from '../../shared/types';
import {
  asRecord,
  existingExecutable,
  findOnPath,
  firstString,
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
  'PowerShell: irm https://claude.ai/install.ps1 | iex (或 npm i -g @anthropic-ai/claude-code，安装后运行 claude 登录)';
const TURN_TIMEOUT = 5 * 60_000;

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

function resolveClaudeShim(file: string | undefined): string | undefined {
  if (!file || process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return file;
  const dir = path.dirname(file);
  return (
    existingExecutable(path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')) ??
    existingExecutable(path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')) ??
    file
  );
}

export function claudeCommand(binaryPath: string): HarnessCommand {
  if (/\.[cm]?js$/i.test(binaryPath)) {
    return { file: process.execPath, args: [binaryPath] };
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binaryPath)) {
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', binaryPath] };
  }
  return { file: binaryPath, args: [] };
}

function findClaude(): string | undefined {
  const configured = process.env.CLAUDE_BINARY_PATH;
  if (configured) {
    const override = resolveClaudeShim(existingExecutable(configured) ?? findOnPath(configured, true));
    if (override) return override;
  }

  const home = homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    const appData = process.env.APPDATA;
    return (
      existingExecutable(path.join(home, '.local', 'bin', 'claude.exe')) ??
      (localAppData ? existingExecutable(path.join(localAppData, 'Programs', 'claude', 'claude.exe')) : undefined) ??
      (appData
        ? existingExecutable(path.join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')) ??
          existingExecutable(path.join(appData, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'))
        : undefined) ??
      resolveClaudeShim(findOnPath('claude', true))
    );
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

function mapClaudeToolKind(name: string): ToolActivity['kind'] {
  const lower = name.toLowerCase();
  if (lower.includes('bash') || lower.includes('shell') || lower.includes('exec')) return 'cmd';
  if (lower.includes('edit') || lower.includes('write') || lower.includes('patch')) return 'patch';
  if (lower.includes('search') || lower.includes('grep') || lower.includes('glob') || lower.includes('fetch')) {
    return 'search';
  }
  if (lower.includes('todo') || lower.includes('plan')) return 'plan';
  return 'tool';
}

export interface ClaudeStreamEvent {
  text?: string;
  thinking?: string;
  tool?: Pick<ToolActivity, 'kind' | 'text'>;
  assistantText?: string;
  assistantThinking?: string;
  assistantTools?: Array<Pick<ToolActivity, 'kind' | 'text'>>;
  done?: boolean;
  response?: string;
  aborted?: boolean;
  error?: string;
}

export function parseClaudeStreamLine(line: string): ClaudeStreamEvent | null {
  let msg: Record<string, unknown>;
  try {
    msg = asRecord(JSON.parse(line));
  } catch {
    return null;
  }

  const type = firstString(msg.type)?.toLowerCase();
  if (!type) return null;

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
        return { tool: { kind: mapClaudeToolKind(name), text: name } };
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
        assistantTools.push({ kind: mapClaudeToolKind(name), text: name });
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
        'Claude Code turn failed';
      return { done: true, error: errMsg };
    }
    return {
      done: true,
      response: firstString(msg.result),
    };
  }

  if (type === 'error') {
    const errMsg = firstString(asRecord(msg.error).message, msg.error, msg.message) ?? 'Claude Code error';
    return { done: true, error: errMsg };
  }

  return null;
}

function buildClaudeUserPayload(prompt: string, attachments: ChatAttachment[]): Record<string, unknown> {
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

interface ClaudeTurn {
  result: TurnResult;
  callbacks: TurnCallbacks;
  streamedText: boolean;
  streamedThinking: boolean;
  streamedTools: boolean;
  finish: (error?: Error) => void;
}

class ClaudeSession implements HarnessAgentSession {
  readonly harnessId = 'claude';
  private child?: ReturnType<typeof spawnHarness>;
  private cleanup?: Promise<void>;
  private disposed = false;
  private active?: ClaudeTurn;
  private stderr = '';

  constructor(
    private readonly binaryPath: string,
    private readonly config: HarnessSessionConfig,
    private readonly onDispose: () => void,
  ) {}

  get modelId() {
    return this.config.modelId;
  }

  get effort(): EffortLevel {
    return this.config.effort;
  }

  private launch(): NonNullable<ClaudeSession['child']> {
    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model', this.modelId,
      '--effort', this.effort,
      '--permission-mode', this.config.sandbox === 'workspace-write' ? 'acceptEdits' : 'plan',
    ];
    if (this.config.systemInstructions.trim()) {
      args.push('--append-system-prompt', this.config.systemInstructions);
    }

    const child = spawnHarness(claudeCommand(this.binaryPath), args, this.config.cwd);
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
    child.on('close', (code, signal) => fail(this.diagnostic(`Claude Code exited (${signal ?? code})`)));

    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (this.child !== child || !this.active) return;
      const event = parseClaudeStreamLine(line);
      if (event) this.onEvent(this.active, event);
    });

    return child;
  }

  private diagnostic(message: string): Error {
    const stderr = this.stderr.trim();
    return new Error(stderr ? `${message}\n${stderr}` : message);
  }

  private onEvent(active: ClaudeTurn, event: ClaudeStreamEvent): void {
    if (event.error) {
      active.finish(this.diagnostic(event.error));
      return;
    }

    if (event.text) {
      active.streamedText = true;
      active.result.text += event.text;
      active.callbacks.onDelta?.(event.text);
    }
    if (event.thinking) {
      active.streamedThinking = true;
      active.result.thinking += event.thinking;
      active.callbacks.onThinking?.(event.thinking);
    }
    if (event.tool) {
      active.streamedTools = true;
      const activity: ToolActivity = { ...event.tool, id: randomUUID(), timestamp: Date.now() };
      active.result.toolEvents.push(activity);
      active.callbacks.onToolActivity?.(activity);
    }

    if (event.assistantThinking && !active.streamedThinking) {
      active.result.thinking += event.assistantThinking;
      active.callbacks.onThinking?.(event.assistantThinking);
    }
    if (event.assistantTools && !active.streamedTools) {
      for (const tool of event.assistantTools) {
        const activity: ToolActivity = { ...tool, id: randomUUID(), timestamp: Date.now() };
        active.result.toolEvents.push(activity);
        active.callbacks.onToolActivity?.(activity);
      }
    }
    if (event.assistantText && !active.streamedText) {
      active.result.text += event.assistantText;
      active.callbacks.onDelta?.(event.assistantText);
    }

    if (event.aborted) {
      active.result.aborted = true;
    }

    if (event.done) {
      if (event.response !== undefined && !active.result.text) {
        active.result.text = event.response;
        active.callbacks.onDelta?.(event.response);
      }
      active.finish();
    }
  }

  async sendTurn(
    prompt: string,
    callbacks: TurnCallbacks = {},
    signal?: AbortSignal,
    attachments: ChatAttachment[] = [],
  ): Promise<TurnResult> {
    await this.cleanup;
    if (this.disposed) throw new Error('Claude Code session closed');
    if (this.active) throw new Error('A Claude Code turn is already active');

    const result: TurnResult = { text: '', thinking: '', toolEvents: [] };
    if (signal?.aborted) return { ...result, aborted: true };

    const child = this.child ?? this.launch();
    const payload = buildClaudeUserPayload(prompt, attachments);
    const abort = () => {
      void this.interrupt();
    };

    return new Promise<TurnResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.active?.finish(this.diagnostic('Claude Code turn timed out'));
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
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve(result);
        },
      };

      signal?.addEventListener('abort', abort, { once: true });
      child.stdin.write(`${JSON.stringify(payload)}\n`);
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

export class ClaudeAdapter implements HarnessAdapter {
  readonly id = 'claude';
  readonly name = 'Claude Code';
  readonly shortName = 'Claude';
  private readonly sessions = new Set<ClaudeSession>();

  async probe(options?: { timeoutMs?: number }): Promise<HarnessStatus> {
    const binaryPath = findClaude();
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
    try {
      const rawVersion = await runHarnessCommand(claudeCommand(binaryPath), ['--version'], timeout);
      const version = rawVersion.trim().split(/\r?\n/)[0]?.trim() || undefined;
      return {
        ...base,
        version,
        availability: 'ready',
        models: discoverClaudeModels(),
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

  async createSession(config: HarnessSessionConfig): Promise<HarnessAgentSession> {
    const binary = findClaude();
    if (!binary) throw new Error('Claude Code executable not found');
    const session = new ClaudeSession(binary, config, () => this.sessions.delete(session));
    this.sessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((session) => session.dispose()));
  }
}
