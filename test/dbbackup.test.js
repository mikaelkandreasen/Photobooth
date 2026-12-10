'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createApp } = require('../src/server');
const backup = require('../src/backup');

const DAY = 86400000;
let app; let dir; let rclone; let remote; let fail = false; let mails;
const realFetch = global.fetch;
const day = (n) => new Date(Date.UTC(2026, 0, 4) + n * 7 * DAY + 8 * 3600000);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-dbbk-'));
  remote = new Set(['notes.txt']); mails = [];
  rclone = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const b = JSON.parse(body || '{}');
      if (fail) { res.writeHead(500); return res.end('boom'); }
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.url === '/sync/copy') { for (const n of fs.readdirSync(b.srcFs)) remote.add(n); return res.end('{}'); }
      if (req.url === '/operations/list') return res.end(JSON.stringify({ list: [...remote].map((Name) => ({ Name })) }));
      if (req.url === '/operations/deletefile') { remote.delete(b.remote); return res.end('{}'); }
      return res.end('{}');
    });
  });
  await new Promise((r) => rclone.listen(0, '127.0.0.1', r));
  app = createApp({ dataDir: dir, adminPassword: 'pw', sessionSecret: 's', backupTime: '', brevoApiKey: 'k', mailFromEmail: 'booth@example.test', backupAlertEmail: 'ops@example.test',
    rcloneUrl: `http://127.0.0.1:${rclone.address().port}`, rclonePass: 'x', rcloneDbRemote: 'jotta:Photobooth-db', rcloneDbSrc: path.join(dir, 'backup-db'), dbBackupKeep: 15 });
  global.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.brevo.com/')) { mails.push(JSON.parse(init.body)); return { ok: true, text: async () => '' }; }
    return realFetch(url, init);
  };
});
after(async () => { global.fetch = realFetch; await app.close(); rclone.close(); });
const ctx = () => ({ db: app.db, cfg: app.cfg });

test('weekly database copy: a valid gzipped SQLite file, only the newest 15 kept, other files untouched', async () => {
  for (let i = 0; i < 18; i++) assert.equal((await backup.runDbBackup({ ...ctx(), now: day(i).getTime() })).ok, true);
  const names = [...remote].filter((n) => n.startsWith('photobooth-')).sort();
  assert.equal(names.length, 15);
  assert.equal(names[0], 'photobooth-2026-01-25.sqlite.gz'); // copies 1-3 were deleted
  assert.ok(remote.has('notes.txt'));
  const raw = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'backup-db', names[14])));
  assert.equal(raw.subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal(fs.readdirSync(path.join(dir, 'backup-db')).length, 2); // local staging keeps two
});

test('weekly schedule: due after 7 days, and a failed upload deletes nothing and mails the admin', async () => {
  const last = Number(backup.getSetting(app.db, 'dbbackup_last_ok'));
  assert.equal(backup.dbBackupDue(app.db, last + 6 * DAY), false);
  assert.equal(backup.dbBackupDue(app.db, last + 7 * DAY), true);
  const before = [...remote].length; fail = true;
  const r = await backup.runDbBackup({ ...ctx(), now: last + 8 * DAY });
  fail = false;
  assert.equal(r.ok, false);
  assert.equal([...remote].length, before);
  assert.ok(mails.some((m) => /database backup failed/.test(m.subject)));
  assert.equal(backup.dbBackupDue(app.db, last + 8 * DAY), true); // retried
});
