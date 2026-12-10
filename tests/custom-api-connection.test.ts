import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listCustomApiModels, testCustomApiConnection } from '../src/main/harnesses/custom-api-adapter';
import { setLocale } from '../src/shared/i18n';

/**
 * A stand-in for an OpenAI-"compatible" service such as Volcengine Ark: no GET /models route (404 with
 * an empty body once authenticated), but chat completions work. Paths under /strict reject max_tokens
 * like newer OpenAI models do.
 */
describe('custom API model list and connection test', () => {
  let server: Server;
  let baseUrl: string;
  let bodies: Array<Record<string, unknown>>;

  beforeEach(async () => {
    setLocale('en');
    bodies = [];
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', chunk => { raw += chunk; });
      req.on('end', () => {
        if (req.headers.authorization !== 'Bearer good-key') {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'the API key is missing or invalid' } }));
          return;
        }
        if (req.url?.endsWith('/models')) {
          res.writeHead(404);
          res.end();
          return;
        }
        if (req.url?.endsWith('/hang/chat/completions')) return;
        const body = JSON.parse(raw || '{}') as Record<string, unknown>;
        bodies.push(body);
        if (body.model !== 'doubao-seed-2-1-lite') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `The model ${String(body.model)} does not exist or you do not have access to it.` } }));
          return;
        }
        if (req.url?.startsWith('/strict') && 'max_tokens' in body) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'OK' } }] }));
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v3`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it('reports a missing /models route as "unsupported" instead of failing', async () => {
    await expect(listCustomApiModels({ baseUrl, apiKey: 'good-key' })).resolves.toEqual({ unsupported: true, detail: 'HTTP 404 Not Found' });
  });

  it('still fails a model list request that was refused for a bad key', async () => {
    await expect(listCustomApiModels({ baseUrl, apiKey: 'bad-key' })).rejects.toThrow(/401.*the API key is missing or invalid/);
  });

  it('checks URL, key and model with one small chat request', async () => {
    const result = await testCustomApiConnection({ baseUrl, apiKey: 'good-key' }, ' doubao-seed-2-1-lite ');
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(bodies).toEqual([{ model: 'doubao-seed-2-1-lite', messages: [{ role: 'user', content: 'Reply with OK.' }], stream: false, max_tokens: 16 }]);
  });

  it('explains what is wrong: bad key, unknown model or missing model ID', async () => {
    await expect(testCustomApiConnection({ baseUrl, apiKey: 'bad-key' }, 'doubao-seed-2-1-lite'))
      .resolves.toEqual({ ok: false, error: 'HTTP 401 Unauthorized: the API key is missing or invalid' });
    await expect(testCustomApiConnection({ baseUrl, apiKey: 'good-key' }, 'doubao-typo'))
      .resolves.toEqual({ ok: false, error: 'HTTP 404 Not Found: The model doubao-typo does not exist or you do not have access to it.' });
    await expect(testCustomApiConnection({ baseUrl, apiKey: 'good-key' }, '  ')).resolves.toEqual({ ok: false, error: 'Enter a model ID first.' });
  });

  it('retries with max_completion_tokens for models that reject max_tokens', async () => {
    const strict = baseUrl.replace('/api/v3', '/strict/v1');
    await expect(testCustomApiConnection({ baseUrl: strict, apiKey: 'good-key' }, 'doubao-seed-2-1-lite')).resolves.toMatchObject({ ok: true });
    expect(bodies.map(body => Object.keys(body).find(key => key.startsWith('max_')))).toEqual(['max_tokens', 'max_completion_tokens']);
  });

  it('turns unreachable hosts and silent servers into readable errors', async () => {
    // A port that was just free: connecting to it is refused
    const probe = createServer();
    await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
    const freePort = (probe.address() as AddressInfo).port;
    await new Promise<void>(resolve => probe.close(() => resolve()));
    const closed = await testCustomApiConnection({ baseUrl: `http://127.0.0.1:${freePort}/v1`, apiKey: 'good-key' }, 'doubao-seed-2-1-lite');
    expect(closed).toEqual({ ok: false, error: expect.stringMatching(/^Couldn't reach the API \(ECONNREFUSED/) });
    const hang = await testCustomApiConnection({ baseUrl: baseUrl.replace('/api/v3', '/hang'), apiKey: 'good-key' }, 'doubao-seed-2-1-lite', 300);
    expect(hang).toEqual({ ok: false, error: 'The test request timed out without a reply.' });
  });
});
