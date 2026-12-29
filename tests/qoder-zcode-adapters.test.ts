import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseQoderModels, QODER_EDITIONS, QoderAdapter, QoderSession } from '../src/main/harnesses/qoder-adapter';
import { scriptBehindShim } from '../src/main/harnesses/oneshot-turn';
import type { HarnessSessionConfig } from '../src/main/harnesses/types';
import { parseZCodeLine, zcodeErrorLines, ZCodeSession } from '../src/main/harnesses/zcode-adapter';
import { t } from '../src/shared/i18n';

/**
 * Fake CLIs: each records its argv and stdin, then prints events in the shape the vendor documents
 * (Qoder: Claude-Code-style stream-json; ZCode: NDJSON ending with a `result` event).
 */
const FAKE_QODER = String.raw`
const fs = require('fs');
const log = process.env.FAKE_LOG;
let input = '';
process.stdin.on('data', d => input += d).on('end', () => {
  fs.appendFileSync(log, JSON.stringify({ argv: process.argv.slice(2), stdin: input }) + '\n');
  const out = o => process.stdout.write(JSON.stringify(o) + '\n');
  if (input.includes('LOGIN')) { out({ type: 'result', subtype: 'error', is_error: true, result: 'Not logged in. Please run /login' }); return; }
  if (input.includes('CRASH')) { process.stderr.write('boom\n'); process.exit(3); }
  out({ type: 'system', subtype: 'init', session_id: 'q-session-1' });
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Considering. ' } } });
  out({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'Bash' } } });
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello ' } } });
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'from Qoder' } } });
  out({ type: 'result', subtype: 'success', result: 'Hello from Qoder', session_id: 'q-session-1', usage: { input_tokens: 10, output_tokens: 5 } });
});`;

const FAKE_ZCODE = String.raw`
const fs = require('fs');
const argv = process.argv.slice(2);
const prompt = argv[argv.indexOf('--prompt') + 1];
const attach = argv.indexOf('--attach') >= 0 ? argv[argv.indexOf('--attach') + 1] : undefined;
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, attachExists: attach ? fs.existsSync(attach) : null,
  attached: attach && fs.existsSync(attach) ? fs.readFileSync(attach, 'utf8').length : 0,
  providerFile: process.env.FAKE_CAPTURE_PROVIDER ? process.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE : undefined,
  providerConfig: process.env.FAKE_CAPTURE_PROVIDER ? JSON.parse(fs.readFileSync(process.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE, 'utf8')) : undefined }) + '\n');
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
// Envelopes as zcode-cli's session-mapper writes them: {type, sessionId, turnId, payload}
const ev = (type, payload) => out({ type, sessionId: 'z-session-7', turnId: 't1', eventId: String(Math.random()), payload });
if (prompt.includes('NOMODEL')) {
  process.stderr.write('ZCode Built-in updated revision=52 source=CDN\nError: Select a model before sending a message (traceId: fa47)\n');
  process.exit(1);
}
if (prompt.includes('FAIL')) {
  ev('turn.failed', { error: { type: 'auth', message: 'Please run zcode login first' }, turnPhase: 'model' });
  process.stderr.write('Error: Please run zcode login first\n');
  process.exit(1);
}
ev('session.created', {});
ev('turn.started', {});
ev('model.streaming', { kind: 'reasoning_delta', delta: 'Planning. ', done: false });
ev('tool.updated', { kind: 'scheduled', toolCallId: 'c1', toolName: 'Bash', input: { command: 'npm test' } });
ev('tool.updated', { kind: 'started', toolCallId: 'c1', toolName: 'Bash' });
ev('tool.updated', { kind: 'result', toolCallId: 'c1', result: {}, duration: 3 });
ev('model.streaming', { kind: 'text_delta', delta: 'Partial ', done: false });
ev('model.streaming', { kind: 'tool_input_delta', delta: '{"a"', done: false });
ev('turn.completed', { response: 'Complete ZCode answer', resultType: 'success' });
out({ type: 'result', sessionId: 'z-session-7', traceId: 'tr', response: 'Complete ZCode answer', eventCount: 9 });`;

let dir: string;
let log: string;
const node = process.execPath;

const config = (overrides: Partial<HarnessSessionConfig> = {}): HarnessSessionConfig => ({
  sessionKey: 's', memberId: 'm', memberName: 'Member', modelId: 'performance', effort: 'high', cwd: dir,
  sandbox: 'read-only', systemInstructions: 'You are Member.', ...overrides,
});
const calls = () => readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'qoder-zcode-'));
  log = path.join(dir, 'calls.jsonl');
  writeFileSync(path.join(dir, 'qoder.cjs'), FAKE_QODER);
  writeFileSync(path.join(dir, 'zcode.cjs'), FAKE_ZCODE);
  process.env.FAKE_LOG = log;
});
afterAll(() => {
  delete process.env.FAKE_LOG;
  rmSync(dir, { recursive: true, force: true });
});

describe('Qoder adapter', () => {
  it('runs one documented headless command per turn and resumes the CLI session afterwards', async () => {
    writeFileSync(log, '');
    const session = new QoderSession({ file: node, args: [path.join(dir, 'qoder.cjs')] }, config(), () => {});
    const seen: string[] = [];
    const first = await session.sendTurn('What is 2+2?', { onDelta: d => seen.push(d), onActivity: () => seen.push('·') });
    expect(first.text).toBe('Hello from Qoder');
    expect(first.thinking).toBe('Considering. ');
    expect(first.toolEvents.map(event => event.text)).toEqual(['Bash']);
    expect(first.usage).toMatchObject({ input: 10, output: 5 });
    expect(seen.filter(item => item === '·').length).toBeGreaterThan(3);

    await session.sendTurn('And 3+3?');
    const [one, two] = calls();
    expect(one.stdin).toBe('What is 2+2?');
    expect(one.argv).toEqual([
      '-p', '--output-format', 'stream-json', '--model', 'performance', '--reasoning-effort', 'high',
      '--permission-mode', 'default', '--cwd', dir, '--append-system-prompt', 'You are Member.',
    ]);
    expect(two.argv.slice(-2)).toEqual(['--resume', 'q-session-1']);
  });

  it('reopens an earlier session by id, and begins a new one when that fails outright', async () => {
    writeFileSync(log, '');
    const open = (resumeId: string) => new QoderSession({ file: node, args: [path.join(dir, 'qoder.cjs')] }, config({ resumeId }), () => {});
    await open('q-session-1').sendTurn('Again', { restartPrompt: 'never sent' });
    expect(calls().map(call => [call.stdin, call.argv.includes('--resume')])).toEqual([['Again', true]]);
    writeFileSync(log, '');
    const lost = open('gone');
    await expect(lost.sendTurn('CRASH', { restartPrompt: 'Everything' })).resolves.toMatchObject({ text: 'Hello from Qoder' });
    expect(calls().map(call => [call.stdin, call.argv.includes('--resume')])).toEqual([['CRASH', true], ['Everything', false]]);
    expect(lost.resumeId).toBe('q-session-1');
  });

  it('lets writers edit and passes attachments by path', () => {
    const session = new QoderSession({ file: node, args: [] }, config({ sandbox: 'workspace-write', modelId: '', contextWindow: 400_000 }), () => {});
    const args = session.argsFor([{ id: 'a', kind: 'document', name: 'spec.md', path: 'C:\\spec.md', size: 1, mimeType: 'text/markdown' }]);
    expect(args).toEqual(expect.arrayContaining(['--permission-mode', 'accept_edits', '--model', 'auto', '--attachment', 'C:\\spec.md']));
    expect(args.slice(args.indexOf('--context-window'), args.indexOf('--context-window') + 2)).toEqual(['--context-window', '400000']);
  });

  it('allows commands by tool for writers in a session that runs them', () => {
    const args = (overrides: Partial<HarnessSessionConfig>) => new QoderSession({ file: node, args: [] }, config(overrides), () => {}).argsFor();
    const allowed = args({ sandbox: 'workspace-write', allowCommands: true });
    const tools = (argv: string[]) => argv.flatMap((arg, index) => (arg === '--allowed-tools' ? [argv[index + 1]] : []));
    expect(tools(allowed)).toEqual(['Bash', 'PowerShell']);
    expect(tools(args({ sandbox: 'workspace-write', allowCommands: true, readableDir: path.dirname(dir) })))
      .toEqual(['Bash', 'PowerShell', 'Read', 'Glob', 'Grep']);
    expect(args({ sandbox: 'workspace-write' })).not.toContain('--allowed-tools');
    expect(args({ allowCommands: true })).not.toContain('--allowed-tools');
  });

  it('reports sign-in problems with a hint, and crashes with the CLI output', async () => {
    const session = new QoderSession({ file: node, args: [path.join(dir, 'qoder.cjs')] }, config(), () => {});
    await expect(session.sendTurn('LOGIN')).rejects.toThrow(/Not logged in[\s\S]*qoder login/);
    await expect(session.sendTurn('CRASH')).rejects.toThrow(`${t('harness.qoder.name')} exited (3)\nboom`);
  });

  it('runs Qoder CN (qoder.cn accounts) as its own engine with the same CLI flags', async () => {
    const session = new QoderSession({ file: node, args: [path.join(dir, 'qoder.cjs')] }, config(), () => {}, QODER_EDITIONS.qodercn);
    expect(session.harnessId).toBe('qodercn');
    const name = t('harness.qodercn.name');
    await expect(session.sendTurn('CRASH')).rejects.toThrow(`${name} exited (3)`);
    const adapter = new QoderAdapter(undefined, QODER_EDITIONS.qodercn);
    expect([adapter.id, adapter.name]).toEqual(['qodercn', name]);
    expect(QODER_EDITIONS.qodercn).toMatchObject({ commands: ['qoderclicn', 'qodercn'], binaryEnv: 'QODERCN_BINARY_PATH', configDir: '.qoder-cn' });
  });

  it('reads display names and keys from --list-models output', () => {
    const long = 'a'.repeat(39) + '…';
    expect(parseQoderModels(`MODEL\nAuto (auto)\n快速 (efficient)\nDeepSeek V4 Pro (deepseek-v4-pro)\nqwen4-max\nCustom Gateway Model (${long})\nWarning: something odd\n`))
      .toEqual([
        { id: 'auto', displayName: 'Auto' },
        { id: 'efficient', displayName: '快速' },
        { id: 'deepseek-v4-pro', displayName: 'DeepSeek V4 Pro' },
        { id: 'qwen4-max', displayName: 'qwen4-max' },
        { id: 'Custom Gateway Model', displayName: 'Custom Gateway Model' },
      ]);
  });
});

describe('ZCode adapter', () => {
  it('passes the prompt as --prompt, reads the result event and resumes by session ID', async () => {
    writeFileSync(log, '');
    const session = new ZCodeSession({ file: node, args: [path.join(dir, 'zcode.cjs')] }, config({ sandbox: 'workspace-write' }), () => {});
    const thinking: string[] = [];
    const first = await session.sendTurn('Short task', { onThinking: d => thinking.push(d) });
    expect(first.text).toBe('Complete ZCode answer');
    expect(thinking).toEqual(['Planning. ']);
    expect(first.toolEvents.map(event => event.text)).toEqual(['Bash: npm test']);

    await session.sendTurn('Follow-up');
    const [one, two] = calls();
    expect(one.argv).toEqual(['--prompt', 'You are Member.\n\nShort task', '--output-format', 'stream-json', '--cwd', dir, '--mode', 'edit']);
    // The system instructions open the first prompt only; later turns resume the session
    expect(two.argv).toEqual(['--prompt', 'Follow-up', '--output-format', 'stream-json', '--cwd', dir, '--mode', 'edit', '--resume', 'z-session-7']);
  });

  it('moves long prompts into an attached file, and removes the file afterwards', async () => {
    writeFileSync(log, '');
    const session = new ZCodeSession({ file: node, args: [path.join(dir, 'zcode.cjs')] }, config(), () => {});
    await session.sendTurn('x'.repeat(20_000));
    const [call] = calls();
    const file = call.argv[call.argv.indexOf('--attach') + 1];
    expect(call.attachExists).toBe(true);
    expect(call.attached).toBeGreaterThan(20_000);
    expect(call.argv[1]).toContain(file);
    expect(call.argv).toEqual(expect.arrayContaining(['--mode', 'plan']));
    expect(existsSync(file)).toBe(false);
  });

  it('sets the selected model context in a private overlay and removes it after each turn', async () => {
    const file = path.join(dir, 'provider_config.json');
    const selection = { providerId: 'provider', modelId: 'model' };
    const source = { schemaVersion: 1, config: { defaultModelSelection: selection, modelConfigRules: {
      manualProviderModelRules: [{ ...selection, config: { properties: { contextWindow: 200_000, supportsImage: true } } }],
    } } };
    writeFileSync(file, JSON.stringify(source));
    writeFileSync(log, '');
    const session = new ZCodeSession({ file: node, args: [path.join(dir, 'zcode.cjs')],
      env: { ...process.env, ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: file, FAKE_CAPTURE_PROVIDER: '1' } },
    config({ contextWindow: 100_000 }), () => {});
    await session.sendTurn('First');
    await session.sendTurn('Second');
    for (const call of calls()) {
      expect(call.providerConfig.config.modelConfigRules.manualProviderModelRules[0].config.properties)
        .toEqual({ contextWindow: 100_000, supportsImage: true });
      expect(call.providerFile).not.toBe(file);
      expect(existsSync(call.providerFile)).toBe(false);
    }
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(source);
  });

  it('surfaces a failed result with a sign-in hint', async () => {
    const session = new ZCodeSession({ file: node, args: [path.join(dir, 'zcode.cjs')] }, config(), () => {});
    await expect(session.sendTurn('FAIL please')).rejects.toThrow(/Please run zcode login first/);
  });

  it('picks the mode that lets writers run commands where the session allows it', () => {
    const mode = (overrides: Partial<HarnessSessionConfig>) => {
      const { args } = new ZCodeSession({ file: node, args: [] }, config(overrides), () => {}).argsFor('Go');
      return args[args.indexOf('--mode') + 1];
    };
    expect(mode({ sandbox: 'workspace-write', allowCommands: true })).toBe('guarded');
    expect(mode({ sandbox: 'workspace-write' })).toBe('edit');
    expect(mode({ allowCommands: true })).toBe('plan');
  });

  it('keeps only the CLI\'s Error lines from stderr, as a sign-in problem when no model is set', async () => {
    const stderr = 'ZCode Built-in updated revision=52 source=CDN\nError: Select a model before sending a message (traceId: fa47)\n';
    expect(zcodeErrorLines(stderr)).toBe('Select a model before sending a message');
    expect(zcodeErrorLines('just progress')).toBeUndefined();
    const session = new ZCodeSession({ file: node, args: [path.join(dir, 'zcode.cjs')] }, config(), () => {});
    const error = await session.sendTurn('NOMODEL').then(() => new Error('no error'), (err: Error) => err);
    expect(error.message).toMatch(/^ZCode exited \(1\)\nSelect a model before sending a message\n/);
    expect(error.message).not.toContain('revision=52');
    expect(error.message).toContain('zcode login');
  });

  it('parses the protocol envelopes and the closing result', () => {
    expect(parseZCodeLine('{"type":"result","sessionId":"a","response":"done"}')).toMatchObject({ done: true, final: 'done', sessionId: 'a' });
    expect(parseZCodeLine('{"type":"model.streaming","payload":{"kind":"text_delta","delta":"hi"}}')).toMatchObject({ text: 'hi' });
    expect(parseZCodeLine('{"type":"turn.failed","payload":{"error":{"message":"rate limited"}}}')).toMatchObject({ error: 'rate limited' });
    // A failed tool call is part of the turn, not a failed turn
    expect(parseZCodeLine('{"type":"tool.updated","payload":{"kind":"error","error":{"message":"no such file"}}}')).toMatchObject({ known: true });
    expect(parseZCodeLine('{"type":"message.upserted","payload":{}}')).toMatchObject({ known: true });
    expect(parseZCodeLine('not json')).toBeNull();
  });
});

describe('npm .cmd shims', () => {
  it('finds the script a Windows npm shim launches', () => {
    const shim = path.join(dir, 'zcode.cmd');
    writeFileSync(shim, '@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\zcode\\dist\\zcode.cjs" %*\r\n');
    expect(scriptBehindShim(shim, file => readFileSync(file, 'utf8'))).toBe(`${dir}\\node_modules\\zcode\\dist\\zcode.cjs`);
  });
});
