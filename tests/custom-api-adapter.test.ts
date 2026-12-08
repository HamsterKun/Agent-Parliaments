import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCustomApiEndpoints,
  CustomApiAdapter,
  extractOpenAiStreamChunk,
  fetchCustomApiModels,
  normalizeCustomApiBaseUrl,
  parseOpenAiModelsResponse,
} from '../src/main/harnesses/custom-api-adapter';

describe('Custom OpenAI-compatible API adapter', () => {
  let server: Server;
  let baseUrl: string;
  let capturedAuth: string | undefined;
  let capturedBodies: Array<Record<string, unknown>>;
  let adapter: CustomApiAdapter;

  beforeEach(async () => {
    capturedAuth = undefined;
    capturedBodies = [];
    adapter = new CustomApiAdapter();

    server = createServer(async (req, res) => {
      capturedAuth = req.headers.authorization;
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'deepseek-reasoner', owned_by: 'deepseek' },
              { id: 'gpt-4o', owned_by: 'openai' },
            ],
          }),
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        capturedBodies.push(body);

        if (body.model === 'json-fallback') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [{ message: { content: 'Plain JSON answer' } }],
            }),
          );
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
        });
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'Step 1. ' } }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'council!' } }] })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Not found' } }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await adapter.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('normalizes OpenAI-compatible base URLs and endpoints', () => {
    expect(normalizeCustomApiBaseUrl('https://api.openai.com')).toBe('https://api.openai.com/v1');
    expect(normalizeCustomApiBaseUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
    expect(normalizeCustomApiBaseUrl('https://api.openai.com/v1/chat/completions')).toBe(
      'https://api.openai.com/v1',
    );
    expect(normalizeCustomApiBaseUrl('https://openrouter.ai/api/v1/models')).toBe(
      'https://openrouter.ai/api/v1',
    );
    expect(buildCustomApiEndpoints('https://api.deepseek.com')).toEqual({
      baseUrl: 'https://api.deepseek.com/v1',
      modelsUrl: 'https://api.deepseek.com/v1/models',
      chatCompletionsUrl: 'https://api.deepseek.com/v1/chat/completions',
    });
    expect(() => normalizeCustomApiBaseUrl('')).toThrow();
    expect(() => normalizeCustomApiBaseUrl('ftp://invalid')).toThrow();
  });

  it('parses OpenAI models and SSE delta chunks including reasoning_content', () => {
    expect(parseOpenAiModelsResponse({ data: [{ id: 'b-model' }, { id: 'a-model' }] }).map((m) => m.id)).toEqual([
      'a-model',
      'b-model',
    ]);
    expect(extractOpenAiStreamChunk('[DONE]')).toEqual({ done: true });
    expect(
      extractOpenAiStreamChunk(
        JSON.stringify({ choices: [{ delta: { reasoning_content: 'think', content: 'ans' } }] }),
      ),
    ).toEqual({ thinking: 'think', text: 'ans' });
  });

  it('reports ready without pre-configured models during probe', async () => {
    const status = await adapter.probe();
    expect(status).toMatchObject({
      id: 'custom-api',
      availability: 'ready',
      models: [],
    });
  });

  it('fetches models and streams multi-turn SSE responses with Bearer auth', async () => {
    const models = await fetchCustomApiModels({ baseUrl, apiKey: 'sk-demo-key' });
    expect(models.map((m) => m.id)).toEqual(['deepseek-reasoner', 'gpt-4o']);
    expect(capturedAuth).toBe('Bearer sk-demo-key');

    const session = await adapter.createSession({
      sessionKey: 's1',
      memberId: 'm1',
      memberName: 'Custom Member',
      modelId: 'deepseek-reasoner',
      effort: 'medium',
      cwd: process.cwd(),
      sandbox: 'read-only',
      apiConfig: { baseUrl, apiKey: 'sk-demo-key' },
      systemInstructions: 'Be concise.',
    });

    const onDelta = vi.fn();
    const onThinking = vi.fn();
    const turn1 = await session.sendTurn('First prompt', { onDelta, onThinking });
    expect(turn1).toMatchObject({ text: 'Hello council!', thinking: 'Step 1. ' });
    expect(onDelta.mock.calls).toEqual([['Hello '], ['council!']]);
    expect(onThinking).toHaveBeenCalledWith('Step 1. ');

    await session.sendTurn('Second prompt');
    expect(capturedBodies).toHaveLength(2);
    expect(capturedBodies[1].messages).toEqual([
      { role: 'system', content: 'Be concise.' },
      { role: 'user', content: 'First prompt' },
      { role: 'assistant', content: 'Hello council!' },
      { role: 'user', content: 'Second prompt' },
    ]);

    const jsonSession = await adapter.createSession({
      sessionKey: 's2',
      memberId: 'm2',
      memberName: 'Fallback Member',
      modelId: 'json-fallback',
      effort: 'medium',
      cwd: process.cwd(),
      sandbox: 'read-only',
      apiConfig: { baseUrl, apiKey: '' },
      systemInstructions: '',
    });
    await expect(jsonSession.sendTurn('Hi')).resolves.toMatchObject({ text: 'Plain JSON answer' });
    expect(capturedAuth).toBeUndefined();
  });
});
