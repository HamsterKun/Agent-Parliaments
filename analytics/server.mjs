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

// Feedback: what the user typed, up to four pasted screenshots and, if they agreed, the tail of the app's log
const feedbackDays = 180;
const feedbackLimits = { text: 5000, log: 400000, images: 4, imageBytes: 4 * 1024 * 1024, body: 24 * 1024 * 1024 };
const imageTypes = {
  'image/png': data => data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': data => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff,
  'image/gif': data => data.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': data => data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP',
};

/** A feedback upload checked field by field; null when anything is missing, too large or not what it claims */
export function parseFeedback(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).some(key => !['text', 'version', 'platform', 'log', 'images'].includes(key))) return null;
  const { text = '', version, platform, log, images = [] } = value;
  if (typeof text !== 'string' || text.length > feedbackLimits.text) return null;
  if (typeof version !== 'string' || !/^[\w.+-]{1,32}$/.test(version)) return null;
  if (typeof platform !== 'string' || platform.length > 80) return null;
  if (log !== undefined && (typeof log !== 'string' || log.length > feedbackLimits.log)) return null;
  if (!Array.isArray(images) || images.length > feedbackLimits.images) return null;
  const decoded = [];
  for (const image of images) {
    if (!image || typeof image !== 'object' || typeof image.data !== 'string' || !(image.type in imageTypes)) return null;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) return null;
    const data = Buffer.from(image.data, 'base64');
    if (!data.length || data.length > feedbackLimits.imageBytes || !imageTypes[image.type](data)) return null;
    decoded.push({ type: image.type, data });
  }
  if (!text.trim() && !decoded.length) return null;
  return { text: text.trim(), version, platform, log: log || null, images: decoded };
}

export function statistics(file = ':memory:', clock = Date.now) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS seen(day TEXT, digest BLOB, PRIMARY KEY(day, digest)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS exits(day TEXT, bucket INTEGER, count INTEGER, seconds INTEGER, PRIMARY KEY(day,bucket)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS totals(day TEXT, hour INTEGER, launches INTEGER, firsts INTEGER, PRIMARY KEY(day,hour)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY, received INTEGER, version TEXT, platform TEXT, text TEXT, log TEXT);
    CREATE TABLE IF NOT EXISTS feedback_images(feedback INTEGER, idx INTEGER, type TEXT, data BLOB, PRIMARY KEY(feedback,idx)) WITHOUT ROWID;
  `);
  const addFeedback = db.prepare('INSERT INTO feedback(received,version,platform,text,log) VALUES(?,?,?,?,?)');
  const addImage = db.prepare('INSERT INTO feedback_images VALUES(?,?,?,?)');
  const listFeedback = db.prepare(`SELECT id,received,version,platform,text,length(log) AS logChars,
    (SELECT count(*) FROM feedback_images WHERE feedback=feedback.id) AS images FROM feedback ORDER BY id DESC LIMIT 300`);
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
      db.prepare('DELETE FROM feedback_images WHERE feedback IN (SELECT id FROM feedback WHERE received<?)').run(now - feedbackDays * dayMs);
      db.prepare('DELETE FROM feedback WHERE received<?').run(now - feedbackDays * dayMs);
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
    recordFeedback(entry) {
      expire();
      db.exec('BEGIN IMMEDIATE');
      try {
        const { lastInsertRowid } = addFeedback.run(clock(), entry.version, entry.platform, entry.text, entry.log);
        entry.images.forEach((image, index) => addImage.run(lastInsertRowid, index, image.type, image.data));
        db.exec('COMMIT');
        return Number(lastInsertRowid);
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    feedback() {
      return listFeedback.all().map(row => ({ ...row, received: local(row.received).slice(0, 16).replace('T', ' ') }));
    },
    feedbackImage(id, index) {
      return db.prepare('SELECT type,data FROM feedback_images WHERE feedback=? AND idx=?').get(id, index);
    },
    feedbackLog(id) {
      return db.prepare('SELECT log FROM feedback WHERE id=?').get(id)?.log ?? undefined;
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

async function readFeedback(req, res, stats, limiter) {
  const end = status => res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return end(415);
  if (!(Number(req.headers['content-length']) <= feedbackLimits.body)) return end(413);
  let value;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > feedbackLimits.body) return end(413);
      chunks.push(chunk);
    }
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return end(400); }
  const entry = parseFeedback(value);
  if (!entry) return end(400);
  if (!limiter()) return end(429);
  try { stats.recordFeedback(entry); } catch { return end(503); }
  end(204);
}

/** At most `limit` feedback uploads per hour across everyone: the endpoint has no sign-in */
function hourlyLimit(limit, clock = Date.now) {
  let window = 0;
  let count = 0;
  return () => {
    const now = clock();
    if (now - window >= 3600000) { window = now; count = 0; }
    return ++count <= limit;
  };
}

export function collector(stats, tls, web, feedbackPerHour = 120) {
  const serve = tls ? httpsServer : createServer;
  const limiter = hourlyLimit(feedbackPerHour);
  // Uploads with screenshots take longer than the tiny start and exit reports
  const server = serve({ ...tls, requestTimeout: 120000, headersTimeout: 6000, maxHeaderSize: 8192 }, async (req, res) => {
    if (web && !['/api/start', '/api/exit', '/api/feedback'].includes(req.url)) return web(req, res);
    const end = status => res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
    if (req.method === 'POST' && req.url === '/api/feedback') return readFeedback(req, res, stats, limiter);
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
    if (req.url === '/api/feedbacks') {
      try {
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stats.feedback()));
      } catch { return res.writeHead(503).end(); }
    }
    const image = /^\/api\/feedbacks\/(\d+)\/images\/(\d)$/.exec(req.url);
    if (image) {
      const found = stats.feedbackImage(Number(image[1]), Number(image[2]));
      return found ? res.writeHead(200, { 'Content-Type': found.type }).end(found.data) : res.writeHead(404).end();
    }
    const log = /^\/api\/feedbacks\/(\d+)\/log$/.exec(req.url);
    if (log) {
      const text = stats.feedbackLog(Number(log[1]));
      return text === undefined ? res.writeHead(404).end() : res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="feedback-${log[1]}.log"`,
      }).end(text);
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
