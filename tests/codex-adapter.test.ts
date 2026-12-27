import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCodexSandboxPolicy, cmdShimCommand, CodexAdapter, codexSandboxArgs, decodeConsoleOutput, launchSpec, quoteWindowsArg, runHarnessCommand, parseCodexModels } from '../src/main/harnesses/codex-adapter';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

const realSpawn = (await vi.importActual<typeof import('node:child_process')>('node:child_process')).spawn;

it('runs JS probes in Node mode under Electron while preserving the command environment', async () => {
  const versions = process.versions;
  Object.defineProperty(process, 'versions', { configurable: true, value: { ...versions, electron: 'test' } });
  try {
    const output = await runHarnessCommand({ file: process.execPath, args: [], env: { ...process.env, AP_TEST: 'ok' } },
      ['-p', 'process.env.ELECTRON_RUN_AS_NODE + process.env.AP_TEST'], 5000);
    expect(output.trim()).toBe('1ok');
  } finally {
    Object.defineProperty(process, 'versions', { configurable: true, value: versions });
  }
});

const server = String.raw`
const fs = require('node:fs');
const rl = require('node:readline').createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const notify = (method, params) => send({ method, params });
let turn = 0;
let pendingApprovals = 0;
const completed = (status) => notify('turn/completed', { threadId: 'thread-1', turn: { id: String(turn), status } });
rl.on('line', line => {
  fs.appendFileSync(process.env.PARLIAMENT_CODEX_FIXTURE_LOG, line + '\n');
  const request = JSON.parse(line);
  const { method, params, id } = request;
  const reply = (result) => send({ id, result });
  switch (method) {
    case 'initialize': reply({}); break;
    case 'account/read': reply(JSON.parse(process.env.PARLIAMENT_CODEX_FIXTURE_ACCOUNT)); break;
    case 'model/list':
      if (process.env.PARLIAMENT_CODEX_FIXTURE_TIMEOUT === '1') break;
      if (!params.cursor) reply({ data: [{ id: 'codex-a', displayName: 'Codex A' }], nextCursor: 'next' });
      else reply({ data: [{ model: 'codex-b' }], nextCursor: null });
      break;
    case 'thread/start': reply({ thread: { id: 'thread-1' } }); break;
    case 'thread/resume':
      if (params.threadId === 'thread-1') reply({ thread: { id: 'thread-1' } });
      else send({ id, error: { code: -32600, message: 'thread not found' } });
      break;
    case 'turn/start': {
      ++turn;
      const context = { threadId: 'thread-1', turnId: String(turn) };
      notify('turn/started', { threadId: 'thread-1', turn: { id: String(turn) } });
      if (params.input[0].text === 'stream') {
        process.stdout.write('non-protocol diagnostic\n');
        notify('item/agentMessage/delta', { ...context, turnId: 'wrong-turn', itemId: 'answer', delta: 'ignore' });
        notify('item/reasoning/summaryTextDelta', { ...context, delta: 'Checking.' });
        for (const type of ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch', 'plan']) {
          notify('item/started', { ...context, item: { type } });
          notify('item/completed', { ...context, item: { type, status: 'completed' } });
        }
        notify('item/agentMessage/delta', { ...context, itemId: 'answer', delta: 'Hel' });
        notify('item/agentMessage/delta', { ...context, itemId: 'answer', delta: 'lo' });
        notify('item/completed', { ...context, item: { type: 'agentMessage', id: 'answer', text: 'Hello' } });
        pendingApprovals = 2;
        send({ method: 'item/permissions/requestApproval', id: 'permissions', params: context });
        send({ method: 'item/commandExecution/requestApproval', id: 99, params: context });
      } else if (params.input[0].text === 'fallback') {
        notify('item/completed', { ...context, item: { type: 'agentMessage', id: 'answer', text: 'No deltas' } });
        completed('completed');
      } else if (params.input[0].text === 'several') {
        notify('item/agentMessage/delta', { ...context, itemId: 'plan', delta: 'Looking ' });
        notify('item/agentMessage/delta', { ...context, itemId: 'plan', delta: 'first.' });
        notify('item/completed', { ...context, item: { type: 'agentMessage', id: 'plan', text: 'Looking first.' } });
        notify('item/agentMessage/delta', { ...context, itemId: 'answer', delta: 'Done.' });
        notify('item/completed', { ...context, item: { type: 'agentMessage', id: 'late', text: 'All checked.' } });
        completed('completed');
      }
      reply({ turn: { id: String(turn) } });
      break;
    }
    case 'turn/interrupt': reply({}); completed('interrupted'); break;
    default:
      if (id === 'permissions' || id === 99) {
        if (--pendingApprovals === 0) completed('completed');
      }
  }
});`;

describe('Codex app-server adapter', () => {
  let dir: string;
  let log: string;
  let adapter: CodexAdapter;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'parliament-codex-'));
    log = path.join(dir, 'server.jsonl');
    const entry = path.join(dir, 'codex.cjs');
    writeFileSync(entry, server, { mode: 0o755 });
    vi.stubEnv('CODEX_BINARY_PATH', entry);
    vi.stubEnv('PARLIAMENT_CODEX_FIXTURE_LOG', log);
    adapter = new CodexAdapter();
  });

  afterEach(async () => {
    await adapter.dispose();
    vi.mocked(spawn).mockReset();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  function requests() {
    return readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  }

  function session(contextWindow?: number, resumeId?: string) {
    return adapter.createSession({
      sessionKey: 's', memberId: 'm', memberName: 'Codex', modelId: 'codex-a', effort: 'medium', cwd: dir,
      sandbox: 'workspace-write', systemInstructions: 'Chair the meeting.', contextWindow, resumeId,
    });
  }

  it('keeps the messages of one turn apart', async () => {
    const session = await adapter.createSession({
      sessionKey: 's', memberId: 'm', memberName: 'Member', modelId: 'codex-a', effort: 'low', cwd: dir, sandbox: 'read-only', systemInstructions: '',
    });
    const deltas: string[] = [];
    const result = await session.sendTurn('several', { onDelta: delta => deltas.push(delta) });
    expect(result.text).toBe('Looking first.\n\nDone.\n\nAll checked.');
    expect(deltas.join('')).toBe(result.text);
  });

  it('continues an earlier thread, and starts a new one when Codex no longer has it', async () => {
    const resumed = await session(undefined, 'thread-1');
    expect(resumed.resumeId).toBe('thread-1');
    expect(requests().map(request => request.method)).not.toContain('thread/start');
    expect(requests()).toContainEqual(expect.objectContaining({ method: 'thread/resume',
      params: expect.objectContaining({ threadId: 'thread-1', sandbox: 'workspace-write', developerInstructions: 'Chair the meeting.' }) }));
    const fresh = await session(undefined, 'thread-gone');
    expect(fresh.resumeId).toBe('thread-1');
    expect(requests().map(request => request.method)).toContain('thread/start');
    // A new thread is given the prompt that does not rely on the old one; the turns after it are ordinary again
    await fresh.sendTurn('only what is new', { restartPrompt: 'fallback' });
    await fresh.sendTurn('fallback', { restartPrompt: 'several' });
    await resumed.sendTurn('fallback', { restartPrompt: 'several' });
    const sent = requests().filter(request => request.method === 'turn/start').map(request => request.params.input[0].text);
    expect(sent).toEqual(['fallback', 'fallback', 'fallback']);
  });

  it.each([
    [{ account: null, requiresOpenaiAuth: true }, 'login-required'],
    [{ account: { type: 'apiKey' }, requiresOpenaiAuth: true }, 'ready'],
    [{ account: null, requiresOpenaiAuth: false }, 'ready'],
  ])('checks Codex authentication before opening a thread (%j)', async (account, expected) => {
    vi.stubEnv('PARLIAMENT_CODEX_FIXTURE_ACCOUNT', JSON.stringify(account));
    await expect(adapter.checkAuth({ cwd: dir })).resolves.toBe(expected);
    expect(requests()).toContainEqual(expect.objectContaining({ method: 'account/read', params: { refreshToken: false } }));
    expect(requests().map(request => request.method)).not.toContain('thread/start');
  });

  it('normalizes model IDs and reasoning effort fields and constrains the workspace policy', () => {
    expect(parseCodexModels({ data: [
      { id: 'a', model: 'alias', displayName: 'Alpha', supportedReasoningEfforts: [
        'low', { reasoningEffort: 'xhigh' }, { effort: 'low' }, 'unsupported',
      ], defaultReasoningEffort: 'xhigh' },
      { slug: 'b' }, { model: 'c' }, { id: 'hidden', hidden: true }, null, {},
    ] })).toMatchObject([
      { id: 'a', displayName: 'Alpha', efforts: ['low', 'xhigh'], defaultEffort: 'xhigh' },
      { id: 'b', displayName: 'b' }, { id: 'c', displayName: 'c' },
    ]);
    expect(buildCodexSandboxPolicy('read-only', dir)).toMatchObject({ type: 'readOnly' });
    expect(buildCodexSandboxPolicy('workspace-write', dir)).toMatchObject({
      type: 'workspaceWrite', writableRoots: [dir], networkAccess: false,
    });
  });

  it('initializes the connection before reading the paginated model catalog', async () => {
    const status = await adapter.probe();
    expect(status.availability).toBe('ready');
    expect(status.models.map(model => model.id)).toEqual(['codex-a', 'codex-b']);
    expect(requests()).toMatchObject([
      { jsonrpc: '2.0', method: 'initialize', params: { clientInfo: { name: 'agent-parliaments', version: '0.1.0' }, capabilities: {} } },
      { jsonrpc: '2.0', method: 'initialized', params: {} },
      { method: 'model/list', params: {} }, { method: 'model/list', params: { cursor: 'next' } },
    ]);
  });

  it('tries an existing alternative after a launch denied by Windows', async () => {
    const denied = path.join(dir, 'blocked-codex.exe');
    writeFileSync(denied, 'Fixture for an executable Windows refuses to run');
    const fallback = process.env.CODEX_BINARY_PATH;
    adapter = new CodexAdapter(() => ({ binaryPath: denied }));
    vi.mocked(spawn).mockImplementation((command, args, options) => {
      if (command === denied) throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
      return realSpawn(command, args, options);
    });

    await expect(adapter.probe()).resolves.toMatchObject({ availability: 'ready', binaryPath: fallback });
    expect(spawn).toHaveBeenCalledWith(denied, ['app-server', '--stdio'], expect.anything());
    vi.stubEnv('PARLIAMENT_CODEX_FIXTURE_ACCOUNT', JSON.stringify({ account: { type: 'apiKey' }, requiresOpenaiAuth: true }));
    await expect(adapter.checkAuth({ cwd: dir })).resolves.toBe('ready');
    const handle = await session();
    await expect(handle.sendTurn('fallback')).resolves.toMatchObject({ text: 'No deltas' });
  });

  it.skipIf(process.platform !== 'win32')('automatically uses the desktop runtime already extracted to the user directory', async () => {
    const entry = process.env.CODEX_BINARY_PATH!;
    vi.stubEnv('CODEX_BINARY_PATH', undefined);
    vi.stubEnv('LOCALAPPDATA', dir);
    const folder = path.join(dir, 'OpenAI', 'Codex', 'bin', 'installed-runtime');
    mkdirSync(folder, { recursive: true });
    const localRuntime = path.join(folder, 'codex.exe');
    writeFileSync(localRuntime, 'Fixture for the CLI shipped with Codex Desktop');
    vi.mocked(spawn).mockImplementation((command, args, options) => command === localRuntime
      ? realSpawn(process.execPath, [entry, ...args], options)
      : realSpawn(command, args, options));

    await expect(adapter.probe()).resolves.toMatchObject({ availability: 'ready', binaryPath: localRuntime });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('returns a probe error when model/list is silent', async () => {
    vi.stubEnv('PARLIAMENT_CODEX_FIXTURE_TIMEOUT', '1');
    await expect(adapter.probe({ timeoutMs: 600 })).resolves.toMatchObject({
      availability: 'error', error: 'Codex model/list timed out', models: [],
    });
  });

  it('streams the correct turn, reports tools, declines requests, and reuses the thread', async () => {
    const handle = await session(240_000);
    const onDelta = vi.fn();
    const onThinking = vi.fn();
    const onToolActivity = vi.fn();
    const result = await handle.sendTurn('stream', { onDelta, onThinking, onToolActivity });
    expect(result).toMatchObject({ text: 'Hello', thinking: 'Checking.' });
    expect(onDelta.mock.calls).toEqual([['Hel'], ['lo']]);
    expect(onThinking).toHaveBeenCalledWith('Checking.');
    expect(result.toolEvents.map(event => event.kind)).toEqual(['cmd', 'cmd', 'patch', 'patch', 'tool', 'tool', 'search', 'search', 'plan', 'plan']);
    expect(onToolActivity).toHaveBeenCalledTimes(10);
    await expect(handle.sendTurn('fallback')).resolves.toMatchObject({ text: 'No deltas' });
    expect(requests()).toEqual(expect.arrayContaining([
      expect.objectContaining({ method: 'thread/start', params: {
        cwd: dir, model: 'codex-a', sandbox: 'workspace-write', approvalPolicy: 'never',
        config: { model_reasoning_effort: 'medium', model_context_window: 240_000 }, developerInstructions: 'Chair the meeting.',
      } }),
      expect.objectContaining({ method: 'turn/start', params: expect.objectContaining({
        threadId: 'thread-1', input: [{ type: 'text', text: 'stream', text_elements: [] }], model: 'codex-a', effort: 'medium',
        cwd: dir, approvalPolicy: 'never', sandboxPolicy: expect.objectContaining({ type: 'workspaceWrite' }),
      }) }),
      { jsonrpc: '2.0', id: 'permissions', result: { permissions: {} } },
      { jsonrpc: '2.0', id: 99, result: { decision: 'decline' } },
    ]));
    await handle.dispose();
  });

  it('interrupts a turn even when the signal fires before the turn ID arrives', async () => {
    const handle = await session();
    const abort = new AbortController();
    const turn = handle.sendTurn('wait', {}, abort.signal);
    abort.abort();
    await expect(turn).resolves.toMatchObject({ aborted: true });
    expect(requests()).toContainEqual(expect.objectContaining({
      method: 'turn/interrupt', params: { threadId: 'thread-1', turnId: '1' },
    }));
    await expect(handle.sendTurn('fallback')).resolves.toMatchObject({ text: 'No deltas' });
    await handle.dispose();
  });
});

describe('codexSandboxArgs', () => {
  const logonDenied = { ran: false, output: 'windows sandbox failed: CreateProcessWithLogonW failed: 1385' };

  it('keeps the default sandbox where it runs commands, and off Windows', async () => {
    const probe = vi.fn(async () => ({ ran: true, output: '' }));
    expect(await codexSandboxArgs('codex.exe', 'win32', probe)).toEqual([]);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(await codexSandboxArgs('codex', 'darwin', probe)).toEqual([]);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('falls back to the unelevated sandbox when Windows denies the sandbox user logon', async () => {
    const probe = vi.fn(async (_binary: string, extra: string[]) => extra.length ? { ran: true, output: '' } : logonDenied);
    expect(await codexSandboxArgs('codex.exe', 'win32', probe)).toEqual(['-c', 'windows.sandbox="unelevated"']);
  });

  it('changes nothing for other failures, or when the fallback fails too', async () => {
    expect(await codexSandboxArgs('codex.exe', 'win32', async () => ({ ran: false, output: 'spawn ENOENT' }))).toEqual([]);
    expect(await codexSandboxArgs('codex.exe', 'win32', async () => logonDenied)).toEqual([]);
  });
});

describe('Windows launchers', () => {
  it('quotes arguments the way Node does', () => {
    expect(quoteWindowsArg('')).toBe('""');
    expect(quoteWindowsArg('--help')).toBe('--help');
    expect(quoteWindowsArg('C:\\Program Files\\x.cmd')).toBe('"C:\\Program Files\\x.cmd"');
    expect(quoteWindowsArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(quoteWindowsArg('C:\\a b\\')).toBe('"C:\\a b\\\\"');
  });

  it('wraps a .cmd launcher line in one more pair of quotes for cmd /s', () => {
    const launch = launchSpec(cmdShimCommand('C:\\Programs\\DeepSeek Harness\\dsh.cmd'), ['--patch', 'C:\\Users\\John Doe\\p.yml', '-']);
    expect(launch.verbatim).toBe(true);
    expect(launch.args).toEqual(['/d', '/s', '/c', '""C:\\Programs\\DeepSeek Harness\\dsh.cmd" --patch "C:\\Users\\John Doe\\p.yml" -"']);
    expect(launchSpec({ file: 'node', args: ['a.js'] }, ['b'])).toEqual({ file: 'node', args: ['a.js', 'b'], verbatim: false });
  });

  it.runIf(process.platform === 'win32')('runs a .cmd launcher whose path and arguments contain spaces', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'parliament shim '));
    try {
      mkdirSync(path.join(dir, 'Deep Seek'));
      const launcher = path.join(dir, 'Deep Seek', 'dsh.cmd');
      writeFileSync(launcher, '@echo off\r\necho [%~1] [%~2]\r\n');
      await expect(runHarnessCommand(cmdShimCommand(launcher), ['--help', 'two words'], 10_000)).resolves.toBe('[--help] [two words]\r\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads output that is not UTF-8 in the Windows console code page', async () => {
    const gbk = Buffer.from([0xb2, 0xbb, 0xca, 0xc7, 0xc4, 0xda, 0xb2, 0xbf, 0xc3, 0xfc, 0xc1, 0xee]);
    await expect(decodeConsoleOutput(gbk, 'win32', async () => 'gbk')).resolves.toBe('不是内部命令');
    await expect(decodeConsoleOutput(Buffer.from('正常 UTF-8'), 'win32', async () => 'gbk')).resolves.toBe('正常 UTF-8');
    await expect(decodeConsoleOutput(gbk, 'linux', async () => 'gbk')).resolves.toContain('\uFFFD');
  });
});
