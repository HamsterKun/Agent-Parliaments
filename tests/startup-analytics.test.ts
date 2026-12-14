import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startupAnalytics } from '../src/main/startup-analytics';

let dir: string;
const origin = 'https://example.invalid';
const post = vi.fn(async (_origin: string, _route: string, _payload: object) => true);
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ap-start-'));
  post.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it('reports once per process, rotates at UTC+8 midnight and never sends an identifier at exit', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-14T15:59:59Z'));
  const a = startupAnalytics(dir, origin, post);
  await Promise.all([a.report(), a.report()]);
  await Promise.all([a.exit(), a.exit()]);
  await startupAnalytics(dir, origin, post).report();
  clock.mockReturnValue(Date.parse('2026-12-14T16:00:00Z'));
  await startupAnalytics(dir, origin, post).report();
  expect(post.mock.calls.map(c => c[1])).toEqual(['/api/start', '/api/exit', '/api/start', '/api/start']);
  const payloads = post.mock.calls.map(c => c[2]);
  expect(payloads[0]).toEqual({token: expect.stringMatching(/^[a-f0-9]{32}$/)});
  expect(payloads[1]).toEqual({seconds: expect.any(Number)});
  expect(payloads[2]).toEqual(payloads[0]);
  expect(payloads[3]).not.toEqual(payloads[0]);
});

it('persists opt-out and suppresses pending exit reports', async () => {
  const client = startupAnalytics(dir, origin, post);
  await client.report();
  await client.preference(false);
  await client.exit();
  const next = startupAnalytics(dir, origin, post);
  await next.report();
  await next.exit();
  expect(post).toHaveBeenCalledTimes(1);
  expect(await next.preference()).toBe(false);
});

it('skips a disabled endpoint and tolerates network failure', async () => {
  await startupAnalytics(dir, '', post).report();
  expect(post).not.toHaveBeenCalled();
  const client = startupAnalytics(dir, origin, async () => { throw Error('offline'); });
  await client.report();
  await client.exit();
});
