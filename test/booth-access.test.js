'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let dataDir; let adminCookie; let eventId;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64), Buffer.from([0xff, 0xd9])]);

async function call(method, url, { cookie, body } = {}) {
  const res = await fetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, json, text, res };
}
const cookiesOf = (r) => r.res.headers.getSetCookie().map((c) => c.split(';')[0]);

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-booth-'));
  app = createApp({ dataDir, adminPassword: 'pw', sessionSecret: 's' });
  base = `http://127.0.0.1:${await app.listen(0)}`;
  adminCookie = cookiesOf(await call('POST', '/api/login', { body: { password: 'pw' } }))[0];
  eventId = (await call('POST', '/api/events', { cookie: adminCookie, body: { name: 'E', shots: 1, countdown: 0 } })).json.id;
});
after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('opening the booth drops the admin login and gives a booth-only token', async () => {
  const page = await call('GET', `/booth/${eventId}`, { cookie: adminCookie });
  assert.equal(page.status, 200);
  const set = cookiesOf(page);
  const booth = set.find((c) => c.startsWith('pb_booth=') && c.length > 12);
  assert.ok(booth);
  assert.ok(set.some((c) => c === 'pb_admin=')); // admin cookie cleared

  // the booth token runs the booth ...
  assert.equal((await call('GET', `/api/events/${eventId}`, { cookie: booth })).status, 200);
  const code = (await call('POST', `/api/events/${eventId}/booth`, { cookie: booth })).json.code;
  assert.ok(code);
  assert.equal((await call('POST', `/api/booth/${code}/sessions`, { cookie: booth })).status, 201);
  assert.equal((await call('GET', `/booth/${eventId}/gallery`, { cookie: booth })).status, 200);

  // ... but cannot touch anything admin
  assert.equal((await call('GET', '/api/events', { cookie: booth })).status, 401);
  assert.equal((await call('GET', '/api/audit', { cookie: booth })).status, 401);
  assert.equal((await call('GET', '/api/mail/status', { cookie: booth })).status, 401);
  assert.equal((await call('DELETE', `/api/events/${eventId}`, { cookie: booth })).status, 401);
  const admin = await call('GET', '/admin', { cookie: booth });
  assert.equal(admin.status, 302);
  assert.match(admin.res.headers.get('location'), /^\/login/);
});

test('a booth token is bound to its own event', async () => {
  const other = (await call('POST', '/api/events', { cookie: adminCookie, body: { name: 'Other' } })).json.id;
  const booth = cookiesOf(await call('GET', `/booth/${eventId}`, { cookie: adminCookie })).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  assert.equal((await call('GET', `/api/events/${other}`, { cookie: booth })).status, 401);
  assert.equal((await call('GET', `/booth/${other}`, { cookie: booth })).status, 302);
  assert.equal((await call('GET', `/booth/${eventId}`)).status, 302); // no cookie at all
  assert.equal((await call('GET', `/booth/${eventId}`, { cookie: 'pb_booth=forged.9999999999999.abc' })).status, 302);
});

test('booth gallery: web photos only, can be switched off', async () => {
  const booth = cookiesOf(await call('GET', `/booth/${eventId}`, { cookie: adminCookie })).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  const code = (await call('POST', `/api/events/${eventId}/booth`, { cookie: booth })).json.code;
  const sid = (await call('POST', `/api/booth/${code}/sessions`, { cookie: booth })).json.sessionId;
  const slot = { id: 'photo-1' }; // the trigger needs a live phone, so issue the slot directly
  app.db.prepare('INSERT INTO photos (id, session_id, event_id, idx, token, created_at) VALUES (?,?,?,?,?,?)').run(slot.id, sid, eventId, 1, 'tok-1', Date.now());
  const up = await fetch(`${base}/api/camera/${code}/photo?photo=${slot.id}&variant=web`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG });
  assert.ok(up.ok, `upload ${up.status}`);

  const g = await call('GET', `/api/events/${eventId}/booth-gallery`, { cookie: booth });
  assert.equal(g.status, 200);
  assert.equal(g.json.photos.length, 1);
  assert.equal((await call('GET', `/api/photos/${slot.id}/web`, { cookie: booth })).status, 200);
  assert.equal((await call('GET', `/api/photos/${slot.id}/original`, { cookie: booth })).status, 401);
  assert.equal((await call('GET', `/api/photos/${slot.id}/web`)).status, 401);
  assert.equal((await call('DELETE', `/api/sessions/${sid}`, { cookie: booth })).status, 401);

  await call('PUT', `/api/events/${eventId}`, { cookie: adminCookie, body: { name: 'E', shots: 1, countdown: 0, boothGallery: false } });
  assert.equal((await call('GET', `/api/events/${eventId}/booth-gallery`, { cookie: booth })).status, 403);
  assert.equal((await call('GET', `/api/photos/${slot.id}/web`, { cookie: booth })).status, 401);
});

test('camera check tells an unknown code from a known one', async () => {
  const booth = cookiesOf(await call('GET', `/booth/${eventId}`, { cookie: adminCookie })).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  const code = (await call('POST', `/api/events/${eventId}/booth`, { cookie: booth })).json.code;
  assert.equal((await call('GET', `/api/camera/${code}/check`)).status, 200);
  assert.equal((await call('GET', '/api/camera/ZZZZZZ/check')).status, 404);
});

test('purge keeps a booth that is in use and removes an idle one', async () => {
  const old = Date.now() - 3 * 24 * 3600 * 1000;
  const ins = app.db.prepare('INSERT INTO booths (code, event_id, created_at, last_seen) VALUES (?,?,?,?)');
  ins.run('KEEP22', eventId, old, Date.now() - 1000); // created long ago, used just now
  ins.run('DROP22', eventId, old, old + 1000);        // idle for days
  app.purge();
  const has = (c) => !!app.db.prepare('SELECT 1 FROM booths WHERE code = ?').get(c);
  assert.equal(has('KEEP22'), true);
  assert.equal(has('DROP22'), false);
});

test('pages reference version-stamped assets and a legacy phone without client id can still pair', async () => {
  const page = await call('GET', '/c');
  assert.match(page.text, /\/assets\/camera\.js\?v=\d+\.\d+\.\d+/);
  assert.match(page.text, /\/assets\/style\.css\?v=\d+\.\d+\.\d+/);
  assert.ok(!page.text.includes('__V__'));
  const booth = cookiesOf(await call('GET', `/booth/${eventId}`, { cookie: adminCookie })).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  const code = (await call('POST', `/api/events/${eventId}/booth`, { cookie: booth })).json.code;
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/camera/${code}/stream`, { signal: ctrl.signal });
  assert.equal(res.status, 200); // old cached script: no ?cid= and no refusal
  ctrl.abort();
});

test('every press of "take photo" is counted, also retakes, and the booth gets the total', async () => {
  const booth = cookiesOf(await call('GET', `/booth/${eventId}`, { cookie: adminCookie })).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  const code = (await call('POST', `/api/events/${eventId}/booth`, { cookie: booth })).json.code;
  const before = (await call('GET', `/api/events/${eventId}`, { cookie: booth })).json.pressCount;
  const a = await call('POST', `/api/booth/${code}/sessions`, { cookie: booth });
  assert.equal(a.json.pressCount, before + 1);
  await call('POST', `/api/booth/${code}/sessions/${a.json.sessionId}/discard`, { cookie: booth }); // a retake removes the session ...
  const b = await call('POST', `/api/booth/${code}/sessions`, { cookie: booth });
  assert.equal(b.json.pressCount, before + 2); // ... but not the count
  assert.equal((await call('GET', `/api/events/${eventId}`, { cookie: booth })).json.pressCount, before + 2);
  assert.equal((await call('GET', `/api/events/${eventId}/report`, { cookie: adminCookie })).json.event.pressCount, before + 2);
});
