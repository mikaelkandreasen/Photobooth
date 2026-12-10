'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');

let app; let base; let dataDir; let admin; let eventId;
async function get(url, cookie = admin) {
  const res = await fetch(base + url, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, text, json, headers: res.headers };
}

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-report-'));
  app = createApp({ dataDir, adminPassword: 'pw', sessionSecret: 's' });
  base = `http://127.0.0.1:${await app.listen(0)}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
  admin = login.headers.getSetCookie()[0].split(';')[0];
  const ev = await fetch(`${base}/api/events`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: admin }, body: JSON.stringify({ name: 'Party' }) });
  eventId = (await ev.json()).id;

  // s1: 2 photos, mailed to Anna twice; s2: 1 photo, Anna again; s3: 2 photos, no email;
  // s4: 1 photo, failed mail; s5: 1 photo, mail not configured; s6: 1 photo mailed to a formula-like address
  const T = Date.now() - 3600 * 1000;
  const db = app.db;
  const ses = db.prepare('INSERT INTO sessions (id, event_id, created_at) VALUES (?,?,?)');
  const pho = db.prepare('INSERT INTO photos (id, session_id, event_id, idx, token, web_path, created_at) VALUES (?,?,?,?,?,?,?)');
  const mail = db.prepare('INSERT INTO email_log (session_id, event_id, to_email, status, error, created_at) VALUES (?,?,?,?,?,?)');
  const mk = (id, n, at) => { ses.run(id, eventId, at); for (let i = 1; i <= n; i++) pho.run(`${id}-p${i}`, id, eventId, i, `${id}-t${i}`, `photos/x/${id}-${i}.jpg`, at + i * 1000); };
  mk('s1aaaaaa', 2, T); mail.run('s1aaaaaa', eventId, 'Anna@Example.dk', 'sent', null, T + 20000); mail.run('s1aaaaaa', eventId, 'anna@example.dk', 'sent', null, T + 30000);
  mk('s2bbbbbb', 1, T + 60000); mail.run('s2bbbbbb', eventId, 'anna@example.dk', 'sent', null, T + 70000);
  mk('s3cccccc', 2, T + 120000);
  mk('s4dddddd', 1, T + 180000); mail.run('s4dddddd', eventId, 'bad@example.dk', 'failed', 'Brevo 400', T + 190000);
  mk('s5eeeeee', 1, T + 240000); mail.run('s5eeeeee', eventId, 'skip@example.dk', 'skipped', null, T + 250000);
  mk('s6ffffff', 1, T + 300000); mail.run('s6ffffff', eventId, '=cmd@example.dk', 'sent', null, T + 310000);
  ses.run('s7gggggg', eventId, T + 360000); // abandoned session without photos: ignored
});
after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('report counts sessions, photos, emails and sessions without email', async () => {
  const r = (await get(`/api/events/${eventId}/report`)).json;
  assert.deepEqual(
    [r.summary.sessions, r.summary.photos, r.summary.sessionsEmailed, r.summary.photosEmailed, r.summary.sessionsNoEmail, r.summary.photosNoEmail, r.summary.sessionsFailed, r.summary.sessionsSkipped],
    [6, 8, 3, 4, 1, 2, 1, 1],
  );
  assert.equal(r.summary.uniqueEmails, 2);
  assert.equal(r.summary.repeatEmails, 1);
  const anna = r.emails.find((e) => e.email.toLowerCase() === 'anna@example.dk');
  assert.deepEqual([anna.mailsSent, anna.sessions, anna.photos], [3, 2, 3]); // two sessions, 3 photos, 3 mails
  assert.equal(r.photos.length, 8);
  assert.ok(r.photos.every((p) => p.at > 0));
  assert.equal(r.window.firstExpiry, r.window.from + 100 * 86400000);
});

test('report is admin only and exports csv without formula injection', async () => {
  assert.equal((await get(`/api/events/${eventId}/report`, '')).status, 401);
  assert.equal((await get(`/api/events/${eventId}/report.csv?type=emails`, '')).status, 401);
  const booth = (await get(`/booth/${eventId}`)).headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('pb_booth=') && c.length > 12);
  assert.equal((await get(`/api/events/${eventId}/report`, booth)).status, 401); // a booth token cannot read emails

  const csv = await get(`/api/events/${eventId}/report.csv?type=emails`);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /attachment; filename="report-emails-Party-/);
  const raw = Buffer.from(await (await fetch(`${base}/api/events/${eventId}/report.csv?type=emails`, { headers: { cookie: admin } })).arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel reads æøå
  assert.ok(csv.text.startsWith('email;mails_sent;'));
  assert.ok(csv.text.includes("'=cmd@example.dk"));
  const photos = await get(`/api/events/${eventId}/report.csv?type=photos`);
  assert.equal(photos.text.trim().split('\r\n').length, 9); // header + 8 photos
  assert.ok(photos.text.includes(';none;'));
  const audit = (await get('/api/audit')).json.entries.map((e) => e.action);
  assert.ok(audit.includes('report_viewed') && audit.includes('report_exported'));
});

test('after the retention period the report no longer contains emails or photos', async () => {
  app.db.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 101 * 86400000);
  app.purge();
  const r = (await get(`/api/events/${eventId}/report`)).json;
  assert.equal(r.summary.sessions, 0);
  assert.equal(r.emails.length, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM email_log').get().n, 0);
});
