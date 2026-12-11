'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let cookie;
before(async () => {
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-ch-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body, c = cookie) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(c ? { cookie: c } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);
const V1 = 'voter-aaaaaaaaaaaaaaaa1'; const V2 = 'voter-bbbbbbbbbbbbbbbb2';

test('challenges: set per event, picked by the booth, voted on, counted; one vote per voter and challenge', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Chal', askName: true, voting: true, challenges: ['Grimace', '  Grimace ', 'Couple', ''] })).json;
  assert.deepEqual(ev.challenges.map((c) => c.title), ['Grimace', 'Couple']);
  const ev2 = (await call('PUT', `/api/events/${ev.id}`, { name: 'Chal', askName: true, voting: true, challenges: ['Grimace', 'Group'] })).json;
  assert.equal(ev2.challenges[0].id, ev.challenges[0].id, 'unchanged title keeps its id');
  const [g] = ev2.challenges;
  const tok = (await call('POST', `/api/events/${ev.id}/display`, {})).json.path.split('/')[3];
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  const ctrl = new AbortController();
  await fetch(`${base}/api/camera/${code}/stream?cid=phone-eeee-5555`, { signal: ctrl.signal });
  const mk = async (name, challengeId) => {
    const s = (await call('POST', `/api/booth/${code}/sessions`, { guestName: name, challengeId })).json;
    const t = (await call('POST', `/api/booth/${code}/trigger`, { sessionId: s.sessionId, idx: 1 })).json;
    await fetch(`${base}/api/camera/${code}/photo?photo=${t.photoId}&variant=web`, { method: 'POST', body: JPG });
    return s.sessionId;
  };
  const a = await mk('Anna', g.id); const b = await mk('Ben', g.id); await mk('Cat', 'not-a-challenge');
  const view = (await call('GET', `/api/vote/${tok}?v=${V1}`, undefined, '')).json;
  assert.equal(view.challenges[0].entries.length, 2);
  assert.equal((await call('POST', `/api/vote/${tok}`, { voter: 'short', sessionId: a }, '')).status, 400);
  assert.equal((await call('POST', `/api/vote/${tok}`, { voter: V1, sessionId: a }, '')).status, 200);
  assert.equal((await call('POST', `/api/vote/${tok}`, { voter: V1, sessionId: b }, '')).status, 200, 'changing the vote is allowed');
  assert.equal((await call('POST', `/api/vote/${tok}`, { voter: V2, sessionId: b }, '')).status, 200);
  const res = (await call('GET', `/api/events/${ev.id}/challenge-results`)).json.challenges[0];
  assert.equal(res.entries[0].name, 'Ben'); assert.equal(res.entries[0].votes, 2); assert.equal(res.entries[1].votes, 0);
  assert.equal((await call('GET', `/api/events/${ev.id}/challenge-results`, undefined, '')).status, 401);
  assert.equal((await call('GET', '/api/vote/nonsense', undefined, '')).status, 404);
  // closing the vote
  await call('PUT', `/api/events/${ev.id}`, { name: 'Chal', voting: false, challenges: ['Grimace', 'Group'] });
  assert.equal((await call('POST', `/api/vote/${tok}`, { voter: V2, sessionId: a }, '')).status, 403);
  // removing a challenge drops its votes
  await call('PUT', `/api/events/${ev.id}`, { name: 'Chal', challenges: ['Group'] });
  assert.equal((await call('GET', `/api/events/${ev.id}/challenge-results`)).json.challenges.length, 1);
  assert.equal((await fetch(`${base}/vote/${tok}`)).status, 200);
  ctrl.abort();
});
