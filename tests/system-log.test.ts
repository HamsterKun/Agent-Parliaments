import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildDshRuntimePatchYaml, parseDshConfigModels } from '../src/main/harnesses/deepseek-adapter';
import { formatLogLine, initLogger, logger, redactSecrets } from '../src/main/logger';

describe('system log', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ap-logs-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('never writes secrets', () => {
    expect(redactSecrets('Authorization: Bearer sk-abcdef1234567890')).not.toContain('abcdef1234567890');
    expect(redactSecrets('{"apiKey":"e4f1c2d3a4b5","model":"doubao"}')).toBe('{"apiKey":"***","model":"doubao"}');
    expect(redactSecrets('ARK_API_KEY=0123456789abcdef other=1')).toBe('ARK_API_KEY=*** other=1');
    expect(redactSecrets('apiKeyEnv: ARK_API_KEY')).toBe('apiKeyEnv: ***');
    expect(redactSecrets('key sk-proj-AbCdEf123456 in text')).toBe('key sk-*** in text');
    // ordinary words that merely mention keys stay readable
    expect(redactSecrets('the API key or AK/SK in the request is missing or invalid')).toBe('the API key or AK/SK in the request is missing or invalid');
  });

  it('formats one entry per event, with error stacks indented under it', () => {
    const line = formatLogLine('error', 'dsh', 'Turn failed', new Error('ModelNotOpen'), new Date('2026-12-10T08:00:00Z'));
    expect(line.startsWith('2026-12-10T08:00:00.000Z [ERROR] [dsh] Turn failed\n  Error: ModelNotOpen')).toBe(true);
    expect(line.endsWith('\n')).toBe(true);
    expect(formatLogLine('info', 'app', 'Started', undefined, new Date(0))).toBe('1970-01-01T00:00:00.000Z [INFO] [app] Started\n');
  });

  it('keeps what was logged before it knew where to write, then rotates large files', () => {
    logger.warn('early', 'logged before init');
    initLogger(dir);
    logger.error('turn', 'DeepSeek (deepseek / doubao-seed-2-1-lite) failed', { apiKey: 'should-not-appear', error: '404 ModelNotOpen' });
    const file = path.join(dir, 'main.log');
    const content = readFileSync(file, 'utf8');
    expect(content).toContain('[WARN] [early] logged before init');
    expect(content).toContain('[ERROR] [turn] DeepSeek (deepseek / doubao-seed-2-1-lite) failed');
    expect(content).toContain('404 ModelNotOpen');
    expect(content).not.toContain('should-not-appear');

    logger.info('bulk', 'x'.repeat(5 * 1024 * 1024));
    logger.info('after', 'first line of a fresh file');
    expect(existsSync(path.join(dir, 'main.1.log'))).toBe(true);
    expect(statSync(file).size).toBeLessThan(1024);
    expect(readFileSync(file, 'utf8')).toContain('first line of a fresh file');
  });
});

describe('DeepSeek Harness provider resolution', () => {
  it('reads provider IDs that are quoted, spaced or not ASCII', () => {
    const yaml = [
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      "火山方舟":',
      '        api: openai-completions',
      '        baseURL: https://ark.cn-beijing.volces.com/api/v3',
      '        models:',
      '          - id: doubao-seed-2-1-lite-260915',
      '            name: Doubao Seed Lite',
      "      'my provider':",
      '        models:',
      '          - id: other-model',
    ].join('\n');
    const parsed = parseDshConfigModels(yaml);
    expect(parsed.map(entry => [entry.model.id, entry.provider])).toEqual([
      ['doubao-seed-2-1-lite-260915', '火山方舟'],
      ['other-model', 'my provider'],
    ]);
    expect(buildDshRuntimePatchYaml({ modelId: 'doubao-seed-2-1-lite-260915', provider: '火山方舟' }))
      .toContain('    provider: "火山方舟"\n    model: "doubao-seed-2-1-lite-260915"');
  });

  it('keeps the provider DSH itself uses when a model is listed under several', () => {
    const yaml = [
      '- id: agent-default-model',
      '  config:',
      '    provider: ark-team',
      '    model: doubao-seed-2-1-lite-260915',
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      ark-personal:',
      '        models:',
      '          - id: doubao-seed-2-1-lite-260915',
      '      ark-team:',
      '        models:',
      '          - id: doubao-seed-2-1-lite-260915',
      '            name: Doubao (team)',
      '          - id: shared-model',
      '      ark-personal-2:',
      '        models:',
      '          - id: shared-model',
    ].join('\n');
    const byId = new Map(parseDshConfigModels(yaml).map(entry => [entry.model.id, entry]));
    expect(byId.get('doubao-seed-2-1-lite-260915')).toMatchObject({ provider: 'ark-team', model: { displayName: 'Doubao (team)' } });
    expect(byId.get('shared-model')?.provider).toBe('ark-team');
  });
});
