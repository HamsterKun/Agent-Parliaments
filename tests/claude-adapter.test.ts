import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { currentUserPath } from '../src/main/harnesses/engine-path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeAdapter, desktopClaudeBinaries, parseClaudeStreamLine } from '../src/main/harnesses/claude-adapter';
import {
  existingExecutable,
  findOnPath,
  runHarnessCommand,
  spawnHarness,
} from '../src/main/harnesses/codex-adapter';

vi.mock('../src/main/harnesses/engine-path', () => ({ currentUserPath: vi.fn(async () => [] as string[]) }));

vi.mock('../src/main/harnesses/codex-adapter', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/main/harnesses/codex-adapter')>();
  return {
    ...original,
    existingExecutable: vi.fn(original.existingExecutable),
    findOnPath: vi.fn(original.findOnPath),
    spawnHarness: vi.fn(original.spawnHarness),
    runHarnessCommand: vi.fn(original.runHarnessCommand),
  };
});

const claudeFixtureScript = String.raw`
const rl = require('node:readline').createInterface({ input: process.stdin });
const emit = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
let turns = 0;
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.type !== 'user') process.exit(2);
  const content = Array.isArray(msg.message.content)
    ? msg.message.content.map(b => b.type === 'image' ? '[IMAGE:' + b.source.media_type + ']' : b.text).join(' ')
    : msg.message.content;
  if (content.endsWith('exit')) {
    process.stderr.write('not logged in\n', () => process.exit(1));
    return;
  }
  if (content.endsWith('wait')) {
    emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Working' } } });
    return;
  }
  ++turns;
  const answer = turns + ': ' + content;
  emit({ type: 'system', subtype: 'init', session_id: 'claude-sess-1' });
  emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Planning. ' } } });
  emit({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'Bash' } } });
  emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: answer.slice(0, 4) } } });
  emit({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: answer.slice(4) } } });
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, result: answer });
});`;

describe('Claude Code adapter', () => {
  let adapter: ClaudeAdapter;

  beforeEach(() => {
    adapter = new ClaudeAdapter();
    vi.stubEnv('CLAUDE_BINARY_PATH', process.execPath);
    vi.mocked(spawnHarness).mockImplementation((_command, _args, cwd) =>
      spawn(process.execPath, ['-e', claudeFixtureScript], {
        cwd,
        stdio: 'pipe',
        detached: process.platform !== 'win32',
        windowsHide: true,
      }),
    );
  });

  afterEach(async () => {
    await adapter.dispose();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('parses stream_event deltas, tool uses, assistant fallback blocks, and result statuses', () => {
    expect(parseClaudeStreamLine('{invalid')).toBeNull();
    expect(
      parseClaudeStreamLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } },
        }),
      ),
    ).toEqual({ text: 'Hi' });
    expect(
      parseClaudeStreamLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Hmm' } },
        }),
      ),
    ).toEqual({ thinking: 'Hmm' });
    expect(
      parseClaudeStreamLine(
        JSON.stringify({
          type: 'stream_event',
          event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'Edit' } },
        }),
      ),
    ).toEqual({ tool: { kind: 'patch', text: 'Edit' } });
    expect(
      parseClaudeStreamLine(
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'thinking', thinking: 'T' }, { type: 'text', text: 'Final' }] },
        }),
      ),
    ).toEqual({ assistantThinking: 'T', assistantText: 'Final', assistantTools: undefined });
    expect(
      parseClaudeStreamLine(
        JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['auth failed'] }),
      ),
    ).toEqual({ done: true, error: 'auth failed' });
  });

  it.runIf(process.platform === 'win32')('uses the refreshed user PATH for probe and auth after installation', async () => {
    vi.stubEnv('CLAUDE_BINARY_PATH', undefined);
    const dir = 'D:/CLI tools/new';
    const binary = path.join(dir, 'claude.exe');
    vi.mocked(currentUserPath).mockResolvedValue([dir]);
    vi.mocked(existingExecutable).mockImplementation(file => file === binary ? binary : undefined);
    vi.mocked(findOnPath).mockReturnValue(undefined);
    vi.mocked(runHarnessCommand).mockResolvedValue('2.1.353');
    await expect(adapter.probe()).resolves.toMatchObject({ availability: 'ready', binaryPath: binary });
    await expect(adapter.checkAuth({ cwd: process.cwd() })).resolves.toBe('ready');
    expect(runHarnessCommand).toHaveBeenLastCalledWith({ file: binary, args: [] }, ['auth', 'status'], expect.any(Number), process.cwd());
  });

  it.runIf(process.platform === 'win32')('finds a custom npm prefix without a PATH shim', async () => {
    vi.stubEnv('CLAUDE_BINARY_PATH', undefined);
    vi.stubEnv('NPM_CONFIG_PREFIX', 'D:/Custom npm');
    const binary = path.join('D:/Custom npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    vi.mocked(existingExecutable).mockImplementation(file => file === binary ? binary : undefined);
    vi.mocked(runHarnessCommand).mockResolvedValue('2.1.353');
    await expect(adapter.probe()).resolves.toMatchObject({ availability: 'ready', binaryPath: binary });
    expect(runHarnessCommand).toHaveBeenCalledWith({ file: process.execPath, args: [binary] }, ['--version'], expect.any(Number));
  });

  it('returns missing with no models when uninstalled, and ready with canonical models when installed', async () => {
    vi.mocked(existingExecutable).mockReturnValue(undefined);
    vi.mocked(findOnPath).mockReturnValue(undefined);
    await expect(adapter.probe()).resolves.toMatchObject({
      id: 'claude',
      availability: 'missing',
      models: [],
      installHint: expect.stringContaining('claude'),
    });

    vi.mocked(existingExecutable).mockReturnValue(process.execPath);
    vi.mocked(runHarnessCommand).mockResolvedValueOnce('2.1.337 (Claude Code)\n');
    await expect(adapter.probe()).resolves.toMatchObject({
      availability: 'ready',
      version: '2.1.337 (Claude Code)',
      models: expect.arrayContaining([
        expect.objectContaining({ id: 'opus', contextWindow: { choices: [1_000_000] } }),
        expect.objectContaining({ id: 'sonnet' }),
        expect.objectContaining({ id: 'haiku' }),
      ]),
    });
  });

  it('continues its conversation with --resume, and starts a new one when the CLI no longer has it', async () => {
    const launches: string[][] = [];
    vi.mocked(spawnHarness).mockImplementation((_command, args, cwd) => {
      launches.push(args);
      const gone = args.includes('--resume') && args[args.indexOf('--resume') + 1] === 'gone';
      return spawn(process.execPath, ['-e', gone ? "process.stderr.write('No conversation found\\n', () => process.exit(1))" : claudeFixtureScript], {
        cwd, stdio: 'pipe', detached: process.platform !== 'win32', windowsHide: true,
      });
    });
    const open = (resumeId?: string) => adapter.createSession({
      sessionKey: 's1', memberId: 'm1', memberName: 'Claude', modelId: 'opus', effort: 'high', cwd: process.cwd(),
      sandbox: 'read-only', systemInstructions: 'Be critical.', resumeId,
    });

    const first = await open();
    expect(first.resumeId).toBeUndefined();
    await expect(first.sendTurn('hello')).resolves.toMatchObject({ text: '1: hello' });
    expect(first.resumeId).toBe('claude-sess-1');
    // A restarted CLI (after an interrupt) carries on in the same conversation
    await first.interrupt();
    await first.dispose();

    const resumed = await open('claude-sess-1');
    await expect(resumed.sendTurn('again')).resolves.toMatchObject({ text: '1: again' });
    expect(launches.at(-1)).toEqual(expect.arrayContaining(['--resume', 'claude-sess-1']));

    launches.length = 0;
    const lost = await open('gone');
    // The new conversation is given the prompt that does not rely on the old one
    await expect(lost.sendTurn('only what is new', { restartPrompt: 'anew' })).resolves.toMatchObject({ text: '1: anew' });
    expect(launches).toHaveLength(2);
    expect(launches[0]).toEqual(expect.arrayContaining(['--resume', 'gone']));
    expect(launches[1]).not.toContain('--resume');
    expect(lost.resumeId).toBe('claude-sess-1');
  });

  it('streams multi-turn NDJSON without duplicating assistant/result text and supports image blocks', async () => {
    const handle = await adapter.createSession({
      sessionKey: 's1',
      memberId: 'm1',
      memberName: 'Claude',
      modelId: 'opus',
      effort: 'high',
      contextWindow: 1_000_000,
      cwd: process.cwd(),
      sandbox: 'read-only',
      systemInstructions: 'Be critical.',
    });

    const onDelta = vi.fn();
    const onThinking = vi.fn();
    const onToolActivity = vi.fn();

    const turn1 = await handle.sendTurn(
      'first',
      { onDelta, onThinking, onToolActivity },
      undefined,
      [
        {
          id: 'img1',
          name: 'ui.png',
          path: 'C:\\ui.png',
          mimeType: 'image/png',
          kind: 'image',
          size: 12,
          previewDataUrl: 'data:image/png;base64,AAAA',
        },
      ],
    );
    expect(turn1).toMatchObject({
      text: '1: first [IMAGE:image/png]',
      thinking: 'Planning. ',
    });
    expect(onDelta.mock.calls).toEqual([['1: f'], ['irst [IMAGE:image/png]']]);
    expect(onThinking).toHaveBeenCalledWith('Planning. ');
    expect(onToolActivity).toHaveBeenCalledWith(expect.objectContaining({ kind: 'cmd', text: 'Bash' }));

    await expect(handle.sendTurn('second')).resolves.toMatchObject({ text: '2: second' });
    expect(spawnHarness).toHaveBeenCalledExactlyOnceWith(
      { file: process.execPath, args: [] },
      [
        '-p',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--model', 'opus[1m]',
        '--effort', 'high',
        '--permission-mode', 'plan',
        '--append-system-prompt', 'Be critical.',
      ],
      process.cwd(),
    );

    const abort = new AbortController();
    await expect(
      handle.sendTurn('wait', { onDelta: () => abort.abort() }, abort.signal),
    ).resolves.toMatchObject({ aborted: true });
    await expect(handle.sendTurn('exit')).rejects.toThrow('not logged in');
    await handle.dispose();
  });
});

describe('Claude desktop app', () => {
  let local: string;
  let roaming: string;
  const put = (...parts: string[]) => {
    const file = path.join(...parts, 'claude.exe');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'fixture', { mode: 0o755 });
    return file;
  };

  beforeEach(() => {
    const root = mkdtempSync(path.join(tmpdir(), 'parliament-claude-'));
    local = path.join(root, 'Local');
    roaming = path.join(root, 'Roaming');
  });

  afterEach(() => {
    rmSync(path.dirname(local), { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('lists its bundled CLIs newest version first, and never the desktop app itself', () => {
    const data = path.join(local, 'Claude-Data', 'claude_abc', 'claude-code');
    const old = put(data, '2.1.99', 'aaaa');
    const latest = put(data, '2.1.354', 'bbbb');
    const flat = put(roaming, 'Claude', 'claude-code', '2.1.100');
    const redirected = put(local, 'Packages', 'Claude_abc', 'LocalCache', 'Roaming', 'Claude', 'claude-code', '2.1.101');
    put(roaming, 'Claude');
    put(data, 'downloading', 'cccc');
    mkdirSync(path.join(data, '2.1.400', 'unfinished'), { recursive: true });
    expect(desktopClaudeBinaries({ LOCALAPPDATA: local, APPDATA: roaming })).toEqual([latest, redirected, flat, old]);
    expect(desktopClaudeBinaries({ LOCALAPPDATA: path.join(local, 'none') })).toEqual([]);
    expect(desktopClaudeBinaries({})).toEqual([]);
  });

  it.runIf(process.platform === 'win32')('is used only when no installed CLI is found', async () => {
    const bundled = put(local, 'Claude-Data', 'claude_abc', 'claude-code', '2.1.354', 'bbbb');
    vi.stubEnv('CLAUDE_BINARY_PATH', undefined);
    vi.stubEnv('LOCALAPPDATA', local);
    vi.stubEnv('APPDATA', roaming);
    vi.mocked(currentUserPath).mockResolvedValue([]);
    vi.mocked(findOnPath).mockReturnValue(undefined);
    vi.mocked(runHarnessCommand).mockResolvedValue('2.1.354 (Claude Code)');
    let installed: string | undefined;
    vi.mocked(existingExecutable).mockImplementation(file => file && [bundled, installed].includes(file) ? file : undefined);
    const adapter = new ClaudeAdapter();
    await expect(adapter.probe()).resolves.toMatchObject({ availability: 'ready', binaryPath: bundled, version: '2.1.354 (Claude Code)' });

    installed = path.join(roaming, 'npm', 'claude.cmd');
    await expect(adapter.probe()).resolves.toMatchObject({ availability: 'ready', binaryPath: installed });
  });
});
