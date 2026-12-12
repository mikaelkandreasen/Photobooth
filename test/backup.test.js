'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');
const backup = require('../src/backup');
const { deleteSession } = require('../src/retention');

const DAY = 86400000;
let app; let dir; let rclone; let calls; let rcloneStatus = 200; let mails;
const realFetch = global.fetch;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-bk-'));
  calls = []; mails = [];
  rclone = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => { calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || '{}') }); res.writeHead(rcloneStatus, { 'content-type': 'application/json' }); res.end(rcloneStatus === 200 ? '{}' : '{"error":"boom"}'); });
  });
  await new Promise((r) => rclone.listen(0, '127.0.0.1', r));
  app = createApp({
    dataDir: dir, adminPassword: 'pw', sessionSecret: 's', backupTime: '',
    brevoApiKey: 'k', mailFromEmail: 'booth@example.test', backupAlertEmail: 'ops@example.test',
    rcloneUrl: `http://127.0.0.1:${rclone.address().port}`, rclonePass: 'rpw', rcloneRemote: 'jotta:Photobooth', rcloneSrc: '/data/backup',
  });
  global.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.brevo.com/')) { mails.push(JSON.parse(init.body)); return { ok: true, text: async () => '' }; }
    return realFetch(url, init);
  };
});
after(async () => { global.fetch = realFetch; await app.close(); rclone.close(); });

const ctx = () => ({ db: app.db, cfg: app.cfg });
function addEvent(id, name, over = {}) {
  app.db.prepare('INSERT INTO events (id, name, created_at, retention_days, lang, owner_email) VALUES (?,?,?,?,?,?)').run(id, name, Date.UTC(2026, 11, 12, 12), over.ret || 100, over.lang || 'da', over.owner ?? 'owner@example.dk');
}
function addPhoto(eventId, sess, idx, t) {
  if (!app.db.prepare('SELECT id FROM sessions WHERE id = ?').get(sess)) app.db.prepare('INSERT INTO sessions (id, event_id, created_at) VALUES (?,?,?)').run(sess, eventId, t);
  const rel = `photos/${eventId}/${sess}/orig-${idx}.jpg`;
  fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), `jpeg-${sess}-${idx}`);
  const id = `${sess}-${idx}`;
  app.db.prepare('INSERT INTO photos (id, session_id, event_id, idx, token, web_path, orig_path, created_at) VALUES (?,?,?,?,?,?,?,?)').run(id, sess, eventId, idx, `tok-${id}`, rel.replace('orig', 'web'), rel, t);
  return id;
}

test('mirror: originals only, one folder per event, readable names, then only new photos are announced', async () => {
  addEvent('ev-aaaa', 'Kobber/bryllup: Mikael & Samantha');
  const t = Date.UTC(2026, 11, 12, 18, 30);
  addPhoto('ev-aaaa', 'sess01aaaa', 1, t); addPhoto('ev-aaaa', 'sess01aaaa', 2, t + 1000); addPhoto('ev-aaaa', 'sess02bbbb', 1, t + 60000);
  const s = await backup.runBackup(ctx());
  assert.equal(s.ok, true);
  assert.equal(s.files, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/sync/sync');
  assert.equal(calls[0].auth, `Basic ${Buffer.from('photobooth:rpw').toString('base64')}`);
  assert.deepEqual([calls[0].body.srcFs, calls[0].body.dstFs, calls[0].body._async], ['/data/backup', 'jotta:Photobooth', false]);
  const folders = fs.readdirSync(path.join(dir, 'backup'));
  assert.equal(folders.length, 1);
  assert.match(folders[0], /^2026-12-12 Kobber bryllup Mikael & Samantha$/);
  const files = fs.readdirSync(path.join(dir, 'backup', folders[0]));
  assert.equal(files.length, 3);
  assert.ok(files.every((f) => /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_sess0[12]_\d\.jpg$/.test(f)));
  assert.equal(fs.statSync(path.join(dir, 'backup', folders[0], files[0])).nlink, 2); // hard link, no extra disk use
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to[0].email, 'owner@example.dk');
  assert.match(mails[0].subject, /3 nye billeder/);
  assert.match(mails[0].textContent, /Billeder i alt i backup: 3/);

  const again = await backup.runBackup(ctx()); // nothing new: no mail
  assert.equal(again.ok, true);
  assert.equal(mails.length, 1);

  addPhoto('ev-aaaa', 'sess03cccc', 1, t + 120000);
  await backup.runBackup(ctx());
  assert.equal(mails.length, 2);
  assert.match(mails[1].subject, /1 nye billeder/);
  assert.match(mails[1].textContent, /i alt i backup: 4/);
});

test('mirror follows deletions, failures are reported and nothing is marked as backed up', async () => {
  const folder = path.join(dir, 'backup', fs.readdirSync(path.join(dir, 'backup'))[0]);
  deleteSession(app.db, dir, 'sess02bbbb');
  await backup.runBackup(ctx());
  assert.equal(fs.readdirSync(folder).length, 3);

  const before = mails.length;
  addPhoto('ev-aaaa', 'sess04dddd', 1, Date.now());
  rcloneStatus = 500;
  const bad = await backup.runBackup(ctx());
  rcloneStatus = 200;
  assert.equal(bad.ok, false);
  assert.match(bad.error, /rclone 500/);
  assert.equal(app.db.prepare("SELECT backed_up_at FROM photos WHERE id = 'sess04dddd-1'").get().backed_up_at, null);
  assert.equal(mails.length, before + 1);
  assert.equal(mails[mails.length - 1].to[0].email, 'ops@example.test');
  const ok = await backup.runBackup(ctx());
  assert.equal(ok.ok, true);
  assert.match(mails[mails.length - 1].subject, /Backup gennemført/);
});

test('mirror refuses to sync "nothing" when the database says there are originals', async () => {
  for (const f of fs.readdirSync(path.join(dir, 'photos', 'ev-aaaa'))) fs.rmSync(path.join(dir, 'photos', 'ev-aaaa', f), { recursive: true });
  const n = calls.length;
  const s = await backup.runBackup(ctx());
  assert.equal(s.ok, false);
  assert.equal(s.error, 'mirror_empty');
  assert.equal(calls.length, n);
});

test('owner gets a warning 10 days and 1 day before deletion, once each, and new photos re-arm it', async () => {
  addEvent('ev-bbbb', 'Fødselsdag', { owner: 'host@example.dk' });
  addEvent('ev-cccc', 'Uden ejer', { owner: '' });
  const t = Date.now() - 95 * DAY; // newest photo 95 days ago: 5 days left
  addPhoto('ev-bbbb', 'sessB1', 1, t); addPhoto('ev-cccc', 'sessC1', 1, t);
  const base = mails.length;
  let sent = await backup.expiryNotices({ ...ctx(), now: Date.now() });
  assert.deepEqual(sent.map((x) => [x.event, x.days]), [['Fødselsdag', 10]]);
  assert.equal(mails.length, base + 1);
  assert.match(mails[base].subject, /slettes om 10 dage/);
  assert.equal(mails[base].to[0].email, 'host@example.dk');
  sent = await backup.expiryNotices({ ...ctx(), now: Date.now() });
  assert.equal(sent.length, 0); // not twice
  sent = await backup.expiryNotices({ ...ctx(), now: Date.now() + 4.5 * DAY });
  assert.deepEqual(sent.map((x) => x.days), [1]);
  assert.match(mails[mails.length - 1].subject, /slettes i morgen/);
  assert.equal((await backup.expiryNotices({ ...ctx(), now: Date.now() + 4.6 * DAY })).length, 0);
  // a new photo moves the date: no warning now, but a new one later
  addPhoto('ev-bbbb', 'sessB2', 1, Date.now());
  assert.equal((await backup.expiryNotices({ ...ctx(), now: Date.now() + 5 * DAY })).length, 0);
  // (the mirror test's event uses fixed dates, so only look at this test's own event)
  assert.deepEqual((await backup.expiryNotices({ ...ctx(), now: Date.now() + 91 * DAY })).filter((x) => x.event === 'Fødselsdag').map((x) => x.days), [10]);
});

test('event owner email and backup flag are validated and saved', async () => {
  const login = await realFetch(`http://127.0.0.1:${await app.listen(0)}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const send = (body) => realFetch(`${base}/api/events`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) });
  assert.equal((await send({ name: 'X', ownerEmail: 'not-an-email' })).status, 400);
  const ok = await (await send({ name: 'X', ownerEmail: 'a@b.dk', backup: false })).json();
  assert.equal(ok.ownerEmail, 'a@b.dk');
  assert.equal(ok.backup, false);
  assert.equal(ok.retentionDays, 100);
});
