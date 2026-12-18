import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { request } from 'node:https';

const collectorOrigin = 'https://8.134.72.216';

declare const __ANALYTICS_URL__: string;
interface Preference { enabled: boolean; day?: string; token?: string }

/** Posts JSON; resolves with the HTTP status, or 0 when the request did not get through */
export function postStatus(origin: string, route: string, payload: object, timeout: number) {
  return new Promise<number>(resolve => {
    const body = JSON.stringify(payload);
    const req = request(new URL(route, origin), {
      method: 'POST', agent: false, signal: AbortSignal.timeout(timeout),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, res => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', () => resolve(0));
    req.end(body);
  });
}

const send = (origin: string, route: string, payload: object, timeout: number) =>
  postStatus(origin, route, payload, timeout).then(status => status === 204);

export function startupAnalytics(userData: string, endpoint = __ANALYTICS_URL__, post = send, upload = postStatus) {
  const origin = endpoint === 'default' ? collectorOrigin : endpoint;
  let started = false;
  let exited = false;
  const file = path.join(userData, 'startup-statistics.json');
  const configured = origin.startsWith('https://');
  // Serialize the preference and token writes, but never wait for the network on startup.
  let state: Promise<Preference> = readFile(file, 'utf8').then(raw => JSON.parse(raw) as Preference,
    (error: NodeJS.ErrnoException) => ({ enabled: error.code === 'ENOENT' })).catch(() => ({ enabled: false }));

  function change(enabled?: boolean) {
    const pending = state.then(async (previous): Promise<Preference> => {
      if (enabled === undefined && !previous.enabled) return previous;
      const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
      if (enabled === undefined && previous.day === day && typeof previous.token === 'string' && /^[a-f0-9]{32}$/.test(previous.token)) return previous;
      const next = enabled === undefined ? { enabled: true, day, token: randomBytes(16).toString('hex') } : { enabled };
      await writeFile(file, JSON.stringify(next), { mode: 0o600 });
      return next;
    });
    state = pending.catch(() => ({ enabled: false }));
    return pending;
  }

  return {
    /** Feedback goes to the same server; it is sent only when the user submits it, whatever the statistics switch says */
    feedbackAvailable: configured,
    sendFeedback(payload: object): Promise<number> {
      if (!configured) return Promise.resolve(0);
      return upload(origin, '/api/feedback', payload, 90_000);
    },
    async preference(enabled?: boolean) {
      if (!configured) return null;
      return (await (typeof enabled === 'boolean' ? change(enabled) : state)).enabled;
    },
    async report() {
      if (!configured || started) return;
      started = true;
      try {
        const current = await change();
        if (!current.enabled || !current.token) return;
        await post(origin, '/api/start', { token: current.token }, 4000);
      } catch {
        // Best effort only. No retry queue, IP logging or impact on launching the app.
      }
    },
    async exit() {
      if (!started || exited) return;
      exited = true;
      if (!(await state).enabled) return;
      const seconds = Math.min(31536000, Math.round(process.uptime()));
      await post(origin, '/api/exit', { seconds }, 1200).catch(() => false);
    },
  };
}
