import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildDshModelPatchYaml,
  DeepSeekAdapter,
  discoverDshCatalog,
  parseDshConfigModels,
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
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const trimmed = input.trim();
  if (trimmed.endsWith('fail')) {
    process.stderr.write('DEEPSEEK_API_KEY missing\n', () => process.exit(1));
    return;
  }
  if (trimmed.endsWith('wait')) {
    process.stderr.write('dsh: reasoning:Thinking...');
    setTimeout(() => {}, 30000);
    return;
  }
  let patchText = '';
  const patchIdx = args.indexOf('--patch');
  if (patchIdx >= 0 && args[patchIdx + 1]) {
    patchText = fs.readFileSync(args[patchIdx + 1], 'utf8').trim();
  }
  process.stderr.write('dsh: reasoning:Step 1. ');
  process.stderr.write('Step 2.');
  process.stdout.write('ANSWER[' + (patchText ? 'patched' : 'default') + ']: ' + trimmed);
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

  it('parses configured provider models from DSH YAML files and builds Cordis patch YAML', () => {
    const yaml = `
- id: llm-pi-ai
  config:
    providers:
      my-gateway:
        displayName: "My Gateway"
        api: openai-completions
        models:
          - id: deepseek-v4-pro
            name: "DeepSeek V4 Pro"
          - id: deepseek-r2
`;
    const parsed = parseDshConfigModels(yaml);
    expect(parsed).toMatchObject([
      { provider: 'my-gateway', model: { id: 'deepseek-v4-pro', displayName: 'DeepSeek V4 Pro' } },
      { provider: 'my-gateway', model: { id: 'deepseek-r2', displayName: 'deepseek-r2', defaultEffort: 'high' } },
    ]);

    mkdirSync(path.join(dshHome, 'profiles', 'web'), { recursive: true });
    writeFileSync(path.join(dshHome, 'profiles', 'web', 'cordis.patch.yml'), yaml, 'utf8');
    const catalog = discoverDshCatalog(dshHome);
    expect(catalog.models.map((m) => m.id)).toEqual(
      expect.arrayContaining(['deepseek-v4-pro', 'deepseek-r2', 'default', 'deepseek-reasoner', 'deepseek-chat']),
    );
    expect(catalog.providers.get('deepseek-v4-pro')).toBe('my-gateway');
    expect(buildDshModelPatchYaml('deepseek-v4-pro', 'my-gateway')).toContain('id: agent-default-model');
    expect(buildDshModelPatchYaml('deepseek-v4-pro', 'my-gateway')).toContain('"my-gateway"');
  });

  it('returns missing with no models when uninstalled, and ready with catalog when installed', async () => {
    vi.mocked(existingExecutable).mockReturnValue(undefined);
    vi.mocked(findOnPath).mockReturnValue(undefined);
    await expect(adapter.probe()).resolves.toMatchObject({
      id: 'deepseek',
      availability: 'missing',
      models: [],
      installHint: expect.stringContaining('@deepseek-ai/dsh'),
    });

    vi.mocked(existingExecutable).mockReturnValue(process.execPath);
    vi.mocked(runHarnessCommand).mockResolvedValueOnce('0.2.2-rc.5\n');
    await expect(adapter.probe()).resolves.toMatchObject({
      availability: 'ready',
      version: '0.2.2-rc.5',
      models: expect.arrayContaining([
        expect.objectContaining({ id: 'default' }),
        expect.objectContaining({ id: 'deepseek-reasoner' }),
      ]),
    });
  });

  it('runs headless turns via stdin with model patch, streams stderr reasoning, and carries multi-turn context', async () => {
    vi.mocked(existingExecutable).mockReturnValue(process.execPath);
    vi.mocked(runHarnessCommand).mockResolvedValueOnce('0.2.2-rc.5\n');
    await adapter.probe();

    const handle = await adapter.createSession({
      sessionKey: 's1',
      memberId: 'm1',
      memberName: 'DeepSeek',
      modelId: 'deepseek-reasoner',
      effort: 'high',
      cwd: process.cwd(),
      sandbox: 'read-only',
      systemInstructions: 'Evaluate thoroughly.',
    });

    const onDelta = vi.fn();
    const onThinking = vi.fn();
    const turn1 = await handle.sendTurn('first question', { onDelta, onThinking });
    expect(turn1.thinking).toBe('Step 1. Step 2.');
    expect(turn1.text).toContain('ANSWER[patched]:');
    expect(turn1.text).toContain('Evaluate thoroughly.');
    expect(turn1.text).toContain('first question');
    expect(onThinking).toHaveBeenCalled();
    expect(onDelta).toHaveBeenCalled();

    const turn2 = await handle.sendTurn('follow up');
    expect(turn2.text).toContain('# Prior Conversation');
    expect(turn2.text).toContain('first question');
    expect(turn2.text).toContain('follow up');

    const abort = new AbortController();
    await expect(
      handle.sendTurn('wait', { onThinking: () => abort.abort() }, abort.signal),
    ).resolves.toMatchObject({ aborted: true });

    await expect(handle.sendTurn('fail')).rejects.toThrow('DEEPSEEK_API_KEY missing');
    await handle.dispose();
  });
});
