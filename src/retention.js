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
  const s = db.prepare('SELECT event_id FROM sessions WHERE id = ?').get(sessionId);
  if (s) tryRmdir(path.join(dataDir, 'photos', s.event_id, sessionId));
  db.prepare('DELETE FROM email_log WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId); // photos cascade
  return photos.length;
}

function deleteEvent(db, dataDir, eventId) {
  const ev = db.prepare('SELECT logo_file FROM events WHERE id = ?').get(eventId);
  if (ev && ev.logo_file) {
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

module.exports = { purgeExpired, deleteSession, deleteEvent };
