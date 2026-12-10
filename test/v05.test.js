'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createApp } = require('../src/server');

let app; let base; let dataDir; let admin; let eventId; let boothCookie; let code;
const realFetch = global.fetch;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF-test-image-bytes-'.repeat(50)), Buffer.from([0xff, 0xd9])]);

async function call(method, url, { cookie = admin, body } = {}) {
  const res = await realFetch(base + url, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, res };
}
function addSession(id, { token = null, photos = 2, withOriginal = true, createdAt = Date.now() } = {}) {
  app.db.prepare('INSERT INTO sessions (id, event_id, created_at, token) VALUES (?,?,?,?)').run(id, eventId, createdAt, token);
  for (let i = 1; i <= photos; i++) {
    const rel = `photos/${eventId}/${id}/${id}-${i}`;
    fs.mkdirSync(path.join(dataDir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dataDir, `${rel}-web.jpg`), JPEG);
    if (withOriginal) fs.writeFileSync(path.join(dataDir, `${rel}-orig.jpg`), Buffer.concat([JPEG, JPEG]));
    app.db.prepare('INSERT INTO photos (id, session_id, event_id, idx, token, web_path, orig_path, web_bytes, orig_bytes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(`${id}-${i}`, id, eventId, i, `ptok-${id}-${i}`, `${rel}-web.jpg`, withOriginal ? `${rel}-orig.jpg` : null, JPEG.length, JPEG.length * 2, createdAt + i * 1000);
  }
}
const addMail = (sid, to, status = 'sent') => app.db.prepare('INSERT INTO email_log (session_id, event_id, to_email, status, created_at) VALUES (?,?,?,?,?)').run(sid, eventId, to, status, Date.now());

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-v05-'));
  const dnsResolver = {
    resolveTxt: async (n) => (n === 'saem.dk' ? [['v=spf1 include:spf.brevo.com ~all']] : n === '_dmarc.saem.dk' ? [['v=DMARC1; p=none']] : (() => { throw new Error('ENODATA'); })()),
    resolveCname: async (n) => (n === 'brevo1._domainkey.saem.dk' ? ['b1.saem-dk.dkim.brevo.com'] : (() => { throw new Error('ENODATA'); })()),
  };
  app = createApp({ dataDir, adminPassword: 'pw', sessionSecret: 's', brevoApiKey: 'k', mailFromEmail: 'mikael@saem.dk', dnsResolver });
  base = `http://127.0.0.1:${await app.listen(0)}`;
  admin = (await call('POST', '/api/login', { cookie: '', body: { password: 'pw' } })).res.headers.getSetCookie()[0].split(';')[0];
  eventId = (await call('POST', '/api/events', { body: { name: 'V05', shots: 1, countdown: 0, qrShare: true, torchMode: 'shot', zoom: 2.5 } })).json.id;
  boothCookie = (await call('GET', `/booth/${eventId}`)).res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  code = (await call('POST', `/api/events/${eventId}/booth`, { cookie: boothCookie })).json.code;
});
after(async () => { global.fetch = realFetch; await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('event settings: torch, zoom, qr share and validation', async () => {
  const e = (await call('GET', `/api/events/${eventId}`)).json;
  assert.deepEqual([e.torchMode, e.zoom, e.qrShare], ['shot', 2.5, true]);
  assert.equal((await call('PUT', `/api/events/${eventId}`, { body: { name: 'V05', zoom: 99 } })).json.error, 'invalid_zoom');
  assert.equal((await call('PUT', `/api/events/${eventId}`, { body: { name: 'V05', startsAt: 2000, endsAt: 1000 } })).json.error, 'invalid_time');
});

test('opening hours: a closed event refuses new photo sessions', async () => {
  const put = (b) => call('PUT', `/api/events/${eventId}`, { body: { name: 'V05', qrShare: true, torchMode: 'shot', zoom: 2.5, ...b } });
  await put({ startsAt: Date.now() + 3600000 });
  assert.equal((await call('POST', `/api/booth/${code}/sessions`, { cookie: boothCookie })).json.error, 'event_closed');
  await put({ startsAt: Date.now() - 7200000, endsAt: Date.now() - 3600000 });
  assert.equal((await call('POST', `/api/booth/${code}/sessions`, { cookie: boothCookie })).json.error, 'event_closed');
  await put({ startsAt: null, endsAt: null });
  const ok = await call('POST', `/api/booth/${code}/sessions`, { cookie: boothCookie });
  assert.equal(ok.status, 201);
  assert.match(ok.json.shareToken, /^[A-Za-z0-9_-]{16,}$/); // qr share on -> token
});

test('zip: all originals in one valid archive, admin only', async () => {
  addSession('zipaaaaa'); addSession('zipbbbbb', { withOriginal: false, photos: 1 });
  assert.equal((await call('GET', `/api/events/${eventId}/photos.zip`, { cookie: boothCookie })).status, 401);
  const res = await realFetch(`${base}/api/events/${eventId}/photos.zip`, { headers: { cookie: admin } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  const file = path.join(dataDir, 'out.zip');
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const py = `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;n=z.namelist();print(len(n));print(sorted(i.file_size for i in z.infolist()))`;
  const out = execFileSync('python3', ['-c', py, file]).toString().trim().split('\n');
  assert.equal(out[0], '3');
  assert.equal(out[1], `[${JPEG.length}, ${JPEG.length * 2}, ${JPEG.length * 2}]`); // originals where present, web copy otherwise
});

test('privacy: find and delete everything for one email address', async () => {
  addSession('privaaaa'); addMail('privaaaa', 'Guest@Example.dk'); addSession('privbbbb', { photos: 1 }); addMail('privbbbb', 'guest@example.dk'); addSession('privcccc', { photos: 1 }); addMail('privcccc', 'other@example.dk');
  assert.equal((await call('POST', '/api/privacy/search', { cookie: boothCookie, body: { email: 'guest@example.dk' } })).status, 401);
  const s = (await call('POST', '/api/privacy/search', { body: { email: 'guest@example.dk' } })).json;
  assert.deepEqual([s.sessions, s.photos, s.mails], [2, 3, 2]);
  const d = (await call('POST', '/api/privacy/delete', { body: { email: 'GUEST@example.dk' } })).json;
  assert.deepEqual([d.sessions, d.photos], [2, 3]);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE id LIKE 'priv%'").get().n, 1); // the other guest is untouched
  assert.equal(fs.existsSync(path.join(dataDir, 'photos', eventId, 'privaaaa')), false);
  const audit = (await call('GET', '/api/audit')).text;
  assert.ok(audit.includes('privacy_delete') && !audit.toLowerCase().includes('guest@example.dk'));
});

test('system info, database backup and mail DNS check', async () => {
  const sys = (await call('GET', '/api/system')).json;
  assert.ok(sys.photos >= 3 && sys.photoBytes > 0 && sys.dbBytes > 0);
  assert.ok(sys.disk === null || (sys.disk.free > 0 && sys.disk.total >= sys.disk.free));
  const bak = await realFetch(`${base}/api/backup/db`, { headers: { cookie: admin } });
  assert.equal(bak.status, 200);
  assert.equal(Buffer.from(await bak.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await call('GET', '/api/backup/db', { cookie: boothCookie })).status, 401);
  const dns = (await call('GET', '/api/mail/dns')).json;
  assert.deepEqual([dns.domain, dns.spf.found, dns.spf.brevo, dns.dmarc.found, dns.dkim.found, dns.dkim.selector], ['saem.dk', true, true, true, true, 'brevo1']);
});

test('resend only to an address that already received the photos', async () => {
  addSession('resaaaaa', { photos: 1 }); addMail('resaaaaa', 'a@example.dk');
  global.fetch = async (url, init) => (String(url).startsWith('https://api.brevo.com') ? { ok: true, text: async () => '' } : realFetch(url, init));
  assert.equal((await call('POST', '/api/sessions/resaaaaa/resend', { body: { to: 'new@example.dk' } })).status, 403);
  assert.equal((await call('POST', '/api/sessions/resaaaaa/resend', { cookie: boothCookie, body: { to: 'a@example.dk' } })).status, 401);
  const ok = await call('POST', '/api/sessions/resaaaaa/resend', { body: { to: 'A@example.dk' } });
  assert.equal(ok.json.status, 'sent');
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE session_id = 'resaaaaa'").get().n, 2);
  global.fetch = realFetch;
});

test('public share page and original download need the session token (QR sharing)', async () => {
  addSession('shraaaaa', { token: 'share-token-0000000000', photos: 2 });
  addSession('shrbbbbb', { token: null, photos: 1 });
  const s = await call('GET', '/api/s/share-token-0000000000', { cookie: '' });
  assert.equal(s.status, 200);
  assert.equal(s.json.photos.length, 2);
  assert.ok(s.json.photos.every((p) => p.hasOriginal));
  assert.equal((await call('GET', '/api/s/nope', { cookie: '' })).status, 404);
  assert.equal((await realFetch(`${base}/o/ptok-shraaaaa-1`)).status, 200);
  assert.equal((await realFetch(`${base}/o/ptok-shrbbbbb-1`)).status, 404); // not shared: originals stay private
  assert.equal((await realFetch(`${base}/s/share-token-0000000000`)).status, 200);
});

test('themes: validated, saved, returned and every theme builds', async () => {
  const Themes = require('../public/assets/themes.js');
  for (const id of Themes.ids) {
    const b = Themes.build(id);
    assert.ok(b, id);
    for (const n of b.nodes) assert.ok(n.uri.startsWith('data:image/svg+xml'), id);
    assert.ok(Themes.swatch(id).uris.length >= 2, id);
  }
  assert.ok(Themes.ids.includes('christmas') && Themes.ids.includes('copper'));
  const bad = await call('POST', '/api/events', { body: { name: 'X', theme: 'nope' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'invalid_theme');
  const ok = await call('POST', '/api/events', { body: { name: 'X', theme: 'copper' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.theme, 'copper');
  const upd = await call('PUT', `/api/events/${ok.json.id}`, { body: { name: 'X', theme: 'easter' } });
  assert.equal(upd.json.theme, 'easter');
});
