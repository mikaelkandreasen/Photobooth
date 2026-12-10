'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-set-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};

test('pause screen times are one global setting, with defaults, limits and the event data carrying them', async () => {
  assert.deepEqual((await call('GET', '/api/settings')).json.saver, { idleSec: 180, slideSec: 45 });
  assert.equal((await call('PUT', '/api/settings', { saver: { idleSec: 5, slideSec: 45 } })).status, 400);
  assert.equal((await call('PUT', '/api/settings', { saver: { idleSec: 120, slideSec: 'x' } })).status, 400);
  assert.equal((await call('PUT', '/api/settings', { saver: { idleSec: 120, slideSec: 30 } })).status, 200);
  const a = (await call('POST', '/api/events', { name: 'A' })).json;
  const b = (await call('POST', '/api/events', { name: 'B' })).json;
  for (const e of [a, b]) assert.deepEqual((await call('GET', `/api/events/${e.id}`)).json.saver, { idleSec: 120, slideSec: 30 });
});

test('changing the settings needs the admin login', async () => {
  assert.equal((await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
});
