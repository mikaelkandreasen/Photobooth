'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');
const backup = require('../src/backup');

const DAY = 86400000;
let app; let mails; let fail = false;
const realFetch = global.fetch;
before(() => {
  mails = [];
  app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pb-hb-')), adminPassword: 'pw', sessionSecret: 's', backupTime: '', brevoApiKey: 'k', mailFromEmail: 'booth@example.test', adminEmail: 'admin@example.test', heartbeatDays: 85 });
  global.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.brevo.com/')) { if (fail) return { ok: false, status: 401, text: async () => 'nope' }; mails.push(JSON.parse(init.body)); return { ok: true, text: async () => '' }; }
    return realFetch(url, init);
  };
});
after(async () => { global.fetch = realFetch; await app.close(); });
const ctx = () => ({ db: app.db, cfg: app.cfg });

test('heartbeat: first mail at once, then only after 85 days, retried the next day when sending fails', async () => {
  const t0 = Date.UTC(2026, 11, 10, 8);
  assert.equal(await backup.heartbeat(ctx(), t0), 'sent');
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to[0].email, 'admin@example.test');
  assert.match(mails[0].subject, /still here/);
  assert.equal(await backup.heartbeat(ctx(), t0 + 84 * DAY), null);
  fail = true;
  assert.equal(await backup.heartbeat(ctx(), t0 + 85 * DAY), 'failed');
  fail = false;
  assert.equal(await backup.heartbeat(ctx(), t0 + 86 * DAY), 'sent');
  assert.equal(mails.length, 2);
  assert.equal(await backup.heartbeat(ctx(), t0 + 87 * DAY), null);
});

test('heartbeat: off when HEARTBEAT_DAYS is 0 or no admin address is set', async () => {
  const c = ctx();
  assert.equal(await backup.heartbeat({ db: c.db, cfg: { ...c.cfg, heartbeatDays: 0 } }, 1e15), null);
  assert.equal(await backup.heartbeat({ db: c.db, cfg: { ...c.cfg, adminEmail: '' } }, 1e15), null);
});
