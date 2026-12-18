import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkFeedback, readLogTail, submitFeedback } from '../src/main/feedback';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');

describe('feedback', () => {
  let dir: string | undefined;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });

  it('needs words or a screenshot, and refuses what the server would', () => {
    expect(() => checkFeedback({ text: '   ', images: [] })).toThrow();
    expect(checkFeedback({ text: '  hi  ', images: [], includeLog: true })).toEqual({ text: 'hi', images: [], includeLog: true });
    expect(checkFeedback({ text: '', images: [{ type: 'image/png', data: png }] }).images).toHaveLength(1);
    expect(() => checkFeedback({ text: 'x'.repeat(5001), images: [] })).toThrow();
    expect(() => checkFeedback({ text: 'x', images: Array(5).fill({ type: 'image/png', data: png }) })).toThrow();
    expect(() => checkFeedback({ text: 'x', images: [{ type: 'image/svg+xml', data: png }] })).toThrow();
    expect(() => checkFeedback({ text: 'x', images: [{ type: 'image/png', data: 'A'.repeat(6_000_000) }] })).toThrow();
  });

  it('sends the end of the log only when asked to', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'ap-feedback-'));
    writeFileSync(path.join(dir, 'main.1.log'), 'older\n');
    writeFileSync(path.join(dir, 'main.log'), 'newer\n');
    expect(await readLogTail(dir)).toBe('older\nnewer\n');
    expect(await readLogTail(dir, 6)).toBe('newer\n');
    expect(await readLogTail(undefined)).toBe('');

    const send = vi.fn(async (_payload: object) => 204);
    const context = { version: '1.5.4', platform: 'win32 x64', logsDir: dir, send };
    await submitFeedback({ text: 'a', images: [], includeLog: true }, context);
    await submitFeedback({ text: 'b', images: [], includeLog: false }, context);
    expect(send.mock.calls[0][0]).toEqual({ text: 'a', images: [], version: '1.5.4', platform: 'win32 x64', log: 'older\nnewer\n' });
    expect(send.mock.calls[1][0]).not.toHaveProperty('log');
  });

  it('explains a refused or failed upload', async () => {
    const attempt = (status: number) => submitFeedback({ text: 'a', images: [] }, { version: '1', platform: 'p', send: async () => status });
    await expect(attempt(429)).rejects.toThrow();
    await expect(attempt(400)).rejects.toThrow();
    await expect(attempt(0)).rejects.toThrow();
    const messages = await Promise.all([429, 400, 0].map(status => attempt(status).catch(error => (error as Error).message)));
    expect(new Set(messages).size).toBe(3);
  });
});
