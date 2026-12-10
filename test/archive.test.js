'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let dir; let cookie;
const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-arch-'));
  app = createApp({ dataDir: dir, adminPassword: 'pw', sessionSecret: 's', backupTime: '' });
  await app.listen(0);
  base = `http://127.0.0.1:${app.server.address().port}`;
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => app.close());

test('archiving keeps only the summary and deletes photos, sessions and the mail log', async () => {
  const ev = (await call('POST', '/api/events', { name: 'Kobberbryllup', ownerEmail: 'ejer@example.dk', endsAt: Date.UTC(2026, 11, 13) })).json;
  fs.mkdirSync(path.join(dir, 'logos'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'logos', 'logo-test.png'), 'png');
  app.db.prepare('UPDATE events SET logo_file = ? WHERE id = ?').run('logo-test.png', ev.id);
  const t = Date.UTC(2026, 11, 12, 20);
  for (const [s, idx] of [['s1', 1], ['s1', 2], ['s2', 1]]) {
    if (!app.db.prepare('SELECT id FROM sessions WHERE id = ?').get(s)) app.db.prepare('INSERT INTO sessions (id, event_id, created_at) VALUES (?,?,?)').run(s, ev.id, t);
    const rel = `photos/${ev.id}/${s}/web-${idx}.jpg`;
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), 'x');
    app.db.prepare('INSERT INTO photos (id, session_id, event_id, idx, token, web_path, created_at) VALUES (?,?,?,?,?,?,?)').run(`${s}-${idx}`, s, ev.id, idx, `tok${s}${idx}`, rel, t);
  }
  const log = app.db.prepare('INSERT INTO email_log (session_id, event_id, to_email, status, created_at) VALUES (?,?,?,?,?)');
  log.run('s1', ev.id, 'Anna@Example.dk', 'sent', t); log.run('s1', ev.id, 'anna@example.dk', 'sent', t); log.run('s2', ev.id, 'bo@example.dk', 'sent', t); log.run('s2', ev.id, 'fail@example.dk', 'failed', t);

  const r = await call('POST', `/api/events/${ev.id}/archive`);
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.name, r.json.photoCount, r.json.emailCount, r.json.ownerEmail, r.json.closedAt], ['Kobberbryllup', 3, 2, 'ejer@example.dk', Date.UTC(2026, 11, 13)]);
  assert.ok(r.json.archivedAt > 0);
  assert.equal(r.json.logoUrl, '/event-logo/logo-test.png');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM photos').get().n, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM email_log').get().n, 0);
  assert.ok(!fs.existsSync(path.join(dir, 'photos', ev.id)));
  assert.ok(fs.existsSync(path.join(dir, 'logos', 'logo-test.png'))); // the logo stays for the archive list

  const list = (await call('GET', '/api/archive')).json.events;
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ['archivedAt', 'closedAt', 'emailCount', 'id', 'logoUrl', 'name', 'ownerEmail', 'photoCount']);
  assert.equal((await call('POST', `/api/events/${ev.id}/archive`)).status, 404);

  assert.equal((await call('DELETE', `/api/archive/${ev.id}`)).status, 200);
  assert.equal((await call('GET', '/api/archive')).json.events.length, 0);
  assert.ok(!fs.existsSync(path.join(dir, 'logos', 'logo-test.png')));
});

test('archive needs the admin login', async () => {
  assert.equal((await fetch(`${base}/api/archive`)).status, 401);
});
