'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let dataDir; let cookie;
const realFetch = global.fetch;

async function call(method, url, body) {
  const res = await realFetch(base + url, {
    method, headers: { 'Content-Type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, headers: res.headers };
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-mail-'));
  app = createApp({ dataDir, adminPassword: 'pw', sessionSecret: 's', brevoApiKey: 'xkeysib-SECRET', mailFromEmail: 'booth@example.test' });
  base = `http://127.0.0.1:${await app.listen(0)}`;
  cookie = (await call('POST', '/api/login', { password: 'pw' })).headers.get('set-cookie').split(';')[0];
});
after(async () => { global.fetch = realFetch; await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('mail status reports configuration without leaking the key', async () => {
  const r = await call('GET', '/api/mail/status');
  assert.equal(r.json.configured, true);
  assert.equal(r.json.from, 'booth@example.test');
  assert.ok(!r.text.includes('SECRET'));
});

test('test mail: Brevo errors are shown to the admin, scrubbed, and audited', async () => {
  global.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.brevo.com')) {
      return { ok: false, status: 401, text: async () => 'unrecognised IP, key xkeysib-SECRET, to guest@example.test' };
    }
    return realFetch(url, init);
  };
  const r = await call('POST', '/api/mail/test', { to: 'guest@example.test' });
  assert.equal(r.status, 502);
  assert.equal(r.json.error, 'mail_failed');
  assert.match(r.json.detail, /Brevo 401/);
  assert.ok(!r.text.includes('SECRET') && !r.text.includes('guest@example.test'));
  const audit = await call('GET', '/api/audit');
  assert.ok(audit.json.entries.some((e) => e.action === 'mail_test' && e.detail.status === 'failed'));
  assert.ok(!audit.text.includes('SECRET') && !audit.text.includes('guest@example.test'));
});

test('test mail succeeds when Brevo accepts it', async () => {
  global.fetch = async (url, init) => (String(url).startsWith('https://api.brevo.com') ? { ok: true, text: async () => '' } : realFetch(url, init));
  const r = await call('POST', '/api/mail/test', { to: 'guest@example.test' });
  assert.equal(r.json.status, 'sent');
});
