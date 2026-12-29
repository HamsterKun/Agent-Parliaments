import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HarnessRegistry } from '../src/main/harnesses/registry';
import type { HarnessSessionConfig } from '../src/main/harnesses/types';

const fixtureCli = `
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.190.0');
} else if (args.includes('--help')) {
  console.log([
    '  --model <model>  Currently supported: (default-model, glm-5.3,',
    '                   custom-local:fixture, glm-5.3)',
    '  --fallback-model <model>  Another model (should-not-be-listed)',
    ...(process.argv[1].includes('codebuddy-lite-wb') ? [] : ['  --context-window <tokens>  Context budget']),
  ].join('\\n'));
} else {
  const emit = event => console.log(JSON.stringify(event));
  const permissionMode = args[args.indexOf('--permission-mode') + 1];
  const system = args[args.indexOf('--append-system-prompt') + 1];
  // As CodeBuddy 2.190 does it: every argument up to the next flag is one tool's name, commas and all
  const from = args.indexOf('--allowedTools') + 1;
  const allowed = from ? args.slice(from, args.findIndex((arg, index) => index >= from && arg.startsWith('--'))) : [];
  createInterface({ input: process.stdin }).on('line', line => {
    const message = JSON.parse(line);
    if (message.type === 'control_response') {
      const { request_id, response } = message.response;
      if (request_id !== 'needs-approval' || response.allowed !== false || response.behavior !== 'deny') process.exit(2);
      emit({ type: 'result', subtype: 'success', result: 'Permission denied by host' });
      return;
    }
    const input = message.message.content;
    if (args[args.indexOf('--resume') + 1] === 'gone') {
      // The CLI stays open after this
      emit({ type: 'error', error: 'No conversation found with session ID: gone' });
      return;
    }
    if (input === 'commands') {
      emit({ type: 'result', subtype: 'success', result: ['Bash', 'PowerShell', 'Read', 'Glob', 'Grep'].filter(tool => allowed.includes(tool)).join(' ') || 'none' });
      return;
    }
    if (input === 'permission') {
      emit({ type: 'control_request', request_id: 'needs-approval', request: { subtype: 'can_use_tool' } });
      return;
    }
    if (input === 'auth' || (args.includes('--no-session-persistence') && args.includes('signed-out'))) {
      emit({ type: 'result', subtype: 'error_during_execution', is_error: true,
        errors: ['Authentication required. Please use /login command to sign in to your account'] });
      return;
    }
    if (input === 'context') {
      emit({ type: 'result', subtype: 'success', result: args[args.indexOf('--context-window') + 1] });
      return;
    }
    emit({ type: 'result', subtype: 'success', result: permissionMode + ': ' + system + ': ' + input });
  });
}
`;

describe('WorkBuddy adapter', () => {
  let directory: string;
  let registry: HarnessRegistry;
  let config: HarnessSessionConfig;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'workbuddy test-'));
    registry = new HarnessRegistry();
    config = {
      sessionKey: 'session', memberId: 'member', memberName: 'WorkBuddy',
      modelId: 'glm-5.3', effort: 'high', cwd: directory,
      sandbox: 'workspace-write', systemInstructions: 'Line one\nLine two',
    };
    const file = path.join(directory, 'codebuddy.mjs');
    await writeFile(file, fixtureCli);
    vi.stubEnv('CODEBUDDY_BINARY_PATH', file);
    vi.stubEnv('CODEBUDDY_CONFIG_DIR', directory);
  });

  afterEach(async () => {
    await registry.disposeAll();
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it('combines the selected CLI catalog with its configured custom models', async () => {
    await writeFile(path.join(directory, 'models.json'), JSON.stringify({
      models: [{ id: 'private/model', name: 'Private model', apiKey: 'fixture-secret' }],
    }));
    const status = await registry.getAdapter('workbuddy').probe();
    expect(status).toMatchObject({ id: 'workbuddy', availability: 'ready', version: '2.190.0', contextWindow: { minimum: 32_768 } });
    expect(status.models.map(model => model.id)).toEqual(['default-model', 'glm-5.3', 'custom-local:fixture', 'private/model']);
    expect(status.models.at(-1)).toEqual({
      id: 'private/model', displayName: 'Private model',
      efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium',
    });
  });

  it('passes the workspace policy and multiline instructions and explains cloud authentication errors', async () => {
    const adapter = registry.getAdapter('workbuddy');
    const session = await adapter.createSession({ ...config, contextWindow: 400_000 });
    await expect(session.sendTurn('first')).resolves.toMatchObject({ text: 'acceptEdits: Line one\nLine two: first' });
    await expect(session.sendTurn('context')).resolves.toMatchObject({ text: '400000' });
    await expect(session.sendTurn('auth')).rejects.toThrow(/Authentication required[\s\S]+CODEBUDDY_API_KEY/);
    const reader = await adapter.createSession({ ...config, sandbox: 'read-only' });
    await expect(reader.sendTurn('read')).resolves.toMatchObject({ text: 'plan: Line one\nLine two: read' });
    await expect(reader.sendTurn('permission')).resolves.toMatchObject({ text: 'Permission denied by host' });
  });

  it('lets a writable member run commands where the session allows it, and nobody else', async () => {
    const adapter = registry.getAdapter('workbuddy');
    const commands = async (overrides: Partial<HarnessSessionConfig>) =>
      (await (await adapter.createSession({ ...config, ...overrides })).sendTurn('commands')).text;
    expect(await commands({ allowCommands: true })).toBe('Bash PowerShell');
    expect(await commands({})).toBe('none');
    expect(await commands({ allowCommands: true, sandbox: 'read-only' })).toBe('none');
    // In a folder of its own it may read the group's around it
    expect(await commands({ allowCommands: true, readableDir: path.dirname(directory) })).toBe('Bash PowerShell Read Glob Grep');
  });

  it('begins a new conversation when the CLI says the earlier one is gone but keeps running', async () => {
    const adapter = registry.getAdapter('workbuddy');
    const lost = await adapter.createSession({ ...config, resumeId: 'gone' });
    await expect(lost.sendTurn('only what is new', { restartPrompt: 'everything' }))
      .resolves.toMatchObject({ text: 'acceptEdits: Line one\nLine two: everything' });
    expect(lost.resumeId).toBeUndefined();
    await expect(lost.sendTurn('next')).resolves.toMatchObject({ text: 'acceptEdits: Line one\nLine two: next' });
    // Any other error leaves the conversation alone: signing in again brings it back
    const signedOut = await adapter.createSession({ ...config, resumeId: 'kept' });
    await expect(signedOut.sendTurn('auth')).rejects.toThrow('Authentication required');
    expect(signedOut.resumeId).toBe('kept');
  });

  it('only offers local custom models from the desktop CLI', async () => {
    const file = path.join(directory, 'codebuddy-lite-wb.mjs');
    await writeFile(file, fixtureCli);
    vi.stubEnv('CODEBUDDY_BINARY_PATH', file);
    const adapter = registry.getAdapter('workbuddy');
    const status = await adapter.probe();
    expect(status.availability).toBe('ready');
    expect(status.contextWindow).toBeUndefined();
    expect(status.models.map(model => model.id)).toEqual(['custom-local:fixture']);
    await expect(adapter.createSession(config)).rejects.toThrow('@tencent-ai/codebuddy-code');
  });

  it('checks the selected model and catches login errors in a disposable turn', async () => {
    const adapter = registry.getAdapter('workbuddy');
    await expect(adapter.checkAuth?.(config)).resolves.toBe('ready');
    await expect(adapter.checkAuth?.({ ...config, modelId: 'signed-out' }))
      .resolves.toMatchObject({ status: 'login-required', detail: expect.any(String) });
  });
});
