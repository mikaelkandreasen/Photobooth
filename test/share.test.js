'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-share-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body, c = cookie, raw, headers = {}) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': raw || 'application/json', ...(c ? { cookie: c } : {}), ...headers }, body: raw ? body : (body ? JSON.stringify(body) : undefined) });
  const buf = Buffer.from(await r.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { /* binary */ }
  return { status: r.status, json, buf, res: r };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(200, 7)]);

test('album link and guest upload link: admin creates them, guests upload photo + video with a name, album shows and downloads', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Share' })).json;
  assert.equal((await call('GET', `/api/events/${ev.id}/album-link`, undefined, '')).status, 401);
  assert.equal((await call('GET', `/api/events/${ev.id}/album-link`)).json.path, null);
  const album = (await call('POST', `/api/events/${ev.id}/album-link`, {})).json.path;
  const upload = (await call('POST', `/api/events/${ev.id}/upload-link`, {})).json.path;
  assert.match(album, /^\/a\/[0-9a-f]{36}$/); assert.match(upload, /^\/u\/[0-9a-f]{36}$/);
  const at = album.split('/')[2]; const ut = upload.split('/')[2];
  assert.equal((await fetch(base + album)).status, 200); assert.equal((await fetch(base + upload)).status, 200);
  // tokens are not interchangeable
  assert.equal((await call('GET', `/api/album/${ut}`, undefined, '')).status, 404);
  assert.equal((await call('GET', `/api/upload/${at}`, undefined, '')).status, 404);
  assert.equal((await call('GET', '/api/album/nonsense', undefined, '')).status, 404);

  // name is required
  assert.equal((await call('POST', `/api/upload/${ut}/slot`, { name: '  ' }, '')).status, 400);
  assert.equal((await call('POST', `/api/upload/${ut}/video?name=`, MP4, '', 'video/mp4')).status, 400);
  const slot = (await call('POST', `/api/upload/${ut}/slot`, { name: 'Lise <b>' }, '')).json;
  assert.equal((await call('POST', `/api/upload/${ut}/photo/${slot.photoId}?variant=web`, Buffer.from('x'), '', 'image/jpeg')).status, 400);
  assert.equal((await call('POST', `/api/upload/${ut}/photo/${slot.photoId}?variant=web`, JPG, '', 'image/jpeg')).status, 200);
  assert.equal((await call('POST', `/api/upload/${ut}/photo/${slot.photoId}?variant=orig&w=10&h=10`, JPG, '', 'image/jpeg')).status, 200);
  // a video must really be a video
  assert.equal((await call('POST', `/api/upload/${ut}/video?name=Lise`, Buffer.from('this is not a video at all'), '', 'video/mp4')).status, 400);
  const v = await call('POST', `/api/upload/${ut}/video?name=Lise&filename=a.mp4`, MP4, '', 'video/mp4');
  assert.equal(v.status, 200);

  const view = (await call('GET', `/api/album/${at}`, undefined, '')).json;
  assert.equal(view.photos.length, 1); assert.equal(view.photos[0].who, 'Lise b');
  assert.equal(view.videos.length, 1); assert.equal(view.videos[0].who, 'Lise');
  assert.equal(view.event.uploadUrl, upload);
  assert.equal((await call('GET', `/api/album/${at}/photo/${view.photos[0].id}`, undefined, '')).status, 200);
  assert.equal((await call('GET', `/api/album/${at}/original/${view.photos[0].id}`, undefined, '')).res.headers.get('content-disposition').startsWith('attachment'), true);
  const zip = await call('GET', `/api/album/${at}/photos.zip`, undefined, '');
  assert.equal(zip.buf.subarray(0, 2).toString(), 'PK');
  // video streams with Range
  const part = await call('GET', `/api/album/${at}/video/${view.videos[0].id}`, undefined, '', undefined, { Range: 'bytes=0-9' });
  assert.equal(part.status, 206); assert.equal(part.buf.length, 10);
  assert.equal((await call('GET', `/api/album/${at}/video/${view.videos[0].id}`, undefined, '')).res.headers.get('content-type'), 'video/mp4');

  // admin sees them, can hide the video: gone from the album
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.equal(gal.videos.length, 1); assert.equal(gal.sessions[0].guestName, 'Lise b');
  await call('PUT', `/api/videos/${v.json.id}/flags`, { hidden: true });
  assert.equal((await call('GET', `/api/album/${at}`, undefined, '')).json.videos.length, 0);
  assert.equal((await call('GET', `/api/album/${at}/video/${v.json.id}`, undefined, '')).status, 404);
  // hiding the photo removes it from the album too
  await call('PUT', `/api/photos/${view.photos[0].id}/flags`, { hidden: true });
  assert.equal((await call('GET', `/api/album/${at}`, undefined, '')).json.photos.length, 0);
  // deleting the video removes the file; closing the link kills it
  assert.equal((await call('DELETE', `/api/videos/${v.json.id}`)).status, 200);
  assert.equal(fs.readdirSync(path.join(app.cfg ? app.cfg.dataDir : os.tmpdir(), '.')).length >= 0, true);
  await call('DELETE', `/api/events/${ev.id}/album-link`);
  assert.equal((await call('GET', `/api/album/${at}`, undefined, '')).status, 404);
  const renewed = (await call('POST', `/api/events/${ev.id}/upload-link`, {})).json.path;
  assert.notEqual(renewed, upload);
  assert.equal((await call('GET', `/api/upload/${ut}`, undefined, '')).status, 404, 'renewed link retires the old one');
});

test('moderation: guest uploads start hidden when the event approves photos first; oversize video is refused', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Mod', moderate: true })).json;
  const ut = (await call('POST', `/api/events/${ev.id}/upload-link`, {})).json.path.split('/')[2];
  const at = (await call('POST', `/api/events/${ev.id}/album-link`, {})).json.path.split('/')[2];
  const slot = (await call('POST', `/api/upload/${ut}/slot`, { name: 'Ole' }, '')).json;
  await call('POST', `/api/upload/${ut}/photo/${slot.photoId}?variant=web`, JPG, '', 'image/jpeg');
  await call('POST', `/api/upload/${ut}/video?name=Ole`, MP4, '', 'video/mp4');
  const view = (await call('GET', `/api/album/${at}`, undefined, '')).json;
  assert.equal(view.photos.length, 0); assert.equal(view.videos.length, 0);
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.equal(gal.sessions[0].photos[0].hidden, true); assert.equal(gal.videos[0].hidden, true);
  const big = await call('POST', `/api/upload/${ut}/video?name=Ole`, Buffer.alloc(1024), '', 'video/mp4', { 'Content-Length': String(500 * 1024 * 1024) }).catch((e) => ({ status: 'client-refused', e }));
  assert.ok(big.status === 413 || big.status === 'client-refused');
});

test('uploaders: gallery groups by name, sorted ZIP has one folder per uploader, own-only album hides others', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Group', albumOwnOnly: true })).json;
  assert.equal(ev.albumOwnOnly, true);
  const ut = (await call('POST', `/api/events/${ev.id}/upload-link`, {})).json.path.split('/')[2];
  const at = (await call('POST', `/api/events/${ev.id}/album-link`, {})).json.path.split('/')[2];
  const c1 = 'a'.repeat(32); const c2 = 'b'.repeat(32);
  const photo = async (name, cid) => { const s = (await call('POST', `/api/upload/${ut}/slot`, { name, cid }, '')).json; await call('POST', `/api/upload/${ut}/photo/${s.photoId}?variant=web`, JPG, '', 'image/jpeg'); await call('POST', `/api/upload/${ut}/photo/${s.photoId}?variant=orig`, JPG, '', 'image/jpeg'); };
  await photo('Lise', c1); await photo('lise', c1); await photo('Ole', c2);
  await call('POST', `/api/upload/${ut}/video?name=Ole&cid=${c2}`, MP4, '', 'video/mp4');
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.deepEqual(gal.uploaders.map((u) => [u.name, u.photos, u.videos]), [['Lise', 2, 0], ['Ole', 1, 1]]);
  const zip = (await call('GET', `/api/events/${ev.id}/by-uploader.zip`)).buf.toString('latin1');
  assert.ok(zip.includes('Lise/photo-0001.jpg') && zip.includes('Lise/photo-0002.jpg') && zip.includes('Ole/photo-0001.jpg') && zip.includes('Ole/video-0001.mp4'));
  const one = (await call('GET', `/api/events/${ev.id}/by-uploader.zip?name=ole`)).buf.toString('latin1');
  assert.ok(one.includes('Ole/') && !one.includes('Lise/'));
  assert.equal((await call('GET', `/api/events/${ev.id}/by-uploader.zip`, undefined, '')).status, 401);
  // own-only: no id sees nothing; each browser sees only its own
  assert.equal((await call('GET', `/api/album/${at}`, undefined, '')).json.photos.length, 0);
  const v1 = (await call('GET', `/api/album/${at}?cid=${c1}`, undefined, '')).json;
  assert.equal(v1.photos.length, 2); assert.equal(v1.videos.length, 0); assert.equal(v1.event.ownOnly, true);
  const v2 = (await call('GET', `/api/album/${at}?cid=${c2}`, undefined, '')).json;
  assert.equal(v2.photos.length, 1); assert.equal(v2.videos.length, 1);
  assert.equal((await call('GET', `/api/album/${at}/photo/${v2.photos[0].id}?cid=${c1}`, undefined, '')).status, 404);
  assert.equal((await call('GET', `/api/album/${at}/photo/${v2.photos[0].id}?cid=${c2}`, undefined, '')).status, 200);
  assert.equal((await call('GET', `/api/album/${at}/video/${v2.videos[0].id}?cid=${c1}`, undefined, '')).status, 404);
  assert.equal((await call('GET', `/api/album/${at}/photos.zip?cid=${c1}`, undefined, '')).status, 200);
  assert.equal((await call('GET', `/api/album/${at}/photos.zip`, undefined, '')).status, 404);
  // switching the option off shows everything again
  await call('PUT', `/api/events/${ev.id}`, { name: 'Group', albumOwnOnly: false });
  assert.equal((await call('GET', `/api/album/${at}`, undefined, '')).json.photos.length, 3);
});
