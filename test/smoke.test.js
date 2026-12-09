'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');
const { purgeExpired } = require('../src/retention');

let app;
let base;
let dataDir;
let cookie = '';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);

async function call(method, url, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), cookie, ...headers },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

// Minimal SSE client: collects events until closed.
async function sse(url, headers = {}) {
  const ctrl = new AbortController();
  const res = await fetch(base + url, { headers: { cookie, ...headers }, signal: ctrl.signal });
  const events = [];
  const waiters = [];
  (async () => {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block);
          const data = /^data: (.*)$/m.exec(block);
          if (ev && data) {
            const item = { event: ev[1], data: JSON.parse(data[1]) };
            events.push(item);
            waiters.splice(0).forEach((w) => w());
          }
        }
      }
    } catch { /* aborted */ }
  })();
  return {
    status: res.status,
    events,
    close: () => ctrl.abort(),
    async next(name, ms = 3000) {
      const start = Date.now();
      for (;;) {
        const i = events.findIndex((e) => e.event === name);
        if (i >= 0) return events.splice(i, 1)[0].data;
        if (Date.now() - start > ms) throw new Error(`timeout waiting for ${name}`);
        await new Promise((r) => { waiters.push(r); setTimeout(r, 50); });
      }
    },
  };
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-test-'));
  app = createApp({ dataDir, adminPassword: 'secret', sessionSecret: 'test-secret', brevoApiKey: '', publicUrl: 'http://example.test' });
  base = `http://127.0.0.1:${await app.listen(0)}`;
});

after(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('health and version are public', async () => {
  const h = await call('GET', '/healthz');
  assert.equal(h.status, 200);
  assert.equal(h.json.ok, true);
  const v = await call('GET', '/api/version');
  assert.match(v.json.version, /^\d+\.\d+\.\d+$/);
});

test('admin API and pages require login', async () => {
  assert.equal((await call('GET', '/api/events')).status, 401);
  const page = await fetch(`${base}/admin`, { redirect: 'manual' });
  assert.equal(page.status, 302);
  assert.match(page.headers.get('location'), /^\/login/);
});

test('login: wrong password rejected, right password sets cookie', async () => {
  assert.equal((await call('POST', '/api/login', { password: 'nope' })).status, 401);
  const ok = await call('POST', '/api/login', { password: 'secret' });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('GET', '/api/events')).status, 200);
});

test('cross-origin writes are rejected', async () => {
  const r = await call('POST', '/api/events', { name: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

test('event validation', async () => {
  assert.equal((await call('POST', '/api/events', { name: '' })).status, 400);
  assert.equal((await call('POST', '/api/events', { name: 'x', shots: 9 })).status, 400);
});

test('full flow: pair camera, capture, upload, gallery, email (skipped without Brevo), delete', async () => {
  const created = await call('POST', '/api/events', { name: 'Test party', shots: 2, countdown: 0, retentionDays: 30, lang: 'en' });
  assert.equal(created.status, 201);
  const ev = created.json;

  const { code } = (await call('POST', `/api/events/${ev.id}/booth`)).json;
  assert.match(code, /^[A-Z0-9]{6}$/);

  const booth = await sse(`/api/booth/${code}/stream`);
  assert.deepEqual(await booth.next('camera'), { connected: false });

  // phone connects (no login, only the code)
  const phone = await sse(`/api/camera/${code}/stream?cid=phone-aaaa-1111`, { cookie: '' });
  assert.equal(phone.status, 200);
  assert.equal((await phone.next('hello')).event.name, 'Test party');
  assert.deepEqual(await booth.next('camera'), { connected: true });

  // preview relay
  const prev = await call('POST', `/api/camera/${code}/preview`, JPEG, { cookie: '', 'Content-Type': 'image/jpeg', 'X-Client': 'phone-aaaa-1111' });
  assert.equal(prev.json.watching, true);
  assert.ok((await booth.next('preview')).img.length > 10);

  // wrong code is rejected
  assert.equal((await call('POST', '/api/camera/ZZZZZZ/preview', JPEG, { cookie: '' })).status, 404);

  const { sessionId } = (await call('POST', `/api/booth/${code}/sessions`)).json;
  const photoIds = [];
  for (const idx of [1, 2]) {
    const trig = await call('POST', `/api/booth/${code}/trigger`, { sessionId, idx });
    assert.equal(trig.status, 200);
    const cap = await phone.next('capture');
    assert.equal(cap.photoId, trig.json.photoId);
    assert.equal(cap.idx, idx);
    photoIds.push(cap.photoId);

    const web = await call('POST', `/api/camera/${code}/photo?photo=${cap.photoId}&variant=web`, JPEG, { cookie: '', 'Content-Type': 'image/jpeg' });
    assert.equal(web.status, 200);
    const shown = await booth.next('photo');
    assert.equal(shown.idx, idx);
    assert.equal((await fetch(`${base}/p/${shown.token}`)).status, 200); // public token link works

    const orig = await call('POST', `/api/camera/${code}/photo?photo=${cap.photoId}&variant=orig&w=4000&h=3000`, JPEG, { cookie: '', 'Content-Type': 'image/jpeg' });
    assert.equal(orig.status, 200);
    assert.equal((await booth.next('original')).idx, idx);
  }

  // uploads: only issued slots, only once, only JPEG
  assert.equal((await call('POST', `/api/camera/${code}/photo?photo=${photoIds[0]}&variant=web`, JPEG, { cookie: '' })).status, 409);
  assert.equal((await call('POST', `/api/camera/${code}/photo?photo=nope&variant=web`, JPEG, { cookie: '' })).status, 404);
  assert.equal((await call('POST', `/api/camera/${code}/preview`, Buffer.from('not a jpeg'), { cookie: '', 'X-Client': 'phone-aaaa-1111' })).status, 400);

  // gallery
  const gal = await call('GET', `/api/events/${ev.id}/gallery`);
  assert.equal(gal.json.sessions.length, 1);
  assert.equal(gal.json.sessions[0].photos.length, 2);
  assert.equal(gal.json.sessions[0].photos[0].w, 4000);
  const origRes = await fetch(`${base}/api/photos/${photoIds[0]}/original`, { headers: { cookie } });
  assert.equal(origRes.status, 200);
  assert.ok(Buffer.from(await origRes.arrayBuffer()).equals(JPEG), 'original must be stored byte for byte');
  const webRes = await fetch(`${base}/api/photos/${photoIds[0]}/web`, { headers: { cookie } });
  assert.ok(Buffer.from(await webRes.arrayBuffer()).equals(JPEG), 'web copy must not be modified or watermarked');

  // email: validation, consent, dev mode (no Brevo configured -> skipped), per-session limit
  assert.equal((await call('POST', `/api/booth/${code}/email`, { sessionId, email: 'bad', consent: true })).status, 400);
  assert.equal((await call('POST', `/api/booth/${code}/email`, { sessionId, email: 'a@b.dk', consent: false })).status, 400);
  // too large to attach -> falls back to links
  app.cfg.mailMaxAttachBytes = 10;
  assert.equal((await call('POST', `/api/booth/${code}/email`, { sessionId, email: 'a@b.dk', consent: true })).status, 200);
  assert.ok((await call('GET', '/api/audit')).json.entries.some((e) => e.detail && e.detail.mode === 'links'));
  app.cfg.mailMaxAttachBytes = 3000000;
  const mail = await call('POST', `/api/booth/${code}/email`, { sessionId, email: 'a@b.dk', consent: true });
  assert.equal(mail.status, 200);
  assert.equal(mail.json.status, 'skipped');

  // audit has no email addresses
  const audit = await call('GET', '/api/audit');
  assert.ok(audit.json.entries.some((e) => e.action === 'email_sent'));
  assert.ok(!audit.text.includes('a@b.dk'));

  // a different phone cannot take over a connected camera ...
  const intruder = await sse(`/api/camera/${code}/stream?cid=intruder-0000-2222`, { cookie: '' });
  assert.deepEqual(await intruder.next('locked'), {});
  assert.equal((await call('POST', `/api/camera/${code}/preview`, JPEG, { cookie: '', 'Content-Type': 'image/jpeg', 'X-Client': 'intruder-0000-2222' })).status, 409);
  assert.equal((await call('GET', `/api/camera/${code}/stream`, undefined, { cookie: '' })).status, 400); // no client id
  // ... but the same phone reconnecting replaces its own stale connection
  const phone2 = await sse(`/api/camera/${code}/stream?cid=phone-aaaa-1111`, { cookie: '' });
  assert.deepEqual(await phone.next('replaced'), {});
  await phone2.next('hello');

  // discard + delete remove files
  const files = () => fs.readdirSync(path.join(dataDir, 'photos', ev.id, sessionId)).length;
  assert.equal(files(), 4);
  assert.equal((await call('DELETE', `/api/sessions/${sessionId}`)).status, 200);
  assert.equal(fs.existsSync(path.join(dataDir, 'photos', ev.id, sessionId)), false);

  booth.close(); phone.close(); phone2.close();
  assert.equal((await call('DELETE', `/api/events/${ev.id}`)).status, 200);
});

test('trigger without a camera returns 409', async () => {
  const ev = (await call('POST', '/api/events', { name: 'No cam' })).json;
  const { code } = (await call('POST', `/api/events/${ev.id}/booth`)).json;
  const { sessionId } = (await call('POST', `/api/booth/${code}/sessions`)).json;
  assert.equal((await call('POST', `/api/booth/${code}/trigger`, { sessionId, idx: 1 })).status, 409);
});

test('retention purge deletes expired sessions and files only', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Retention', retentionDays: 1 })).json;
  const { code } = (await call('POST', `/api/events/${ev.id}/booth`)).json;
  const phone = await sse(`/api/camera/${code}/stream?cid=phone-aaaa-1111`, { cookie: '' });
  await phone.next('hello');
  const mk = async () => {
    const { sessionId } = (await call('POST', `/api/booth/${code}/sessions`)).json;
    const { photoId } = (await call('POST', `/api/booth/${code}/trigger`, { sessionId, idx: 1 })).json;
    await call('POST', `/api/camera/${code}/photo?photo=${photoId}&variant=web`, JPEG, { cookie: '' });
    return sessionId;
  };
  const oldSession = await mk();
  const newSession = await mk();
  app.db.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(Date.now() - 3 * 24 * 3600 * 1000, oldSession);

  const r = purgeExpired({ db: app.db, dataDir });
  assert.equal(r.sessions, 1);
  assert.equal(fs.existsSync(path.join(dataDir, 'photos', ev.id, oldSession)), false);
  assert.equal(fs.existsSync(path.join(dataDir, 'photos', ev.id, newSession)), true);
  const log = (await call('GET', '/api/audit')).json.entries;
  assert.ok(log.some((e) => e.action === 'retention_purge'));
  phone.close();
});

test('login is rate limited', async () => {
  let last;
  for (let i = 0; i < 7; i++) last = await call('POST', '/api/login', { password: 'wrong' }, { cookie: '' });
  assert.equal(last.status, 429);
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 1)]);

test('event logo: upload, validation, public serving, replace, remove, cleanup', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Logo party' })).json;
  assert.equal(ev.logoUrl, null);

  // only PNG/JPEG/WebP; SVG and random data are rejected
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await call('POST', `/api/events/${ev.id}/logo`, svg, { 'Content-Type': 'image/svg+xml' })).status, 400);
  assert.equal((await call('POST', `/api/events/${ev.id}/logo`, Buffer.from('nope'), { 'Content-Type': 'image/png' })).status, 400);
  assert.equal((await call('POST', `/api/events/${ev.id}/logo`, Buffer.alloc(2 * 1024 * 1024 + 10, 1), { 'Content-Type': 'image/png' })).status, 413);
  assert.equal((await call('POST', `/api/events/${ev.id}/logo`, PNG, { cookie: '', 'Content-Type': 'image/png' })).status, 401);

  const up = await call('POST', `/api/events/${ev.id}/logo`, PNG, { 'Content-Type': 'image/png' });
  assert.equal(up.status, 200);
  assert.match(up.json.logoUrl, /^\/event-logo\/[\w-]+\.png$/);

  // public, long-cached, correct type
  const pub = await fetch(base + up.json.logoUrl);
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get('content-type'), 'image/png');
  assert.match(pub.headers.get('cache-control'), /immutable/);
  assert.ok(Buffer.from(await pub.arrayBuffer()).equals(PNG));
  assert.equal((await fetch(`${base}/event-logo/..%2F..%2Fphotobooth.db`)).status, 404);

  // replacing deletes the old file
  const first = path.join(dataDir, 'logos', path.basename(up.json.logoUrl));
  const up2 = await call('POST', `/api/events/${ev.id}/logo`, JPEG, { 'Content-Type': 'image/jpeg' });
  assert.match(up2.json.logoUrl, /\.jpg$/);
  assert.equal(fs.existsSync(first), false);

  // the event list and booth lookups carry the logo
  assert.equal((await call('GET', `/api/events/${ev.id}`)).json.logoUrl, up2.json.logoUrl);

  // remove
  const second = path.join(dataDir, 'logos', path.basename(up2.json.logoUrl));
  const del = await call('DELETE', `/api/events/${ev.id}/logo`);
  assert.equal(del.json.logoUrl, null);
  assert.equal(fs.existsSync(second), false);

  // deleting an event removes its logo too
  const up3 = await call('POST', `/api/events/${ev.id}/logo`, PNG, { 'Content-Type': 'image/png' });
  const third = path.join(dataDir, 'logos', path.basename(up3.json.logoUrl));
  assert.equal(fs.existsSync(third), true);
  await call('DELETE', `/api/events/${ev.id}`);
  assert.equal(fs.existsSync(third), false);
});

test('brand assets are served', async () => {
  for (const [url, type] of [['/brand/SAEM_logo_reverse.svg', 'image/svg+xml'], ['/fonts/SAEM-Hand.woff', 'font/woff'], ['/fonts/SAEM-Normal-Regular.woff', 'font/woff']]) {
    const r = await fetch(base + url);
    assert.equal(r.status, 200, url);
    assert.equal(r.headers.get('content-type'), type);
  }
});
