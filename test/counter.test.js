'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-cnt-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body, c = cookie) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};

test('the photo session counter can be reset without touching the sessions; countdown goes up to 30 s and is handed to every new session', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Fest', countdown: 12, shots: 2 })).json;
  assert.equal(ev.countdown, 12);
  assert.equal((await call('POST', '/api/events', { name: 'X', countdown: 31 })).status, 400);
  app.db.prepare('UPDATE events SET press_count = 7 WHERE id = ?').run(ev.id);
  app.db.prepare('INSERT INTO sessions (id, event_id, created_at) VALUES (?,?,?)').run('s1', ev.id, Date.now());
  assert.equal((await call('POST', `/api/events/${ev.id}/reset-counter`, {}, '')).status, 401);
  assert.equal((await call('POST', `/api/events/${ev.id}/reset-counter`, {})).json.pressCount, 0);
  assert.equal((await call('GET', `/api/events/${ev.id}`)).json.pressCount, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  assert.equal((await call('POST', '/api/events/nope/reset-counter', {})).status, 404);
  const log = app.db.prepare("SELECT detail FROM audit_log WHERE action = 'counter_reset'").get();
  assert.equal(JSON.parse(log.detail).was, 7);
});
