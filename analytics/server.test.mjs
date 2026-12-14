import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { protect } from './access.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statistics, collector, dashboard } from './server.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('daily deduplication survives restart and resets at midnight UTC+8', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ap-stats-'));
  const file = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-14T14:00:00Z');
  let stats = statistics(file, () => now);
  t.after(() => { stats.close(); rmSync(dir, {recursive:true, force:true}); });
  stats.record('x');
  stats.close();
  stats = statistics(file, () => now);
  now += 3600000;
  stats.record('x');
  stats.record('y');
  stats.recordExit(60);
  stats.recordExit(1800);
  const today = stats.summary().days.at(-1);
  assert.equal(today.dau, 2);
  assert.equal(today.launches, 3);
  assert.deepEqual(today.hours.slice(-2), [1,2]);
  assert.deepEqual(today.buckets, [1,0,1,0]);
  assert.equal(today.seconds, 1860);
  now += 3600000;
  stats.record('x');
  assert.equal(stats.summary().days.at(-1).dau, 1);
  now += 90*86400000;
  assert.ok(stats.summary().days.every(d => !d.dau && !d.exits));
});

test('collector accepts only minimal payloads and exposes no dashboard data', async t => {
  const stats = statistics();
  const servers = [collector(stats), dashboard(stats)];
  t.after(() => { servers.forEach(s => s.close()); stats.close(); });
  const [api, ui] = await Promise.all(servers.map(s => new Promise(done => {
    s.listen(0, '127.0.0.1', () => done('http://127.0.0.1:'+s.address().port));
  })));
  const token = 'f'.repeat(32);
  const send = async (url,payload) => (await fetch(api+url, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)})).status;
  assert.equal(await send('/api/start',{token}),204);
  assert.equal(await send('/api/start',{token, name:'sample'}),400);
  assert.equal(await send('/api/exit',{seconds:-1}),400);
  assert.equal(await send('/api/exit',{seconds:95}),204);
  assert.equal(await send('/api/exit',{seconds:95,token}),400);
  assert.equal((await fetch(api+'/api/summary')).status,404);
  assert.equal((await fetch(ui+'/')).status,200);
  const summary = await (await fetch(ui+'/api/summary')).json();
  assert.equal(summary.days.at(-1).seconds,95);
  assert.equal(summary.days.at(-1).dau,1);
  assert.ok(!JSON.stringify(summary).includes(token));
});

test('dashboard requires login, supports logout and rejects cross-site submissions', async t => {
  const digest = createHash('sha256').update('test-pass').digest('hex');
  const server = createServer(protect((req,res) => res.end('private'),digest));
  t.after(() => server.close());
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  const host = '127.0.0.1:'+server.address().port;
  const url = 'http://'+host;
  const post = (route, password, cookie='', origin='https://'+host) => fetch(url+route,{
    method:'POST', headers:{origin,cookie}, redirect:'manual', body:new URLSearchParams({password}),
  });
  assert.match(await (await fetch(url)).text(),/type="password"/);
  assert.equal((await fetch(url+'/api/summary')).status,401);
  assert.equal((await post('/login','test-pass','','https://other.invalid')).status,403);
  assert.equal((await post('/login','wrong')).status,401);
  const login = await post('/login','test-pass');
  assert.equal(login.status,303);
  const header = login.headers.get('set-cookie');
  assert.match(header,/Secure; HttpOnly; SameSite=Strict/);
  const cookie = header.split(';')[0];
  const summary = () => fetch(url+'/api/summary',{headers:{cookie}});
  assert.equal(await (await summary()).text(),'private');
  assert.equal((await post('/logout','',cookie)).status,303);
  assert.equal((await summary()).status,401);
});
