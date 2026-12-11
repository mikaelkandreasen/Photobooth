'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-cam-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);

test('camera test: 409 without a phone; with a phone it times one photo and removes it', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Cam' })).json;
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  assert.equal((await call('POST', `/api/booths/${code}/test`, {})).status, 409);

  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/camera/${code}/stream?cid=phone-aaaa-1111`, { signal: ctrl.signal });
  const reader = res.body.getReader();
  let buf = '';
  const answer = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += Buffer.from(value).toString();
      const m = /event: capture\ndata: (.*)\n/.exec(buf);
      if (m) {
        const { photoId } = JSON.parse(m[1]);
        await fetch(`${base}/api/camera/${code}/photo?photo=${photoId}&variant=web`, { method: 'POST', body: JPG });
        return;
      }
    }
  })();
  const r = await call('POST', `/api/booths/${code}/test`, {});
  await answer;
  assert.equal(r.json.ok, true);
  assert.ok(r.json.ms >= 0 && r.json.bytes === JPG.length);
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.equal(gal.sessions.length, 0, 'test photo is gone');
  const h = (await call('GET', '/api/health')).json;
  assert.equal(h.booths[0].cameraOnline, true);
  ctrl.abort();
});

test('strip and GIF extras: stored per session, served by share token, in the ZIP, validated', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Ex', shots: 2, makeStrip: true, makeGif: true, qrShare: true })).json;
  assert.equal(ev.makeStrip, true); assert.equal(ev.makeGif, true);
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  const s = (await call('POST', `/api/booth/${code}/sessions`, {})).json;
  const put = (kind, body) => fetch(`${base}/api/booth/${code}/sessions/${s.sessionId}/extra?kind=${kind}`, { method: 'POST', headers: { cookie }, body });
  assert.equal((await put('strip', Buffer.from('nope'))).status, 400);
  assert.equal((await put('gif', JPG)).status, 400);
  assert.equal((await put('other', JPG)).status, 400);
  assert.equal((await put('strip', JPG)).status, 200);
  assert.equal((await put('gif', Buffer.from('GIF89a-and-more'))).status, 200);
  const sh = await (await fetch(`${base}/api/s/${s.shareToken}`)).json();
  assert.deepEqual(sh.extras, { strip: true, gif: true });
  const strip = await fetch(`${base}/x/${s.shareToken}/strip`);
  assert.equal(strip.status, 200);
  assert.equal((await fetch(`${base}/x/${s.shareToken}/gif`)).status, 200);
  assert.equal((await fetch(`${base}/x/bad/strip`)).status, 404);
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.equal(gal.sessions.length, 0, 'sessions without web photos are not listed');
  // disabled on another event
  const ev2 = (await call('POST', '/api/events', { name: 'No' })).json;
  const code2 = (await call('POST', `/api/events/${ev2.id}/booth`, {})).json.code;
  const s2 = (await call('POST', `/api/booth/${code2}/sessions`, {})).json;
  const r = await fetch(`${base}/api/booth/${code2}/sessions/${s2.sessionId}/extra?kind=strip`, { method: 'POST', headers: { cookie }, body: JPG });
  assert.equal(r.status, 403);
});

test('look settings are validated and reach the phone; live page and hidden photos on the display feed', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Look', look: { filter: 'bw', frame: 'polaroid', stamp: 'heart' } })).json;
  assert.deepEqual(ev.look, { filter: 'bw', frame: 'polaroid', stamp: 'heart' });
  const bad = (await call('POST', '/api/events', { name: 'Bad', look: { filter: 'rm -rf', frame: 'x', stamp: '<b>' } })).json;
  assert.deepEqual(bad.look, { filter: 'none', frame: 'none', stamp: 'none' });
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  const ctrl = new AbortController();
  const res = await fetch(`${base}/api/camera/${code}/stream?cid=phone-bbbb-2222`, { signal: ctrl.signal });
  const reader = res.body.getReader();
  let buf = '';
  while (!/event: hello\ndata: (.*)\n/.test(buf)) buf += Buffer.from((await reader.read()).value).toString();
  const hello = JSON.parse(/event: hello\ndata: (.*)\n/.exec(buf)[1]);
  assert.deepEqual(hello.settings.look, { filter: 'bw', frame: 'polaroid', stamp: 'heart' });
  assert.equal(hello.settings.title, 'Look');

  const tok = (await call('POST', `/api/events/${ev.id}/display`, {})).json.path.split('/')[3];
  assert.equal((await fetch(`${base}/live/${tok}`)).status, 200);
  const s = (await call('POST', `/api/booth/${code}/sessions`, {})).json;
  const t = (await call('POST', `/api/booth/${code}/trigger`, { sessionId: s.sessionId, idx: 1 })).json;
  await fetch(`${base}/api/camera/${code}/photo?photo=${t.photoId}&variant=web`, { method: 'POST', body: JPG });
  assert.equal((await fetch(`${base}/api/display/${tok}/photo/${t.photoId}`)).status, 200);
  await call('PUT', `/api/photos/${t.photoId}/flags`, { hidden: true });
  assert.equal((await fetch(`${base}/api/display/${tok}/photo/${t.photoId}`)).status, 404, 'hidden photo is gone from the feed');
  ctrl.abort();
});
