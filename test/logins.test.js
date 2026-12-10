'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-lg-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '', geoLookup: false });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.close());

const login = async (headers = {}) => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ password: 'pw' }) });
  return r.headers.get('set-cookie').split(';')[0];
};
const logins = async (cookie) => (await (await fetch(`${base}/api/logins`, { headers: { cookie } })).json()).logins;

test('every login is recorded with method, IP, Cloudflare location and browser; logout ends it', async () => {
  const c1 = await login({ 'cf-connecting-ip': '203.0.113.7', 'cf-ipcountry': 'DK', 'cf-ipcity': 'Skanderborg', 'user-agent': 'Mozilla/5.0 Chrome/120 Safari/537.36' });
  // the test server sees 127.0.0.1, so the IP comes from the Cloudflare header
  let list = await logins(c1);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].ip, list[0].country, list[0].city, list[0].method, list[0].current, list[0].endedAt], ['203.0.113.7', 'DK', 'Skanderborg', 'password', true, null]);
  const c2 = await login();
  list = await logins(c2);
  assert.equal(list.length, 2);
  assert.equal(list.filter((l) => l.current).length, 1);
  assert.equal(list[0].country, 'LAN');
  await fetch(`${base}/api/logout`, { method: 'POST', headers: { cookie: c2 } });
  list = await logins(c1);
  const ended = list.find((l) => l.endReason === 'logout');
  assert.ok(ended && ended.endedAt >= ended.startedAt);
});

test('login history needs the admin login, and a forged cookie is not accepted', async () => {
  assert.equal((await fetch(`${base}/api/logins`)).status, 401);
  assert.equal((await fetch(`${base}/api/logins`, { headers: { cookie: 'pb_admin=abc.9999999999999.sig' } })).status, 401);
});

test('IP overview counts logins and failed attempts per address', async () => {
  const fail = (ip) => fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ password: 'wrong' }) });
  const c = await login({ 'cf-connecting-ip': '198.51.100.9' });
  await login({ 'cf-connecting-ip': '198.51.100.9' });
  await fail('198.51.100.9'); await fail('192.0.2.66'); await fail('192.0.2.66');
  const st = (await (await fetch(`${base}/api/logins/stats`, { headers: { cookie: c } })).json());
  const nine = st.ips.find((r) => r.ip === '198.51.100.9');
  assert.deepEqual([nine.logins, nine.failed], [2, 1]);
  const bad = st.ips.find((r) => r.ip === '192.0.2.66');
  assert.deepEqual([bad.logins, bad.failed], [0, 2]);
  assert.ok(st.summary.logins >= 3 && st.summary.ips >= 2 && st.summary.failed >= 3);
  assert.equal((await fetch(`${base}/api/logins/stats`)).status, 401);
});
