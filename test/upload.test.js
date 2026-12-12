'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-up-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body, c = cookie, raw) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': raw ? 'image/jpeg' : 'application/json', ...(c ? { cookie: c } : {}) }, body: raw ? body : (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);

test('admin pre-loads photos: they appear in gallery, booth gallery and the TV feed; guests cannot upload', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Pre', boothGallery: true })).json;
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads`, {}, '')).status, 401);
  const slot = (await call('POST', `/api/events/${ev.id}/uploads`, {})).json;
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/${slot.photoId}?variant=web`, Buffer.from('nope'), cookie, true)).status, 400);
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/${slot.photoId}?variant=web`, JPG, '', true)).status, 401);
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/${slot.photoId}?variant=web`, JPG, cookie, true)).status, 200);
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/${slot.photoId}?variant=web`, JPG, cookie, true)).status, 409);
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/${slot.photoId}?variant=orig&w=4000&h=3000`, JPG, cookie, true)).status, 200);
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/nonsense?variant=web`, JPG, cookie, true)).status, 404);
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.equal(gal.sessions[0].uploaded, true);
  assert.equal(gal.sessions[0].photos[0].w, 4000);
  assert.equal((await call('GET', `/api/events/${ev.id}/booth-gallery`)).json.photos.length, 1);
  const tok = (await call('POST', `/api/events/${ev.id}/display`, {})).json.path.split('/')[3];
  assert.equal((await call('GET', `/api/display/${tok}/photos`, undefined, '')).json.photos.length, 1);
  assert.equal((await call('GET', `/api/events/${ev.id}`)).json.pressCount, 0, 'uploads do not count as sessions');
  // another event's photo cannot be filled through this event
  const ev2 = (await call('POST', '/api/events', { name: 'Other' })).json;
  const slot2 = (await call('POST', `/api/events/${ev2.id}/uploads`, {})).json;
  assert.equal((await call('POST', `/api/events/${ev.id}/uploads/${slot2.photoId}?variant=web`, JPG, cookie, true)).status, 404);
});
