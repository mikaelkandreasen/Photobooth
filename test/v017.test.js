'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-017-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body, c = cookie) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(buf.toString()); } catch { /* not json */ }
  return { status: r.status, json, buf, res: r };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);

test('health endpoint needs admin and reports the basics', async () => {
  assert.equal((await call('GET', '/api/health', undefined, '')).status, 401);
  const h = (await call('GET', '/api/health')).json;
  assert.equal(h.db.integrity, 'ok');
  assert.ok(h.version && Array.isArray(h.booths) && h.activity);
  assert.equal((await call('GET', '/health')).status, 200);
});

test('moderation hides new photos from public surfaces; flags route toggles hidden/favourite', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Mod', moderate: true, askName: true, qrShare: true })).json;
  assert.equal(ev.moderate, true); assert.equal(ev.askName, true);
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  const s = (await call('POST', `/api/booth/${code}/sessions`, { guestName: '  Anna  ' })).json;
  assert.ok(s.sessionId);
  const ctrl = new AbortController();
  const phone = await fetch(`${base}/api/camera/${code}/stream?cid=phone-aaaa-1111`, { signal: ctrl.signal });
  assert.equal(phone.status, 200);
  const t = (await call('POST', `/api/booth/${code}/trigger`, { sessionId: s.sessionId, idx: 1 })).json;
  const photoId = t.photoId;
  assert.ok(photoId);
  await fetch(`${base}/api/camera/${code}/photo?photo=${photoId}&variant=web`, { method: 'POST', body: JPG });
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.equal(gal.sessions[0].guestName, 'Anna');
  assert.equal(gal.sessions[0].photos[0].hidden, true);
  const feed = (await call('GET', `/api/events/${ev.id}/booth-gallery`)).json;
  assert.equal(feed.photos.length, 0);
  assert.equal((await call('PUT', `/api/photos/${photoId}/flags`, { hidden: false, favorite: true })).json.favorite, true);
  assert.equal((await call('GET', `/api/events/${ev.id}/booth-gallery`)).json.photos.length, 1);
  const zip = await call('GET', `/api/sessions/${s.sessionId}/photos.zip`);
  assert.equal(zip.status, 200); assert.equal(zip.buf.subarray(0, 2).toString(), 'PK');
  const guestZip = await call('GET', `/api/s/${s.shareToken}/photos.zip`, undefined, '');
  assert.equal(guestZip.status, 200);
  assert.equal((await call('GET', '/api/s/nope/photos.zip', undefined, '')).status, 404);
  ctrl.abort();
});
