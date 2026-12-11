'use strict';

// Nightly mirror of the ORIGINAL photos to Jottacloud, one folder per event, via an rclone sidecar
// (rclone's remote-control API). Also sends the owner mails: backup done (with counts) and
// "your photos will be deleted" 10 days and 1 day before the retention period ends.
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const { DAY } = require('./util');
const { audit } = require('./db');
const mail = require('./mail');

const pad = (n) => String(n).padStart(2, '0');
const stamp = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const getSetting = (db, k) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value;
const setSetting = (db, k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

function folderName(ev, used) {
  const clean = String(ev.name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/^\.+/, '').trim().slice(0, 60).replace(/[. ]+$/, '') || 'Event';
  let name = `${dayKey(ev.created_at)} ${clean}`;
  if (used.has(name)) name = `${name} (${ev.id.slice(0, 4)})`;
  return name;
}

// Hard-links (or copies) the originals into <data>/backup/<event folder>/ with readable names and
// removes everything that is no longer supposed to be there, so the mirror always equals "what exists now".
function buildMirror({ db, dataDir }) {
  const root = path.join(dataDir, 'backup');
  fs.mkdirSync(root, { recursive: true });
  const used = new Set(db.prepare('SELECT backup_dir FROM events WHERE backup_dir IS NOT NULL').all().map((r) => r.backup_dir));
  const keepDirs = new Set();
  const perEvent = [];
  let total = 0;
  for (const ev of db.prepare('SELECT id, name, created_at, backup_dir, owner_email, lang, retention_days FROM events WHERE backup = 1').all()) {
    const photos = db.prepare('SELECT id, session_id, idx, created_at, orig_path FROM photos WHERE event_id = ? AND orig_path IS NOT NULL ORDER BY created_at, idx').all(ev.id);
    if (!photos.length) continue;
    if (!ev.backup_dir) {
      ev.backup_dir = folderName(ev, used); used.add(ev.backup_dir);
      db.prepare('UPDATE events SET backup_dir = ? WHERE id = ?').run(ev.backup_dir, ev.id);
    }
    const dir = path.join(root, ev.backup_dir);
    fs.mkdirSync(dir, { recursive: true });
    keepDirs.add(ev.backup_dir);
    const want = new Set(); const ids = [];
    for (const p of photos) {
      const src = path.resolve(dataDir, p.orig_path);
      if (!src.startsWith(path.resolve(dataDir, 'photos') + path.sep) || !fs.existsSync(src)) continue;
      const name = `${stamp(p.created_at)}_${p.session_id.slice(0, 6)}_${p.idx}.jpg`;
      const dst = path.join(dir, name);
      if (!fs.existsSync(dst)) { try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); } }
      want.add(name); ids.push(p.id);
    }
    for (const f of fs.readdirSync(dir)) if (!want.has(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
    total += want.size;
    perEvent.push({ ev, ids, files: want.size });
  }
  for (const d of fs.readdirSync(root)) if (!keepDirs.has(d)) fs.rmSync(path.join(root, d), { recursive: true, force: true });
  return { root, perEvent, total };
}

async function rcloneSync(cfg) {
  const res = await fetch(`${cfg.rcloneUrl.replace(/\/+$/, '')}/sync/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`photobooth:${cfg.rclonePass}`).toString('base64')}` },
    body: JSON.stringify({ srcFs: cfg.rcloneSrc, dstFs: cfg.rcloneRemote, _async: false }),
    signal: AbortSignal.timeout(45 * 60 * 1000),
  });
  if (!res.ok) throw new Error(`rclone ${res.status}: ${(await res.text()).replace(/\s+/g, ' ').slice(0, 300)}`);
}

const fmtDate = (ms, lang) => new Date(ms).toLocaleDateString(lang === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const wrap = (lines) => ({ text: lines.join('\n'), html: lines.map((l) => (l ? `<p>${esc(l)}</p>` : '')).join('') });

const rc = async (cfg, cmd, body, timeoutMs = 10 * 60 * 1000) => {
  const res = await fetch(`${cfg.rcloneUrl.replace(/\/+$/, '')}/${cmd}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Basic ${Buffer.from(`photobooth:${cfg.rclonePass}`).toString('base64')}` },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`rclone ${res.status}: ${(await res.text()).replace(/\s+/g, ' ').slice(0, 300)}`);
  return res.json().catch(() => ({}));
};

// --- weekly database backup: a consistent copy (VACUUM INTO), gzipped, copied to its own Jottacloud folder.
// Only the newest DB_BACKUP_KEEP (15) copies are kept there; older ones are deleted after a successful upload.
const DB_FILE = /^photobooth-\d{4}-\d{2}-\d{2}\.sqlite\.gz$/;
let dbRunning = false;
const isDbRunning = () => dbRunning;

async function runDbBackup({ db, cfg, now = Date.now() }) {
  if (dbRunning) return { ok: false, error: 'already_running' };
  dbRunning = true;
  const summary = { at: now, ok: false, error: null, file: null, bytes: 0, remoteCount: 0, deleted: 0 };
  const dir = path.join(cfg.dataDir, 'backup-db');
  try {
    if (!cfg.rcloneUrl || !cfg.rcloneDbRemote) throw new Error('not_configured');
    fs.mkdirSync(dir, { recursive: true });
    const name = `photobooth-${dayKey(now)}.sqlite.gz`;
    const tmp = path.join(dir, `tmp-${process.pid}.sqlite`);
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    fs.writeFileSync(path.join(dir, name), zlib.gzipSync(fs.readFileSync(tmp), { level: 9 }));
    fs.rmSync(tmp, { force: true });
    summary.file = name; summary.bytes = fs.statSync(path.join(dir, name)).size;
    await rc(cfg, 'sync/copy', { srcFs: cfg.rcloneDbSrc, dstFs: cfg.rcloneDbRemote, _async: false });
    const list = async () => ((await rc(cfg, 'operations/list', { fs: cfg.rcloneDbRemote, remote: '' })).list || []).map((f) => f.Name).filter((n) => DB_FILE.test(n)).sort();
    let names = await list();
    if (!names.includes(name)) throw new Error('upload_not_found'); // never delete old copies unless the new one is really there
    const old = names.slice(0, Math.max(0, names.length - cfg.dbBackupKeep));
    for (const n of old) await rc(cfg, 'operations/deletefile', { fs: cfg.rcloneDbRemote, remote: n });
    summary.deleted = old.length; summary.remoteCount = names.length - old.length;
    // the local staging folder only keeps the two newest copies
    const local = fs.readdirSync(dir).filter((n) => DB_FILE.test(n)).sort();
    for (const n of local.slice(0, Math.max(0, local.length - 2))) fs.rmSync(path.join(dir, n), { force: true });
    summary.ok = true;
    audit(db, 'system', null, 'db_backup_ok', { file: name, bytes: summary.bytes, kept: summary.remoteCount, deleted: summary.deleted });
  } catch (err) {
    summary.error = err.message;
    audit(db, 'system', null, 'db_backup_failed', { error: String(err.message).slice(0, 300) });
    const to = cfg.backupAlertEmail || cfg.adminEmail;
    if (err.message !== 'not_configured' && to) {
      await send(db, cfg, to, { subject: 'Photobooth database backup failed', text: `The weekly database backup failed: ${err.message}`, html: `<p>The weekly database backup failed: ${esc(err.message)}</p>` }, 'db_backup_failed');
    }
  } finally {
    dbRunning = false;
    setSetting(db, 'dbbackup_last', JSON.stringify(summary));
    if (summary.ok) setSetting(db, 'dbbackup_last_ok', now);
  }
  return summary;
}

// Restore test: fetches the newest database copy back from the remote, unpacks it, opens it read-only and checks it.
// Proves that the backups on Jottacloud are really usable, not just present.
let restoreRunning = false;
async function restoreTest({ db, cfg, now = Date.now() }) {
  if (restoreRunning) return { ok: false, error: 'already_running' };
  restoreRunning = true;
  const res = { at: now, ok: false, error: null, file: null, integrity: null, events: 0, sessions: 0, photos: 0, liveEvents: 0, livePhotos: 0 };
  const dir = path.join(cfg.dataDir, 'backup-db-restore');
  try {
    if (!cfg.rcloneUrl || !cfg.rcloneDbRemote) throw new Error('not_configured');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    await rc(cfg, 'sync/copy', { srcFs: cfg.rcloneDbRemote, dstFs: `${cfg.rcloneDbSrc}-restore`, _async: false });
    const files = fs.readdirSync(dir).filter((n) => DB_FILE.test(n)).sort();
    if (!files.length) throw new Error('no_backup_found');
    res.file = files[files.length - 1];
    const sqlite = path.join(dir, 'restored.sqlite');
    fs.writeFileSync(sqlite, zlib.gunzipSync(fs.readFileSync(path.join(dir, res.file))));
    const { DatabaseSync } = require('node:sqlite');
    const copy = new DatabaseSync(sqlite, { readOnly: true });
    try {
      res.integrity = copy.prepare('PRAGMA integrity_check').get().integrity_check;
      res.events = copy.prepare('SELECT COUNT(*) AS n FROM events').get().n;
      res.sessions = copy.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
      res.photos = copy.prepare('SELECT COUNT(*) AS n FROM photos').get().n;
    } finally { copy.close(); }
    res.liveEvents = db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
    res.livePhotos = db.prepare('SELECT COUNT(*) AS n FROM photos').get().n;
    if (res.integrity !== 'ok') throw new Error(`integrity: ${res.integrity}`);
    res.ok = true;
    audit(db, 'system', null, 'restore_test_ok', { file: res.file, events: res.events, photos: res.photos });
  } catch (err) {
    res.error = err.message;
    audit(db, 'system', null, 'restore_test_failed', { error: String(err.message).slice(0, 300) });
    const to = cfg.backupAlertEmail || cfg.adminEmail;
    if (err.message !== 'not_configured' && to) {
      await send(db, cfg, to, { subject: 'Photobooth restore test failed', text: `The restore test of the database backup failed: ${err.message}`, html: `<p>The restore test of the database backup failed: ${esc(err.message)}</p>` }, 'restore_test_failed');
    }
  } finally {
    restoreRunning = false;
    fs.rmSync(dir, { recursive: true, force: true });
    setSetting(db, 'restore_test_last', JSON.stringify(res));
  }
  return res;
}

// due when no successful copy exists yet, or the last one is a week old (a failed attempt is retried the next day)
const dbBackupDue = (db, now = Date.now()) => { const last = Number(getSetting(db, 'dbbackup_last_ok') || 0); return !last || now - last >= 7 * DAY - 3600000; };

function backupMail(ev, newCount, total, expires) {
  const da = ev.lang === 'da';
  const lines = da
    ? [`Hej,`, ``, `Backuppen af originalbillederne fra «${ev.name}» til Jottacloud er gennemført.`, `Nye billeder i denne backup: ${newCount}`, `Billeder i alt i backup: ${total}`, ``, `Billederne og backuppen slettes automatisk ${fmtDate(expires, ev.lang)}.`]
    : [`Hello,`, ``, `The backup of the original photos from "${ev.name}" to Jottacloud has completed.`, `New photos in this backup: ${newCount}`, `Photos in the backup in total: ${total}`, ``, `The photos and the backup are deleted automatically on ${fmtDate(expires, ev.lang)}.`];
  return { subject: da ? `Backup gennemført: ${ev.name} (${newCount} nye billeder)` : `Backup completed: ${ev.name} (${newCount} new photos)`, ...wrap(lines) };
}

function expiryMail(ev, photos, expires, days, backedUp) {
  const da = ev.lang === 'da';
  const when = days === 1 ? (da ? 'i morgen' : 'tomorrow') : (da ? `om ${days} dage` : `in ${days} days`);
  const lines = da
    ? [`Hej,`, ``, `Billederne fra «${ev.name}» (${photos} billeder) slettes automatisk ${fmtDate(expires, ev.lang)}, altså ${when}.`, backedUp ? `Kopien i backup bliver fjernet samtidig.` : ``, `Hent dem inden da, eller kontakt SAEM, hvis de skal gemmes længere.`]
    : [`Hello,`, ``, `The photos from "${ev.name}" (${photos} photos) will be deleted automatically on ${fmtDate(expires, ev.lang)}, that is ${when}.`, backedUp ? `The backup copy is removed at the same time.` : ``, `Download them before then, or contact SAEM if they should be kept longer.`];
  return { subject: da ? `Billederne fra «${ev.name}» slettes ${when}` : `The photos from "${ev.name}" will be deleted ${when}`, ...wrap(lines.filter((l, i) => l !== '' || i === 1)) };
}

async function send(db, cfg, to, m, kind) {
  try {
    const r = await mail.sendMail(cfg, { to, subject: m.subject, text: m.text, html: m.html });
    audit(db, 'system', null, 'owner_mail', { kind, status: r.status });
    return r.status;
  } catch (err) {
    audit(db, 'system', null, 'owner_mail', { kind, status: 'failed', error: String(err.message).slice(0, 200) });
    return 'failed';
  }
}

const expiresAt = (db, ev) => {
  const last = db.prepare('SELECT MAX(created_at) AS t FROM photos WHERE event_id = ? AND web_path IS NOT NULL').get(ev.id).t;
  return last ? last + ev.retention_days * DAY : null;
};

let running = false;
const isRunning = () => running;

async function runBackup({ db, cfg, now = Date.now() }) {
  if (running) return { ok: false, error: 'already_running' };
  running = true;
  const summary = { at: now, ok: false, error: null, files: 0, events: [] };
  try {
    if (!cfg.rcloneUrl) throw new Error('not_configured');
    const m = buildMirror({ db, dataDir: cfg.dataDir });
    const inDb = db.prepare('SELECT COUNT(*) AS n FROM photos p JOIN events e ON e.id = p.event_id WHERE p.orig_path IS NOT NULL AND e.backup = 1').get().n;
    if (inDb > 0 && m.total === 0) throw new Error('mirror_empty'); // never mirror "nothing" over a real backup
    await rcloneSync(cfg);
    summary.files = m.total;
    for (const { ev, ids, files } of m.perEvent) {
      const have = new Set(ids);
      const fresh = db.prepare('SELECT id FROM photos WHERE event_id = ? AND orig_path IS NOT NULL AND backed_up_at IS NULL').all(ev.id).map((r) => r.id).filter((id) => have.has(id));
      const item = { name: ev.name, newPhotos: fresh.length, total: files, mail: null };
      for (const id of fresh) db.prepare('UPDATE photos SET backed_up_at = ? WHERE id = ?').run(now, id);
      if (fresh.length && ev.owner_email) item.mail = await send(db, cfg, ev.owner_email, backupMail(ev, fresh.length, files, expiresAt(db, ev) || now), 'backup_ok');
      summary.events.push(item);
    }
    summary.ok = true;
    audit(db, 'system', null, 'backup_ok', { files: m.total, events: summary.events.length, newPhotos: summary.events.reduce((a, e) => a + e.newPhotos, 0) });
  } catch (err) {
    summary.error = err.message;
    audit(db, 'system', null, 'backup_failed', { error: String(err.message).slice(0, 300) });
    if (err.message !== 'not_configured' && cfg.backupAlertEmail) {
      await send(db, cfg, cfg.backupAlertEmail, { subject: 'Photobooth backup failed', text: `The nightly backup failed: ${err.message}`, html: `<p>The nightly backup failed: ${esc(err.message)}</p>` }, 'backup_failed');
    }
  } finally {
    running = false;
    setSetting(db, 'backup_last', JSON.stringify(summary));
  }
  return summary;
}

// 10 days and 1 day before an event's photos are deleted (counted from its newest photo, so new photos push it back).
async function expiryNotices({ db, cfg, now = Date.now() }) {
  const sent = [];
  for (const ev of db.prepare("SELECT * FROM events WHERE owner_email <> ''").all()) {
    const exp = expiresAt(db, ev);
    if (!exp || now >= exp) continue;
    let days = null;
    if (now >= exp - DAY && ev.warn1_for !== exp) days = 1;
    else if (now >= exp - 10 * DAY && now < exp - DAY && ev.warn10_for !== exp) days = 10;
    if (days === null) continue;
    const photos = db.prepare('SELECT COUNT(*) AS n FROM photos WHERE event_id = ? AND web_path IS NOT NULL').get(ev.id).n;
    const status = await send(db, cfg, ev.owner_email, expiryMail(ev, photos, exp, days, !!(ev.backup && cfg.rcloneUrl)), `expiry_${days}`);
    if (status === 'failed') continue; // try again tomorrow
    if (days === 1) db.prepare('UPDATE events SET warn1_for = ?, warn10_for = ? WHERE id = ?').run(exp, exp, ev.id);
    else db.prepare('UPDATE events SET warn10_for = ? WHERE id = ?').run(exp, ev.id);
    sent.push({ event: ev.name, days });
  }
  return sent;
}

// "I'm still here" mail to the admin every HEARTBEAT_DAYS days. A successful send also counts as Brevo API activity,
// so the key is not deactivated after 90 days without use. A failed attempt is retried the next day.
async function heartbeat({ db, cfg }, now = Date.now()) {
  if (!cfg.heartbeatDays || !cfg.adminEmail || !cfg.brevoApiKey) return null;
  const last = Number(getSetting(db, 'heartbeat_last') || 0);
  if (last && now - last < cfg.heartbeatDays * DAY) return null;
  const events = db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
  const photos = db.prepare('SELECT COUNT(*) AS n FROM photos WHERE web_path IS NOT NULL').get().n;
  let bk = ''; try { const l = JSON.parse(getSetting(db, 'backup_last') || 'null'); if (l) bk = `Last backup: ${l.ok === false ? 'failed' : 'ok'}${l.at ? ' (' + new Date(l.at).toISOString().slice(0, 10) + ')' : ''}.`; } catch { /* ignore */ }
  const lines = [`Photobooth v${cfg.version} is running.`, `Events: ${events}. Photos stored: ${photos}.`, bk, `Next check-in in ${cfg.heartbeatDays} days.`].filter(Boolean);
  const status = await send(db, cfg, cfg.adminEmail, { subject: "Photobooth: I'm still here", text: lines.join('\n'), html: `<p>${lines.map(esc).join('<br>')}</p>` }, 'heartbeat');
  if (status === 'sent') setSetting(db, 'heartbeat_last', now);
  return status;
}

async function dailyJob(ctx) {
  const out = { backup: null, dbBackup: null, notices: [], heartbeat: null };
  out.heartbeat = await heartbeat(ctx);
  ctx.db.prepare('DELETE FROM admin_logins WHERE started_at < ?').run(Date.now() - 365 * DAY); // login history is kept for a year
  if (ctx.cfg.rcloneUrl) out.backup = await runBackup(ctx);
  if (ctx.cfg.rcloneUrl && ctx.cfg.rcloneDbRemote && dbBackupDue(ctx.db)) out.dbBackup = await runDbBackup(ctx);
  try { const lt = JSON.parse(getSetting(ctx.db, 'restore_test_last') || 'null'); if (ctx.cfg.rcloneUrl && ctx.cfg.rcloneDbRemote && (!lt || Date.now() - lt.at >= 30 * DAY) && out.dbBackup?.ok !== false) out.restore = await restoreTest(ctx); } catch (err) { console.error('[restore-test]', err); }
  out.notices = await expiryNotices(ctx);
  return out;
}

// Runs the daily job once per day, at BACKUP_TIME (default 07:50, container time) or at the next check after it.
function startScheduler({ db, cfg }) {
  if (!/^\d{2}:\d{2}$/.test(cfg.backupTime || '')) return () => {};
  const tick = () => {
    const d = new Date();
    const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const today = dayKey(d.getTime());
    if (hhmm < cfg.backupTime || getSetting(db, 'backup_last_day') === today) return;
    setSetting(db, 'backup_last_day', today);
    dailyJob({ db, cfg }).catch((err) => console.error('[backup]', err));
  };
  const timer = setInterval(tick, 30000);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { restoreTest, runDbBackup, dbBackupDue, isDbRunning, heartbeat, buildMirror, runBackup, expiryNotices, dailyJob, startScheduler, isRunning, getSetting };
