'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const totp = require('../src/totp');
const { createApp } = require('../src/server');

let app; let base; let dir;
const realFetch = global.fetch;
const post = async (url, body, cookie) => {
  const res = await realFetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body ?? {}) });
  return { status: res.status, json: await res.json().catch(() => null), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
};
const get = async (url, cookie) => { const r = await realFetch(base + url, { headers: cookie ? { cookie } : {} }); return { status: r.status, json: await r.json().catch(() => null) }; };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-2fa-'));
  app = createApp({ dataDir: dir, adminPassword: 'pw', sessionSecret: 's' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => { app.server.close(); app.close?.(); });

test('totp matches the RFC 6238 test vector and refuses replays', () => {
  const secret = totp.base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totp.code(secret, Math.floor(59000 / 30000)), '287082');
  assert.equal(totp.verify(secret, '287082', { now: 59000 }), 1);
  assert.equal(totp.verify(secret, '287082', { now: 59000, lastStep: 1 }), null); // same step twice
  assert.equal(totp.verify(secret, '000000', { now: 59000 }), null);
  assert.deepEqual([...totp.base32Decode(totp.base32Encode(Buffer.from('hello')))], [...Buffer.from('hello')]);
});

test('two-factor: setup, login needs the code, recovery code works once, disable', async () => {
  const l1 = await post('/api/login', { password: 'pw' });
  assert.ok(l1.json.ok && l1.cookie.startsWith('pb_admin='));
  const admin = l1.cookie;
  assert.equal((await get('/api/2fa', admin)).json.enabled, false);
  const setup = await post('/api/2fa/setup', {}, admin);
  assert.match(setup.json.otpauth, /^otpauth:\/\/totp\//);
  assert.equal((await post('/api/2fa/enable', { code: '000000' }, admin)).status, 401);
  // use the NEXT step for enabling so the login below can use a later one
  const t0 = Date.now();
  const enable = await post('/api/2fa/enable', { code: totp.code(setup.json.secret, Math.floor(t0 / 30000)) }, admin);
  assert.equal(enable.status, 200);
  assert.equal(enable.json.recoveryCodes.length, 8);

  const l2 = await post('/api/login', { password: 'pw' });
  assert.equal(l2.json.twofa, true);
  assert.ok(!l2.cookie.startsWith('pb_admin=') || l2.cookie === 'pb_admin=');
  // the code of the step just used for enabling is refused (replay), the next step's is accepted
  const used = totp.code(setup.json.secret, Math.floor(t0 / 30000));
  assert.equal((await post('/api/login/2fa', { ticket: l2.json.ticket, code: used })).status, 401);
  const next = totp.code(setup.json.secret, Math.floor(t0 / 30000) + 1);
  const ok = await post('/api/login/2fa', { ticket: l2.json.ticket, code: next });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie.startsWith('pb_admin=') && ok.cookie.length > 12);

  assert.equal((await post('/api/login/2fa', { ticket: 'garbage', code: next })).status, 401);

  const rec = enable.json.recoveryCodes[0];
  const l3 = await post('/api/login', { password: 'pw' });
  assert.equal((await post('/api/login/2fa', { ticket: l3.json.ticket, code: rec })).status, 200);
  const l4 = await post('/api/login', { password: 'pw' });
  assert.equal((await post('/api/login/2fa', { ticket: l4.json.ticket, code: rec })).status, 401); // used up

  const st = await get('/api/2fa', admin);
  assert.equal(st.json.recoveryLeft, 7);
  const dis = await post('/api/2fa/disable', { password: 'pw', code: enable.json.recoveryCodes[1] }, admin);
  assert.equal(dis.status, 200);
  assert.equal((await post('/api/login', { password: 'pw' })).json.ok, true);
});
