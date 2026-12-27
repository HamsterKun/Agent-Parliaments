import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AntigravityAdapter, parseAgyModelsOutput, parseAgyStreamLine } from '../src/main/harnesses/agy-adapter';
import { existingExecutable, findOnPath, runHarnessCommand, spawnHarness } from '../src/main/harnesses/codex-adapter';

vi.mock('../src/main/harnesses/codex-adapter', async importOriginal => {
  const original = await importOriginal<typeof import('../src/main/harnesses/codex-adapter')>();
  return {
    ...original,
    existingExecutable: vi.fn(original.existingExecutable), findOnPath: vi.fn(original.findOnPath),
    spawnHarness: vi.fn(original.spawnHarness), runHarnessCommand: vi.fn(original.runHarnessCommand),
  };
});

const childScript = String.raw`
const rl = require('node:readline').createInterface({ input: process.stdin });
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');
let turns = 0;
rl.on('line', (line) => {
  const input = JSON.parse(line);
  if (input.event !== 'user') process.exit(2);
  const content = input.message.content;
  if (content.endsWith('exit')) {
    process.stderr.write('authentication required\n', () => process.exit(1));
    return;
  }
  if (content.endsWith('wait')) {
    emit({ event: 'text_delta', text: 'Pending' });
    return;
  }
  const asked = process.argv.includes('--conversation') ? process.argv[process.argv.indexOf('--conversation') + 1] : undefined;
  if (asked === 'gone') {
    emit({event:'result', result:{conversation_id:'gone', status:'ERROR', response:'', error:'conversation "gone" not found'}});
    process.exit(1);
  }
  ++turns;
  emit({event:'step_update', step_update:{conversation_id: asked ?? 'agy-1', step_type:'user_input'}});
  emit({event:'step_update', step_update:{step_type:'agent_thought', text_delta:'Reviewing. '}});
  emit({event:'step_update', step_update:{step_type:'tool', tool_name:'read_file', state:'DONE'}});
  const answer = turns + ': ' + content;
  emit({event:'step_update', step_update:{step_type:'agent_response', state:'ACTIVE', text_delta:answer.slice(0, 4)}});
  emit({event:'step_update', step_update:{step_type:'agent_response', state:'DONE', text_delta:answer.slice(4)}});
  emit({event:'result', result:{status:'SUCCESS', response:answer}});
});`;

describe('Antigravity adapter', () => {
  let adapter: AntigravityAdapter;

  beforeEach(() => {
    adapter = new AntigravityAdapter();
    vi.stubEnv('AGY_BINARY_PATH', process.execPath);
    vi.mocked(spawnHarness).mockImplementation((_command, _args, cwd) => spawn(process.execPath, ['-e', childScript], {
      cwd, stdio: 'pipe', detached: process.platform !== 'win32', windowsHide: true,
    }));
  });

  afterEach(async () => {
    await adapter.dispose();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  function session() {
    return adapter.createSession({
      sessionKey: 's', memberId: 'm', memberName: 'Antigravity', modelId: 'gemini-4-neon', effort: 'high',
      cwd: process.cwd(), sandbox: 'read-only', systemInstructions: 'Ground the proposal.',
    });
  }

  it('explains when the model list times out after Antigravity is detected', async () => {
    vi.mocked(runHarnessCommand)
      .mockResolvedValueOnce('1.5.29')
      .mockRejectedValueOnce(Object.assign(new Error('Fetching available models...'), { killed: true }));
    await expect(adapter.probe()).resolves.toMatchObject({
      version: '1.5.29', availability: 'error', error: expect.stringContaining('45'), models: [],
    });
  });

  it('distinguishes a signed-out CLI from an unavailable auth check', async () => {
    const run = vi.mocked(runHarnessCommand);
    run.mockRejectedValueOnce(Object.assign(new Error(), { code: 1, stdout: 'Not signed in.' }));
    run.mockRejectedValueOnce(Object.assign(new Error(), { code: 1, stderr: 'unknown flag: --status' }));
    await expect(adapter.checkAuth({ cwd: process.cwd() })).resolves.toBe('login-required');
    await expect(adapter.checkAuth({ cwd: process.cwd() })).resolves.toBe('unverified');
  });

  it('reads JSON, a Markdown/terminal table, and human-readable model lists', () => {
    expect(parseAgyModelsOutput(JSON.stringify({ models: [
      { slug: 'gemini-4-neon', display_name: 'Neon', supported_efforts: ['low', 'xhigh'], default_effort: 'xhigh' },
      'gemini-3.8-flash', { id: 'auto', efforts: [] },
    ] }))).toMatchObject([
      { id: 'gemini-4-neon', displayName: 'Neon', efforts: ['low', 'xhigh'], defaultEffort: 'xhigh' },
      { id: 'gemini-3.8-flash', efforts: ['low', 'medium', 'high'] }, { id: 'auto', efforts: [] },
    ]);
    expect(parseAgyModelsOutput('│ Display Name │ Model ID │ Effort │\n│ Neon │ gemini-4-neon │ low, high │'))
      .toMatchObject([{ id: 'gemini-4-neon', displayName: 'Neon', efforts: ['low', 'high'] }]);
    expect(parseAgyModelsOutput([
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)',
      'gemini-4-neon-low\tGemini 4 Neon (Low)',
      'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
    ].join('\n'))).toMatchObject([
      { id: 'gemini-4-neon', displayName: 'Gemini 4 Neon', efforts: ['low', 'high', 'xhigh'], defaultEffort: 'high' },
      { id: 'gemini-pro-orchestrator-neon', displayName: 'Orchestrator (Neon)', efforts: ['low', 'medium', 'high'] },
    ]);
    expect(parseAgyModelsOutput('Available models:\n- gemini-3.8-flash — Flash\n* Neon (gemini-4-neon)\nAPI credentials required'))
      .toMatchObject([{ id: 'gemini-3.8-flash', displayName: 'Flash' }, { id: 'gemini-4-neon', displayName: 'Neon' }]);
    expect(parseAgyModelsOutput('Please sign in first.')).toEqual([]);
  });

  it('parses stream variants, terminal status and malformed lines', () => {
    expect(parseAgyStreamLine('{oops')).toBeNull();
    expect(parseAgyStreamLine('{"event":"step_update","step_update":{"step_type":"user_input","text_delta":"echo"}}')).toBeNull();
    expect(parseAgyStreamLine('{"type":"text_delta","delta":{"text":"response"}}')).toMatchObject({ text: 'response' });
    expect(parseAgyStreamLine('{"type":"thought_delta","delta":"thinking"}')).toMatchObject({ thinking: 'thinking' });
    expect(parseAgyStreamLine('{"event":"tool_call","tool_call":{"name":"read_file"}}')).toMatchObject({ tool: { kind: 'tool', text: 'read_file' } });
    expect(parseAgyStreamLine('{"event":"result","result":{"status":"ERROR","error":{"message":"not logged in"}}}'))
      .toMatchObject({ done: true, error: 'not logged in' });
    expect(parseAgyStreamLine('{"type":"turn_completed","status":"cancelled"}')).toMatchObject({ done: true, aborted: true });
    expect(parseAgyStreamLine('{"event":"done","response":"final answer"}')).toMatchObject({ done: true, response: 'final answer' });
  });

  it('returns no candidate models when missing and uses the installed CLI catalog when present', async () => {
    vi.mocked(existingExecutable).mockReturnValue(undefined);
    vi.mocked(findOnPath).mockReturnValue(undefined);
    await expect(adapter.probe()).resolves.toMatchObject({
      availability: 'missing', installHint: expect.stringContaining('install.ps1'), models: [],
    });
    vi.mocked(existingExecutable).mockReturnValue(process.execPath);
    vi.mocked(runHarnessCommand)
      .mockResolvedValueOnce('agy 1.5.25\n')
      .mockResolvedValueOnce('gemini-4-neon-low\tGemini 4 Neon (Low)\ngemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\n');
    await expect(adapter.probe()).resolves.toMatchObject({
      availability: 'ready',
      version: 'agy 1.5.25',
      models: [{ id: 'gemini-4-neon', displayName: 'Gemini 4 Neon', efforts: ['low', 'xhigh'] }],
    });
    expect(vi.mocked(runHarnessCommand).mock.calls.map(([, args, timeout]) => [args, timeout])).toEqual([
      [['--version'], 15_000], [['models'], 45_000],
    ]);
    const handle = await adapter.createSession({
      sessionKey: 's', memberId: 'm', memberName: 'Antigravity', modelId: 'gemini-4-neon', effort: 'xhigh',
      cwd: process.cwd(), sandbox: 'read-only', systemInstructions: '',
    });
    await handle.sendTurn('ping');
    expect(spawnHarness).toHaveBeenCalledWith({ file: process.execPath, args: [] }, [
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', 'gemini-4-neon-xhigh', '--effort', 'xhigh',
    ], process.cwd());
    await handle.dispose();
  });

  it('keeps stdin open and injects system instructions on only the first turn', async () => {
    const handle = await session();
    const onDelta = vi.fn();
    const onThinking = vi.fn();
    const onToolActivity = vi.fn();
    await expect(handle.sendTurn('first', { onDelta, onThinking, onToolActivity })).resolves.toMatchObject({
      text: '1: Ground the proposal.\n\nfirst', thinking: 'Reviewing. ',
    });
    expect(onDelta.mock.calls).toEqual([['1: G'], ['round the proposal.\n\nfirst']]);
    expect(onThinking).toHaveBeenCalledWith('Reviewing. ');
    expect(onToolActivity).toHaveBeenCalledWith(expect.objectContaining({ text: 'read_file (DONE)' }));
    await expect(handle.sendTurn('second')).resolves.toMatchObject({ text: '2: second' });
    expect(spawnHarness).toHaveBeenCalledExactlyOnceWith({ file: process.execPath, args: [] }, [
      '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', 'gemini-4-neon', '--effort', 'high',
    ], process.cwd());
    await handle.dispose();
    await expect(handle.sendTurn('closed')).rejects.toThrow('session closed');
  });

  it('reopens its conversation by id, and begins a new one when Antigravity no longer has it', async () => {
    vi.mocked(spawnHarness).mockImplementation((_command, args, cwd) => spawn(process.execPath, ['-e', childScript, '--', ...args], {
      cwd, stdio: 'pipe', detached: process.platform !== 'win32', windowsHide: true,
    }));
    const open = (resumeId?: string) => adapter.createSession({
      sessionKey: 's', memberId: 'm', memberName: 'Antigravity', modelId: 'gemini-4-neon', effort: 'high',
      cwd: process.cwd(), sandbox: 'read-only', systemInstructions: '', resumeId,
    });
    const first = await open();
    await first.sendTurn('one');
    expect(first.resumeId).toBe('agy-1');
    await first.dispose();
    const again = await open('agy-1');
    await again.sendTurn('two', { restartPrompt: 'never sent' });
    expect(vi.mocked(spawnHarness).mock.calls.at(-1)![1].slice(-2)).toEqual(['--conversation', 'agy-1']);
    const lost = await open('gone');
    await expect(lost.sendTurn('only what is new', { restartPrompt: 'everything' })).resolves.toMatchObject({ text: '1: everything' });
    expect(vi.mocked(spawnHarness).mock.calls.at(-1)![1]).not.toContain('--conversation');
    expect(lost.resumeId).toBe('agy-1');
  });

  it('stops an active process, waits for cleanup, and reports stderr on an unexpected exit', async () => {
    const handle = await session();
    const abort = new AbortController();
    await expect(handle.sendTurn('wait', { onDelta: () => abort.abort() }, abort.signal)).resolves.toMatchObject({ aborted: true });
    await expect(handle.sendTurn('exit')).rejects.toThrow('authentication required');
    expect(spawnHarness).toHaveBeenCalledTimes(2);
    await handle.dispose();
  });
});
