'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DAY } = require('./util');
const { audit } = require('./db');

function safeUnlink(dataDir, rel) {
  if (!rel) return;
  const root = path.resolve(dataDir, 'photos');
  const abs = path.resolve(dataDir, rel);
  if (!abs.startsWith(root + path.sep)) return; // never touch anything outside photos/
  try { fs.unlinkSync(abs); } catch { /* already gone */ }
}

function tryRmdir(dir) {
  try { fs.rmdirSync(dir); } catch { /* not empty or missing */ }
}

function deleteSession(db, dataDir, sessionId) {
  const photos = db.prepare('SELECT event_id, web_path, orig_path FROM photos WHERE session_id = ?').all(sessionId);
  for (const p of photos) { safeUnlink(dataDir, p.web_path); safeUnlink(dataDir, p.orig_path); }
  const s = db.prepare('SELECT event_id, strip_path, gif_path FROM sessions WHERE id = ?').get(sessionId);
  if (s) { safeUnlink(dataDir, s.strip_path); safeUnlink(dataDir, s.gif_path); }
  if (s) tryRmdir(path.join(dataDir, 'photos', s.event_id, sessionId));
  db.prepare('DELETE FROM email_log WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId); // photos cascade
  return photos.length;
}

function deleteEvent(db, dataDir, eventId, { keepLogo = false } = {}) {
  const ev = db.prepare('SELECT logo_file FROM events WHERE id = ?').get(eventId);
  if (ev && ev.logo_file && !keepLogo) {
    try { fs.unlinkSync(path.join(dataDir, 'logos', ev.logo_file)); } catch { /* already gone */ }
  }
  const sessions = db.prepare('SELECT id FROM sessions WHERE event_id = ?').all(eventId);
  let photos = 0;
  for (const s of sessions) photos += deleteSession(db, dataDir, s.id);
  db.prepare('DELETE FROM email_log WHERE event_id = ?').run(eventId);
  db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
  fs.rmSync(path.join(dataDir, 'photos', eventId), { recursive: true, force: true });
  return { sessions: sessions.length, photos };
}

// Archiving = keep a small summary (name, close date, archive date, photos taken, different addresses mailed,
// owner address, logo) and delete everything else of the event. The counts are those still stored when archiving.
function archiveEvent(db, dataDir, eventId, now = Date.now()) {
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!ev) return null;
  const photos = db.prepare('SELECT COUNT(*) AS n, MAX(created_at) AS last FROM photos WHERE event_id = ? AND web_path IS NOT NULL').get(eventId);
  const emails = db.prepare("SELECT COUNT(DISTINCT lower(to_email)) AS n FROM email_log WHERE event_id = ? AND status = 'sent'").get(eventId).n;
  const row = { id: ev.id, name: ev.name, closed_at: ev.ends_at || photos.last || ev.created_at, archived_at: now, photo_count: photos.n, email_count: emails, owner_email: ev.owner_email || '', logo_file: ev.logo_file || null };
  db.prepare('INSERT INTO archived_events (id, name, closed_at, archived_at, photo_count, email_count, owner_email, logo_file) VALUES (@id, @name, @closed_at, @archived_at, @photo_count, @email_count, @owner_email, @logo_file)').run(row);
  deleteEvent(db, dataDir, eventId, { keepLogo: true });
  return row;
}

// Deletes everything older than each event's retention period. Runs at startup and hourly.
function purgeExpired({ db, dataDir, now = Date.now() }) {
  let sessions = 0;
  let photos = 0;
  for (const ev of db.prepare('SELECT id, retention_days FROM events').all()) {
    const cutoff = now - ev.retention_days * DAY;
    for (const s of db.prepare('SELECT id FROM sessions WHERE event_id = ? AND created_at < ?').all(ev.id, cutoff)) {
      photos += deleteSession(db, dataDir, s.id);
      sessions++;
    }
  }
  // videos follow the event's retention too
  for (const ev of db.prepare('SELECT id, retention_days FROM events').all()) {
    for (const v of db.prepare('SELECT id, path FROM videos WHERE event_id = ? AND created_at < ?').all(ev.id, now - ev.retention_days * DAY)) {
      try { fs.unlinkSync(path.join(dataDir, v.path)); } catch { /* already gone */ }
      db.prepare('DELETE FROM videos WHERE id = ?').run(v.id);
    }
  }
  // Housekeeping: abandoned sessions/photo slots and stale pairing codes (24 h).
  db.prepare('DELETE FROM photos WHERE web_path IS NULL AND created_at < ?').run(now - DAY);
  db.prepare(
    'DELETE FROM sessions WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM photos WHERE photos.session_id = sessions.id)',
  ).run(now - DAY);
  // A booth is only abandoned when nobody has used it for a day (open streams keep last_seen fresh).
  db.prepare('DELETE FROM booths WHERE COALESCE(last_seen, created_at) < ?').run(now - DAY);
  db.prepare('DELETE FROM email_log WHERE session_id IS NOT NULL AND session_id NOT IN (SELECT id FROM sessions)').run();

  if (sessions || photos) audit(db, 'system', null, 'retention_purge', { sessions, photos });
  return { sessions, photos };
}

module.exports = { purgeExpired, deleteSession, deleteEvent, archiveEvent };
