'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stripGps } = require('../src/exif');
const { createApp } = require('../src/server');

// a minimal JPEG whose EXIF holds an orientation tag and a GPS block (latitude as 3 rationals at offset 0x40)
function jpegWithGps() {
  const tiff = Buffer.alloc(0x60);
  tiff.write('II', 0); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(2, 8);                                                        // IFD0: 2 entries
  tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(6, 18); // orientation = 6
  tiff.writeUInt16LE(0x8825, 22); tiff.writeUInt16LE(4, 24); tiff.writeUInt32LE(1, 26); tiff.writeUInt32LE(0x24, 30); // GPS IFD at 0x24
  tiff.writeUInt32LE(0, 34);
  tiff.writeUInt16LE(2, 0x24);                                                     // GPS IFD: 2 entries
  tiff.writeUInt16LE(1, 0x26); tiff.writeUInt16LE(2, 0x28); tiff.writeUInt32LE(2, 0x2a); tiff.write('N\0', 0x2e, 'latin1'); // ref "N"
  tiff.writeUInt16LE(2, 0x32); tiff.writeUInt16LE(5, 0x34); tiff.writeUInt32LE(3, 0x36); tiff.writeUInt32LE(0x40, 0x3a);   // latitude -> 24 bytes
  tiff.fill(0x42, 0x40, 0x58);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const app1 = Buffer.alloc(4); app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(exif.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, exif, Buffer.from([0xff, 0xda, 0, 4, 0, 0, 1, 2, 3, 0xff, 0xd9])]);
}

test('stripGps zeroes the GPS values and directory but keeps the rest of the file', () => {
  const src = jpegWithGps();
  const out = stripGps(src);
  assert.equal(out.length, src.length);
  const base = 2 + 4 + 6; // start of the TIFF block
  assert.ok(src.subarray(base + 0x40, base + 0x58).every((b) => b === 0x42));
  assert.ok(out.subarray(base + 0x40, base + 0x58).every((b) => b === 0), 'latitude data is zeroed');
  assert.equal(out.readUInt16LE(base + 0x24), 0, 'GPS directory is empty');
  assert.equal(out.readUInt16LE(base + 18), 6, 'orientation is kept');
  assert.deepEqual(out.subarray(out.length - 11), src.subarray(src.length - 11), 'image data is untouched');
  assert.equal(src.readUInt16LE(base + 0x24), 2, 'the input buffer is not modified');
  const junk = Buffer.from('not a jpeg at all');
  assert.equal(stripGps(junk), junk);
});

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-sec-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body, c = cookie) => {
  const r = await fetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null), res: r };
};

test('"sign out all devices" removes pairing codes and invalidates booth cookies issued before', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Fest', boothGallery: true })).json;
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  const open = await call('GET', `/booth/${ev.id}`);
  const boothCookie = open.res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('pb_booth='));
  assert.ok(boothCookie);
  assert.equal((await call('GET', `/api/events/${ev.id}/booth-gallery`, undefined, boothCookie)).status, 200);
  assert.equal((await fetch(`${base}/api/camera/${code}/check`)).status, 200);
  assert.equal((await call('POST', '/api/devices/revoke', {}, '')).status, 401);
  assert.equal((await call('POST', '/api/devices/revoke', {})).status, 200);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await call('GET', `/api/events/${ev.id}/booth-gallery`, undefined, boothCookie)).status, 401, 'old booth cookie is dead');
  assert.notEqual((await fetch(`${base}/api/camera/${code}/check`)).status, 200, 'old pairing code is dead');
  const open2 = await call('GET', `/booth/${ev.id}`);
  const fresh = open2.res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('pb_booth='));
  assert.equal((await call('GET', `/api/events/${ev.id}/booth-gallery`, undefined, fresh)).status, 200, 'a newly opened booth works');
});
