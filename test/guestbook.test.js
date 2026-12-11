'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');
const backup = require('../src/backup');

let app; let base; let cookie; let dir;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-gb-'));
  app = createApp({ dataDir: dir, adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => app.close());
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]);

test('guestbook: greeting stored per session, needs the setting, album escapes everything', async () => {
  const off = (await call('POST', '/api/events', { name: 'Off' })).json;
  const codeOff = (await call('POST', `/api/events/${off.id}/booth`, {})).json.code;
  const sOff = (await call('POST', `/api/booth/${codeOff}/sessions`, {})).json;
  assert.equal((await call('POST', `/api/booth/${codeOff}/sessions/${sOff.sessionId}/message`, { message: 'x' })).status, 403);

  const ev = (await call('POST', '/api/events', { name: 'Fest <b>1</b>', guestbook: true, askName: true })).json;
  assert.equal(ev.guestbook, true);
  const code = (await call('POST', `/api/events/${ev.id}/booth`, {})).json.code;
  const s = (await call('POST', `/api/booth/${code}/sessions`, { guestName: 'Mette <script>x</script>' })).json;
  const ctrl = new AbortController();
  await fetch(`${base}/api/camera/${code}/stream?cid=phone-dddd-4444`, { signal: ctrl.signal });
  const t = (await call('POST', `/api/booth/${code}/trigger`, { sessionId: s.sessionId, idx: 1 })).json;
  await fetch(`${base}/api/camera/${code}/photo?photo=${t.photoId}&variant=web`, { method: 'POST', body: JPG });
  const long = 'Tillykke! '.repeat(60);
  assert.equal((await call('POST', `/api/booth/${code}/sessions/${s.sessionId}/message`, { message: long + '<img src=x onerror=1>' })).status, 200);
  const gal = (await call('GET', `/api/events/${ev.id}/gallery`)).json;
  assert.ok(gal.sessions[0].message.length <= 300);
  const album = await call('GET', `/api/events/${ev.id}/album`);
  assert.equal(album.status, 200);
  assert.ok(!album.text.includes('<script>x'), 'guest name is escaped');
  assert.ok(!album.text.includes('<img src=x'), 'greeting is escaped');
  assert.ok(album.text.includes(`/api/photos/${t.photoId}/web`));
  ctrl.abort();
});

test('restore test: not configured -> error and no crash; with a fake rclone it opens a real copy', async () => {
  assert.equal((await call('POST', '/api/backup/restore-test', {})).status, 400);
  // a real copy in the folder the fake "rclone" fills
  const src = new DatabaseSync(path.join(dir, 'src.sqlite')); src.exec('CREATE TABLE events (id TEXT); CREATE TABLE sessions (id TEXT); CREATE TABLE photos (id TEXT); INSERT INTO events VALUES (\'a\')'); src.close();
  const gz = zlib.gzipSync(fs.readFileSync(path.join(dir, 'src.sqlite')));
  const http = require('node:http');
  const fake = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url.endsWith('sync/copy')) { const d = path.join(dir, 'backup-db-restore'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'photobooth-2026-12-01.sqlite.gz'), gz); }
      res.setHeader('Content-Type', 'application/json'); res.end('{}');
    });
  });
  await new Promise((r) => fake.listen(0, r));
  const db = new DatabaseSync(path.join(dir, 'live.sqlite'));
  db.exec('CREATE TABLE events (id TEXT); CREATE TABLE photos (id TEXT); CREATE TABLE audit_log (id INTEGER PRIMARY KEY, ts INTEGER, actor TEXT, ip TEXT, action TEXT, detail TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const cfg = { dataDir: dir, rcloneUrl: `http://127.0.0.1:${fake.address().port}`, rclonePass: 'x', rcloneDbRemote: 'jotta:db', rcloneDbSrc: '/data/backup-db' };
  const r = await backup.restoreTest({ db, cfg });
  fake.close();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.events, 1); assert.equal(r.integrity, 'ok');
  assert.ok(!fs.existsSync(path.join(dir, 'backup-db-restore')), 'temporary folder is removed');
});
