'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let dataDir; let admin; let eventId; let otherEvent;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64), Buffer.from([0xff, 0xd9])]);

async function call(method, url, { cookie, body } = {}) {
  const res = await fetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, res };
}
function addPhoto(event, id, t, withWeb = true) {
  const sess = `s-${id}`;
  app.db.prepare('INSERT INTO sessions (id, event_id, created_at) VALUES (?,?,?)').run(sess, event, t);
  let rel = null;
  if (withWeb) { rel = `photos/${event}/${id}-web.jpg`; fs.mkdirSync(path.join(dataDir, 'photos', String(event)), { recursive: true }); fs.writeFileSync(path.join(dataDir, rel), JPEG); }
  app.db.prepare('INSERT INTO photos (id, session_id, event_id, idx, token, web_path, created_at) VALUES (?,?,?,?,?,?,?)').run(id, sess, event, 1, `tok-${id}`, rel, t);
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-feed-'));
  app = createApp({ dataDir, adminPassword: 'pw', sessionSecret: 's' });
  base = `http://127.0.0.1:${await app.listen(0)}`;
  admin = (await call('POST', '/api/login', { body: { password: 'pw' } })).res.headers.getSetCookie().map((c) => c.split(';')[0])[0];
  eventId = (await call('POST', '/api/events', { cookie: admin, body: { name: 'Fest', shots: 1, countdown: 0 } })).json.id;
  otherEvent = (await call('POST', '/api/events', { cookie: admin, body: { name: 'Anden', shots: 1, countdown: 0 } })).json.id;
  addPhoto(eventId, 'p-old', 1000); addPhoto(eventId, 'p-new', 2000); addPhoto(eventId, 'p-gone', 3000, false); addPhoto(otherEvent, 'p-other', 4000);
});
after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('the feed is off until the admin makes a secret; the secret is only for admins to see', async () => {
  assert.equal((await call('GET', `/api/events/${eventId}/display`)).status, 401);
  assert.equal((await call('GET', `/api/events/${eventId}/display`, { cookie: admin })).json.path, null);
  assert.equal((await call('POST', `/api/events/${eventId}/display`)).status, 401);
  assert.equal((await call('GET', '/api/display/nope/photos')).status, 404);
  const made = await call('POST', `/api/events/${eventId}/display`, { cookie: admin, body: {} });
  assert.match(made.json.path, /^\/api\/display\/[0-9a-f]{36}$/);
  const ev = (await call('GET', `/api/events/${eventId}`, { cookie: admin })).json;
  assert.equal(ev.displayFeed, true);
  assert.ok(!JSON.stringify(ev).includes(made.json.path.split('/').pop()), 'the secret is not in the event data');
});

test('the feed lists only this event\'s web photos, newest first, and serves only web images', async () => {
  const p = (await call('GET', `/api/events/${eventId}/display`, { cookie: admin })).json.path;
  const list = await call('GET', `${p}/photos`);
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.photos.map((x) => x.id), ['p-new', 'p-old'], 'no other event, no photo without a web file');
  assert.equal(list.json.event.name, 'Fest');
  assert.ok(!list.text.includes('tok-') && !list.text.includes('email'), 'nothing private');
  const img = await fetch(`${base}${p}/photo/p-new`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type'), /^image\//);
  assert.equal((await call('GET', `${p}/photo/p-other`)).status, 404, 'a photo of another event');
  assert.equal((await call('GET', `${p}/photo/p-gone`)).status, 404);
  assert.equal((await call('GET', `${p}/photo/..%2F..%2Fetc%2Fpasswd`)).status, 404);
  assert.equal((await call('GET', `${p.slice(0, -1)}0/photos`)).status, 404, 'wrong secret');
});

test('a new secret closes the old one, and turning the feed off closes it too', async () => {
  const old = (await call('GET', `/api/events/${eventId}/display`, { cookie: admin })).json.path;
  const fresh = (await call('POST', `/api/events/${eventId}/display`, { cookie: admin, body: {} })).json.path;
  assert.notEqual(fresh, old);
  assert.equal((await call('GET', `${old}/photos`)).status, 404);
  assert.equal((await call('GET', `${fresh}/photos`)).status, 200);
  assert.equal((await call('DELETE', `/api/events/${eventId}/display`, { cookie: admin })).json.path, null);
  assert.equal((await call('GET', `${fresh}/photos`)).status, 404);
  const log = (await call('GET', '/api/audit', { cookie: admin })).json.entries.map((e) => e.action);
  assert.ok(log.includes('display_feed_enabled') && log.includes('display_feed_disabled'));
});
