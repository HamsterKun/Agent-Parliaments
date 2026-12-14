import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

const lifetime = 12 * 3600;
const cookie = '__Host-ap-session';
const options = 'Path=/; Secure; HttpOnly; SameSite=Strict';

export function protect(handler, hex) {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw Error('Invalid dashboard credential');
  const digest = Buffer.from(hex, 'hex');
  const login = readFileSync(new URL('./public/login.html', import.meta.url), 'utf8');
  const sessions = new Map();
  let attempts = 0;
  let reset = 0;
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const page = (status, message) => res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(login.replace('<!--message-->', message));
    const redirect = (id, age) => res.writeHead(303, {
      Location: '/', 'Set-Cookie': cookie+'='+id+'; '+options+'; Max-Age='+age,
    }).end();
    const id = req.headers.cookie?.match(/(?:^|;\s*)__Host-ap-session=([a-f0-9]{64})(?:;|$)/)?.[1];
    const now = Date.now();
    if (req.method === 'POST') {
      if (req.headers.origin !== 'https://'+req.headers.host) return res.writeHead(403).end();
      if (req.url === '/logout') {
        sessions.delete(id);
        return redirect('', 0);
      }
      if (req.url !== '/login') return res.writeHead(404).end();
      if (now >= reset) { attempts = 0; reset = now + 60000; }
      if (++attempts > 30) return page(429, '请求过于频繁，请稍后再试。');
      if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded' ||
          !(Number(req.headers['content-length']) <= 512)) return res.writeHead(400).end();
      let body = '';
      try { for await (const chunk of req) body += chunk; }
      catch { return res.writeHead(400).end(); }
      const password = new URLSearchParams(body).get('password') ?? '';
      const submitted = createHash('sha256').update(password).digest();
      if (!timingSafeEqual(digest, submitted)) return page(401, '密码不正确，请重新输入。');
      const session = randomBytes(32).toString('hex');
      if (sessions.size >= 32) sessions.delete(sessions.keys().next().value);
      sessions.set(session, now + lifetime * 1000);
      return redirect(session, lifetime);
    }
    if (req.url === '/icon.svg' || req.url === '/style.css') return handler(req, res);
    if ((sessions.get(id) ?? 0) <= now) {
      sessions.delete(id);
      return req.url === '/' ? page(200, '') : res.writeHead(401).end();
    }
    return handler(req, res);
  };
}
