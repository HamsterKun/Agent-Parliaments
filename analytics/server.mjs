import { createServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { protect } from './access.mjs';
import { DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url));
const dayMs = 86400000;
const local = time => new Date(time + 8 * 3600000).toISOString();
const date = time => local(time).slice(0, 10);

export function statistics(file = ':memory:', clock = Date.now) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS seen(day TEXT, digest BLOB, PRIMARY KEY(day, digest)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS exits(day TEXT, bucket INTEGER, count INTEGER, seconds INTEGER, PRIMARY KEY(day,bucket)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS totals(day TEXT, hour INTEGER, launches INTEGER, firsts INTEGER, PRIMARY KEY(day,hour)) WITHOUT ROWID;
  `);
  const unique = db.prepare('INSERT OR IGNORE INTO seen VALUES(?,?)');
  const increment = db.prepare(`INSERT INTO totals VALUES (?,?,1,?)
    ON CONFLICT(day,hour) DO UPDATE SET launches=launches+1, firsts=firsts+excluded.firsts`);
  const rows = db.prepare('SELECT day,hour,launches,firsts FROM totals WHERE day>=? AND day<=? ORDER BY day,hour');
  const exit = db.prepare(`INSERT INTO exits VALUES(?,?,1,?) ON CONFLICT(day,bucket)
    DO UPDATE SET count=count+1, seconds=seconds+excluded.seconds`);
  const durations = db.prepare('SELECT * FROM exits WHERE day>=? AND day<=?');
  let current;
  function expire(now = clock()) {
    const today = date(now);
    if (today !== current) {
      db.prepare('DELETE FROM seen WHERE day<>?').run(today);
      db.prepare('DELETE FROM totals WHERE day<?').run(date(now - 89 * dayMs));
      db.prepare('DELETE FROM exits WHERE day<?').run(date(now - 89 * dayMs));
      current = today;
    }
  }
  expire();
  const timer = setInterval(expire, 60000).unref();
  return {
    close() { clearInterval(timer); db.close(); },
    record(token) {
      const now = clock();
      expire(now);
      const hour = Number(local(now).slice(11, 13));
      const digest = createHash('sha256').update(current).update(token).digest();
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = unique.run(current, digest);
        increment.run(current, hour, result.changes);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    recordExit(seconds) {
      expire();
      const bucket = seconds < 300 ? 0 : seconds < 1800 ? 1 : seconds < 7200 ? 2 : 3;
      exit.run(current, bucket, seconds);
    },
    summary() {
      const now = clock();
      expire(now);
      const days = Array.from({ length: 90 }, (_, i) => ({
        day: date(now - (89 - i) * dayMs), dau: 0, launches: 0, exits: 0, seconds: 0, buckets: [0,0,0,0], hours: Array(24).fill(0),
      }));
      const index = new Map(days.map(day => [day.day, day]));
      for (const row of rows.all(days[0].day, current)) {
        const day = index.get(row.day);
        day.hours[row.hour] = row.launches;
        day.launches += row.launches;
        day.dau += row.firsts;
      }
      for (const row of durations.all(days[0].day, current)) {
        const day = index.get(row.day);
        day.exits += row.count;
        day.seconds += row.seconds;
        day.buckets[row.bucket] = row.count;
      }
      return { days, updated: local(now).slice(0, 16).replace('T', ' ') };
    },
  };
}

export function collector(stats, tls, web) {
  const serve = tls ? httpsServer : createServer;
  const server = serve({ ...tls, requestTimeout: 8000, headersTimeout: 6000, maxHeaderSize: 8192 }, async (req, res) => {
    if (web && !['/api/start', '/api/exit'].includes(req.url)) return web(req, res);
    const end = status => res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
    if (req.method !== 'POST' || !['/api/start', '/api/exit'].includes(req.url)) return end(404);
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return end(415);
    if (!(Number(req.headers['content-length']) <= 96)) return end(413);
    let value;
    try {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf8');
      value = JSON.parse(body);
    } catch { return end(400); }
    if (!value || Object.keys(value).length !== 1) return end(400);
    try {
      if (req.url === '/api/start') {
        if (typeof value.token !== 'string' || !/^[a-f0-9]{32}$/.test(value.token)) return end(400);
        stats.record(value.token);
      } else {
        if (!Number.isSafeInteger(value.seconds) || value.seconds < 0 || value.seconds > 31536000) return end(400);
        stats.recordExit(value.seconds);
      }
    } catch { return end(503); }
    end(204);
  });
  server.maxConnections = 128;
  return server;
}

function dashboardHandler(stats, localOnly) {
  const assets = new Map([['/', 'index.html', 'text/html'], ['/style.css', 'style.css', 'text/css'],
    ['/dashboard.js', 'dashboard.js', 'text/javascript'], ['/icon.svg', 'icon.svg', 'image/svg+xml']]
    .map(([url, name, type]) => [url, { type, data: readFileSync(join(here, 'public', name)) }]));
  return (req, res) => {
    if (localOnly && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return res.writeHead(403).end();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET') return res.writeHead(405).end();
    if (req.url === '/api/summary') {
      try {
        const data = JSON.stringify(stats.summary());
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(data);
      } catch { return res.writeHead(503).end(); }
    }
    const asset = assets.get(req.url);
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' }).end(asset.data);
  };
}

export function dashboard(stats) {
  return createServer(dashboardHandler(stats, true));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.env.DATA_DIR || join(here, 'data');
  mkdirSync(dir, { recursive: true });
  const stats = statistics(join(dir, 'activity.sqlite'));
  const tls = process.env.CREDENTIALS_DIRECTORY ? {
    cert: readFileSync(join(process.env.CREDENTIALS_DIRECTORY, 'server.crt')),
    key: readFileSync(join(process.env.CREDENTIALS_DIRECTORY, 'server.key')),
    minVersion: 'TLSv1.2',
  } : undefined;
  const web = tls && protect(dashboardHandler(stats, false),
    readFileSync(join(process.env.CREDENTIALS_DIRECTORY, 'dashboard.sha256'), 'utf8').trim());
  const services = [collector(stats, tls, web), dashboard(stats)];
  for (const [i, service] of services.entries()) {
    const host = !i && tls ? '0.0.0.0' : '127.0.0.1';
    const port = Number(i ? process.env.DASHBOARD_PORT || 8788 : process.env.COLLECTOR_PORT || 8787);
    service.listen(port, host, () => console.log(`${i ? 'Dashboard' : 'Collector'} http${!i && tls ? 's' : ''}://${host}:${port}`));
  }
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, async () => {
    await Promise.all(services.map(service => new Promise(done => service.close(done))));
    stats.close();
  });
}
