import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildDshRuntimePatchYaml,
  DeepSeekAdapter,
  discoverDshCatalog,
  extractLlmPiAiPatchBlock,
  parseDshConfigModels,
  parseDshJsonLine,
} from '../src/main/harnesses/deepseek-adapter';
import {
  existingExecutable,
  findOnPath,
  runHarnessCommand,
  spawnHarness,
} from '../src/main/harnesses/codex-adapter';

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

const dshFixtureScript = String.raw`
const fs = require('node:fs');
const args = process.argv.slice(1);
const emit = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const trimmed = input.trim();
  const sessIdx = args.indexOf('--session-id');
  const resumedId = sessIdx >= 0 ? args[sessIdx + 1] : undefined;
  const sessionId = resumedId || 'session-dsh-001';
  if (trimmed.endsWith('fail') || process.env.PARLIAMENT_DSH_FIXTURE_SIGNED_OUT === '1') {
    emit({ type: 'session', sessionId });
    emit({ type: 'final', sessionId, reason: { kind: 'error', error: { message: 'ACCOUNT_SIGN_IN_REQUIRED' } }, text: '' });
    process.exit(1);
    return;
  }
  if (trimmed.endsWith('wait')) {
    emit({ type: 'session', sessionId });
    emit({ type: 'thinking', text: 'Working...' });
    setTimeout(() => {}, 30000);
    return;
  }
  const patchIdx = args.indexOf('--patch');
  const patchText = patchIdx >= 0 && args[patchIdx + 1] ? fs.readFileSync(args[patchIdx + 1], 'utf8') : '';
  const hasAuth = patchText.includes('id: authorization') && patchText.includes('id: deepseek-account');
  process.stdout.write('[llm-deepseek-account] diagnostic log line\n');
  emit({ type: 'session', sessionId });
  emit({ type: 'thinking', text: 'Step 1. ' });
  emit({ type: 'tool_call', toolName: 'read_file', status: 'completed' });
  const text = (resumedId ? 'RESUMED[' + resumedId + ']: ' : 'FRESH[auth=' + hasAuth + ']: ') + trimmed;
  emit({ type: 'text', text: text.slice(0, 10) });
  emit({ type: 'text', text: text.slice(10) });
  emit({ type: 'final', sessionId, reason: { kind: 'completed' }, text });
});`;

describe('DeepSeek Harness (dsh) adapter', () => {
  let adapter: DeepSeekAdapter;
  let dshHome: string;

  beforeEach(() => {
    dshHome = mkdtempSync(path.join(tmpdir(), 'parliament-dsh-'));
    adapter = new DeepSeekAdapter();
    vi.stubEnv('DSH_BINARY_PATH', process.execPath);
    vi.stubEnv('DSH_HOME', dshHome);
    vi.mocked(spawnHarness).mockImplementation((_command, args, cwd) =>
      spawn(process.execPath, ['-e', dshFixtureScript, '--', ...args], {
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
    rmSync(dshHome, { recursive: true, force: true });
  });

  it('recognizes the headless provider’s sign-in error before the discussion', async () => {
    vi.stubEnv('PARLIAMENT_DSH_FIXTURE_SIGNED_OUT', '1');
    await expect(adapter.checkAuth({ modelId: 'deepseek-flash', effort: 'low', cwd: dshHome }))
      .resolves.toMatchObject({ status: 'login-required', detail: expect.any(String) });
    expect(spawnHarness).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining(['--permission-mode', 'read-only']),
      expect.stringContaining('parliaments-auth-'));
    // The check is no conversation worth remembering
    expect(vi.mocked(spawnHarness).mock.calls[0][0].env).toMatchObject({ OPENVIKING_BYPASS_SESSION: '1' });
  });

  const seat = { sessionKey: 's1', memberId: 'm1', memberName: 'DeepSeek', effort: 'high', sandbox: 'read-only', systemInstructions: '' } as const;
  const writeProfile = (profile: string, file: string, content: string) => {
    mkdirSync(path.join(dshHome, 'profiles', profile), { recursive: true });
    writeFileSync(path.join(dshHome, 'profiles', profile, file), content, 'utf8');
  };

  it('carries on in an earlier session', async () => {
    const handle = await adapter.createSession({ ...seat, modelId: 'deepseek-flash', cwd: dshHome, resumeId: 'session-old' });
    expect(handle.resumeId).toBe('session-old');
    await expect(handle.sendTurn('hello')).resolves.toMatchObject({ text: 'RESUMED[session-old]: hello' });
  });

  it('runs a seat saved with the old DeepSeek Pro id under the id the API accepts', async () => {
    const patches: string[] = [];
    const launch = vi.mocked(spawnHarness).getMockImplementation()!;
    vi.mocked(spawnHarness).mockImplementation((command, args, cwd) => {
      patches.push(readFileSync(args[args.indexOf('--patch') + 1], 'utf8'));
      return launch(command, args, cwd);
    });
    const handle = await adapter.createSession({ ...seat, modelId: 'deepseek-pro', cwd: dshHome });
    await handle.sendTurn('hello');
    expect(handle.modelId).toBe('deepseek-v4-pro');
    expect(patches[0]).toContain('provider: "deepseek-account"\n    model: "deepseek-v4-pro"');
    // A turn of the discussion itself may use the memory plugin
    expect(vi.mocked(spawnHarness).mock.calls[0][0].env?.OPENVIKING_BYPASS_SESSION).toBeUndefined();
  });

  it('keeps a custom provider’s own model named deepseek-pro', async () => {
    writeProfile('desktop', 'cordis.patch.yml', `
- id: llm-pi-ai
  config:
    providers:
      gateway:
        models:
          - id: deepseek-pro
`);
    const handle = await adapter.createSession({ ...seat, modelId: 'deepseek-pro', cwd: dshHome });
    expect(handle.modelId).toBe('deepseek-pro');
    expect(discoverDshCatalog(dshHome).providers.get('deepseek-pro')).toBe('gateway');
  });

  it('still takes the old id when DeepSeek V4 Pro is the DSH default, but not across accounts', async () => {
    const byDefault = (provider: string) => parseDshConfigModels(
      `- id: agent-default-model\n  config:\n    provider: ${provider}\n    model: deepseek-v4-pro\n`)[0].model;
    expect(byDefault('deepseek-account')).toMatchObject({ displayName: 'DeepSeek V4 Pro', formerIds: ['deepseek-pro'] });
    expect(byDefault('gateway').formerIds).toBeUndefined();
  });

  it('parses desktop cordis.patch.yml models, efforts, default model, and llm-pi-ai block', () => {
    const yaml = `
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      neko:
        displayName: Claude
        api: openai-completions
        baseURL: https://nekoapi.ai/v1
        models:
          - id: claude-fable-5
            name: Claude Fable 5
            input:
              - text
              - image
            reasoningEfforts:
              off: null
              low: low
              medium: medium
              high: high
              xhigh: xhigh
- id: agent-default-model
  config:
    provider: deepseek-account
    model: deepseek-flash
`;
    const parsed = parseDshConfigModels(yaml);
    expect(parsed).toMatchObject([
      { provider: 'deepseek-account', model: { id: 'deepseek-flash', displayName: 'DeepSeek Flash' } },
      {
        provider: 'neko',
        model: { id: 'claude-fable-5', displayName: 'Claude Fable 5', efforts: ['low', 'medium', 'high', 'xhigh'] },
      },
    ]);

    const piAiBlock = extractLlmPiAiPatchBlock(yaml);
    expect(piAiBlock).toContain('- id: llm-pi-ai');
    expect(piAiBlock).not.toContain('agent-default-model');

    mkdirSync(path.join(dshHome, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(path.join(dshHome, 'profiles', 'desktop', 'cordis.patch.yml'), yaml, 'utf8');
    const catalog = discoverDshCatalog(dshHome);
    expect(catalog.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['deepseek-flash', 'claude-fable-5', 'deepseek-v4-pro']),
    );
    expect(catalog.providers.get('claude-fable-5')).toBe('neko');
    expect(catalog.llmPiAiBlock).toContain('neko:');

    const patch = buildDshRuntimePatchYaml({
      modelId: 'claude-fable-5',
      provider: 'neko',
      llmPiAiBlock: catalog.llmPiAiBlock,
    });
    expect(patch).toContain('- id: authorization');
    expect(patch).toContain('- id: credentials');
    expect(patch).toContain('- id: deepseek-account');
    expect(patch).toContain('- id: llm-pi-ai');
    expect(patch).toContain('model: "claude-fable-5"');
  });

  it('parses DSH --json NDJSON events and ignores non-JSON diagnostics', () => {
    expect(parseDshJsonLine('[llm-deepseek-account] loaded 2 models')).toBeNull();
    expect(parseDshJsonLine('{"type":"session","sessionId":"session-1"}')).toEqual({ sessionId: 'session-1' });
    expect(parseDshJsonLine('{"type":"thinking","text":"Reasoning"}')).toEqual({ thinking: 'Reasoning' });
    expect(parseDshJsonLine('{"type":"text","text":"Hello"}')).toEqual({ text: 'Hello' });
    expect(
      parseDshJsonLine('{"type":"final","sessionId":"session-1","reason":{"kind":"error","error":{"message":"boom"}}}'),
    ).toEqual({ sessionId: 'session-1', error: 'boom' });
  });

  it('returns missing with no models when uninstalled, and ready with desktop catalog when installed', async () => {
    vi.mocked(existingExecutable).mockReturnValue(undefined);
    vi.mocked(findOnPath).mockReturnValue(undefined);
    vi.mocked(runHarnessCommand).mockRejectedValueOnce(new Error('not found'));
    await expect(adapter.probe({ forceRefresh: true })).resolves.toMatchObject({
      id: 'deepseek',
      availability: 'missing',
      models: [],
    });

    vi.mocked(existingExecutable).mockReturnValue(process.execPath);
    vi.mocked(runHarnessCommand).mockResolvedValueOnce('0.2.2-rc.3\n');
    await expect(adapter.probe({ forceRefresh: true })).resolves.toMatchObject({
      availability: 'ready',
      version: '0.2.2-rc.3',
      models: expect.arrayContaining([expect.objectContaining({ id: 'deepseek-flash' })]),
    });
  });

  it('streams --json turns with desktop account patch and resumes natively via --session-id', async () => {
    vi.mocked(existingExecutable).mockReturnValue(process.execPath);
    vi.mocked(runHarnessCommand).mockResolvedValueOnce('0.2.2-rc.3\n').mockResolvedValueOnce([
      '- id: llm-deepseek-account',
      '  config:',
      "    baseURL: !!js env('DSH_API_URL')",
      '    modelOverrides:',
      '      deepseek-flash:',
      '        maxTokens: 10000',
    ].join('\n'));
    await adapter.probe({ forceRefresh: true });
    const runtimePatches: string[] = [];
    const launch = vi.mocked(spawnHarness).getMockImplementation()!;
    vi.mocked(spawnHarness).mockImplementation((command, args, cwd) => {
      runtimePatches.push(readFileSync(args[args.indexOf('--patch') + 1], 'utf8'));
      return launch(command, args, cwd);
    });

    const handle = await adapter.createSession({
      sessionKey: 's1',
      memberId: 'm1',
      memberName: 'DeepSeek',
      modelId: 'deepseek-flash',
      effort: 'medium',
      contextWindow: 400_000,
      cwd: process.cwd(),
      sandbox: 'read-only',
      systemInstructions: 'Be rigorous.',
    });

    const onDelta = vi.fn();
    const onThinking = vi.fn();
    const onToolActivity = vi.fn();
    const turn1 = await handle.sendTurn('first question', { onDelta, onThinking, onToolActivity });
    expect(turn1.thinking).toBe('Step 1. ');
    expect(turn1.text).toBe('FRESH[auth=true]: Be rigorous.\n\nfirst question');
    expect(onToolActivity).toHaveBeenCalledWith(expect.objectContaining({ text: 'read_file (completed)' }));

    const turn2 = await handle.sendTurn('second question');
    expect(turn2.text).toBe('RESUMED[session-dsh-001]: second question');
    expect(runtimePatches[0]).toContain('contextWindow: 400000');
    expect(runtimePatches[0]).toContain('maxTokens: 10000');
    expect(runtimePatches[0]).toMatch(/baseURL: !!js.*env/);
    expect(runtimePatches[1]).toBe(runtimePatches[0]);

    const abort = new AbortController();
    await expect(
      handle.sendTurn('wait', { onThinking: () => abort.abort() }, abort.signal),
    ).resolves.toMatchObject({ aborted: true });

    await expect(handle.sendTurn('fail')).rejects.toThrow('ACCOUNT_SIGN_IN_REQUIRED');
    await handle.dispose();
  });
});
