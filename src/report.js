'use strict';

// Event report: who got photos by email, when photos were taken, how many sessions had no email.
// Built only from data that is still stored; everything (incl. email addresses) is deleted automatically
// after the event's retention period (see retention.js), so the report is only available in that window.

const pad = (n) => String(n).padStart(2, '0');
const fmtLocal = (ms) => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

function buildReport(db, event) {
  const sessions = db.prepare('SELECT id, created_at FROM sessions WHERE event_id = ? ORDER BY created_at').all(event.id);
  const photos = db.prepare('SELECT id, session_id, idx, created_at FROM photos WHERE event_id = ? AND web_path IS NOT NULL ORDER BY created_at, idx').all(event.id);
  const mails = db.prepare('SELECT session_id, to_email, status, created_at FROM email_log WHERE event_id = ? AND session_id IS NOT NULL ORDER BY created_at').all(event.id);

  const bySession = new Map();
  for (const p of photos) {
    if (!bySession.has(p.session_id)) bySession.set(p.session_id, { photos: [], mails: [] });
    bySession.get(p.session_id).photos.push(p);
  }
  for (const m of mails) bySession.get(m.session_id)?.mails.push(m);

  const sessionRows = [];
  const emailMap = new Map(); // lower-case address -> stats
  const sum = {
    sessions: 0, photos: 0, sessionsEmailed: 0, photosEmailed: 0, sessionsFailed: 0, photosFailed: 0,
    sessionsSkipped: 0, photosSkipped: 0, sessionsNoEmail: 0, photosNoEmail: 0,
  };
  for (const s of sessions) {
    const g = bySession.get(s.id);
    if (!g) continue; // sessions without a finished photo are not part of the report
    const n = g.photos.length;
    const sent = g.mails.filter((m) => m.status === 'sent');
    const failed = g.mails.filter((m) => m.status === 'failed');
    const skipped = g.mails.filter((m) => m.status === 'skipped');
    let status = 'none';
    if (sent.length) status = 'sent'; else if (failed.length) status = 'failed'; else if (skipped.length) status = 'skipped';
    sum.sessions += 1; sum.photos += n;
    if (status === 'sent') { sum.sessionsEmailed += 1; sum.photosEmailed += n; }
    else if (status === 'failed') { sum.sessionsFailed += 1; sum.photosFailed += n; }
    else if (status === 'skipped') { sum.sessionsSkipped += 1; sum.photosSkipped += n; }
    else { sum.sessionsNoEmail += 1; sum.photosNoEmail += n; }

    const recipients = [...new Set(sent.map((m) => m.to_email.toLowerCase()))];
    for (const m of g.mails) {
      const key = m.to_email.toLowerCase();
      if (!emailMap.has(key)) emailMap.set(key, { email: m.to_email, mailsSent: 0, failed: 0, sessions: new Set(), photos: 0, first: null, last: null });
      const e = emailMap.get(key);
      if (m.status === 'failed') { e.failed += 1; continue; }
      if (m.status !== 'sent') continue;
      e.mailsSent += 1;
      if (!e.sessions.has(s.id)) { e.sessions.add(s.id); e.photos += n; }
      e.first = e.first === null ? m.created_at : Math.min(e.first, m.created_at);
      e.last = e.last === null ? m.created_at : Math.max(e.last, m.created_at);
    }
    sessionRows.push({
      id: s.id,
      firstPhotoAt: g.photos[0].created_at,
      photos: n,
      status,
      recipients,
      lastMailAt: sent.length ? sent[sent.length - 1].created_at : null,
    });
  }

  const emails = [...emailMap.values()]
    .filter((e) => e.mailsSent || e.failed)
    .map((e) => ({ email: e.email, mailsSent: e.mailsSent, failed: e.failed, sessions: e.sessions.size, photos: e.photos, firstSentAt: e.first, lastSentAt: e.last }))
    .sort((a, b) => (a.firstSentAt ?? Infinity) - (b.firstSentAt ?? Infinity));

  const sessionById = new Map(sessionRows.map((s) => [s.id, s]));
  const photoRows = photos.filter((p) => sessionById.has(p.session_id)).map((p) => {
    const s = sessionById.get(p.session_id);
    return { at: p.created_at, session: s.id, idx: p.idx, photosInSession: s.photos, status: s.status, recipients: s.recipients, mailedAt: s.lastMailAt };
  });

  const emailed = emails.filter((e) => e.mailsSent > 0);
  return {
    event: { id: event.id, name: event.name, retentionDays: event.retention_days, pressCount: event.press_count || 0 },
    generatedAt: Date.now(),
    window: { from: photoRows[0]?.at ?? null, to: photoRows[photoRows.length - 1]?.at ?? null, firstExpiry: photoRows[0] ? photoRows[0].at + event.retention_days * 86400000 : null },
    summary: { ...sum, uniqueEmails: emailed.length, repeatEmails: emailed.filter((e) => e.sessions > 1).length },
    emails,
    sessions: sessionRows.map(({ id, ...r }) => ({ session: id.slice(0, 8), ...r })),
    photos: photoRows.map(({ session, ...r }) => ({ session: session.slice(0, 8), ...r })),
  };
}

// CSV for Excel in Danish locale: semicolon separated, UTF-8 with BOM, formula characters neutralised.
function cell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;

function emailsCsv(r) {
  return toCsv(
    ['email', 'mails_sent', 'failed_attempts', 'photo_sessions', 'photos', 'first_sent', 'last_sent'],
    r.emails.map((e) => [e.email, e.mailsSent, e.failed, e.sessions, e.photos, fmtLocal(e.firstSentAt), fmtLocal(e.lastSentAt)]),
  );
}

function photosCsv(r) {
  return toCsv(
    ['taken_at', 'session', 'photo_no', 'photos_in_session', 'email_status', 'emailed_to', 'emailed_at'],
    r.photos.map((p) => [fmtLocal(p.at), p.session, p.idx, p.photosInSession, p.status, p.recipients.join(' | '), fmtLocal(p.mailedAt)]),
  );
}

module.exports = { buildReport, emailsCsv, photosCsv, fmtLocal };
