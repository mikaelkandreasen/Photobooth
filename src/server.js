'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { stripGps } = require('./exif');
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('./config');
const { openDb, audit } = require('./db');
const { buildReport, emailsCsv, photosCsv } = require('./report');
const { streamZip, fits } = require('./zip');
const dnsp = require('node:dns').promises;
const os = require('node:os');
const { makeAuth } = require('./auth');
const { Hub } = require('./hub');
const { buildMail, sendMail } = require('./mail');
const { purgeExpired, deleteSession, deleteEvent, archiveEvent } = require('./retention');
const U = require('./util');
const totp = require('./totp');
const backup = require('./backup');
const Themes = require('../public/assets/themes.js');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const CHANGELOG = path.join(__dirname, '..', 'CHANGELOG.md');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ico': 'image/x-icon',
};
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createApp(overrides = {}) {
  const cfg = { ...loadConfig(), ...overrides };
  if (!cfg.adminPassword) {
    if (cfg.production) throw new Error('ADMIN_PASSWORD must be set');
    cfg.adminPassword = 'admin';
    console.warn('[warn] ADMIN_PASSWORD not set - using the insecure development default "admin"');
  }
  fs.mkdirSync(path.join(cfg.dataDir, 'photos'), { recursive: true });
  const db = openDb(path.join(cfg.dataDir, 'photobooth.db'));
  const auth = makeAuth(cfg);
  const hub = new Hub();

  const setting = (k) => (row('SELECT value FROM settings WHERE key = ?', k) || {}).value;
  const setSetting = (k, v) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
  const twofaEnabled = () => !!setting('totp_secret');
  const ticketTries = new Map();
  setInterval(() => ticketTries.clear(), 10 * 60 * 1000).unref();
  // RESET_2FA=1 in the environment switches two-factor off at start-up (lost phone and no recovery codes)
  if (cfg.reset2fa) {
    for (const k of ['totp_secret', 'totp_last_step', 'totp_recovery', 'totp_pending']) db.prepare('DELETE FROM settings WHERE key = ?').run(k);
    audit(db, 'system', null, '2fa_reset_by_env');
    console.warn('[warn] RESET_2FA=1: two-factor login was switched off. Remove the variable again.');
  }
  // an authenticator code (each 30 s step works once) or a one-time recovery code
  function checkSecondFactor(input) {
    const secret = setting('totp_secret');
    if (!secret) return false;
    const step = totp.verify(secret, input, { lastStep: Number(setting('totp_last_step') || 0) });
    if (step !== null) { setSetting('totp_last_step', String(step)); return 'authenticator'; }
    const hash = totp.hashRecovery(input);
    const list = JSON.parse(setting('totp_recovery') || '[]');
    const i = list.indexOf(hash);
    if (i < 0 || !/[a-f0-9]{10}/i.test(String(input).replace(/[^a-f0-9]/gi, ''))) return false;
    list.splice(i, 1); setSetting('totp_recovery', JSON.stringify(list));
    audit(db, 'admin', null, '2fa_recovery_code_used', { left: list.length });
    return 'recovery';
  }
  const loginLimiter = limiterFor(5, 10 * 60 * 1000);
  const codeLimiter = limiterFor(20, 10 * 60 * 1000);
  const mailLimiter = limiterFor(15, 60 * 60 * 1000);
  function limiterFor(n, ms) { return U.limiter(n, ms); }

  // ---------------------------------------------------------------- helpers
  const row = (sql, ...args) => db.prepare(sql).get(...args);
  const rows = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  // Booth pause screen timing: one setting for the whole photobooth (not per event)
  const SAVER_LIMITS = { idleSec: [10, 3600, 180], slideSec: [5, 600, 45] };
  const saverTimes = () => {
    const out = {};
    for (const [k, [lo, hi, def]] of Object.entries(SAVER_LIMITS)) {
      const n = parseInt(setting(`saver_${k}`), 10);
      out[k] = Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
    }
    return out;
  };
  const LOOK = { filter: ['none', 'bw', 'vintage', 'warm', 'cool', 'vivid'], frame: ['none', 'white', 'black', 'polaroid', 'gold'], stamp: ['none', 'heart', 'party', 'star', 'tree', 'cake', 'toast'] };
  const lookOf = (e) => ({ filter: LOOK.filter.includes(e.look_filter) ? e.look_filter : 'none', frame: LOOK.frame.includes(e.look_frame) ? e.look_frame : 'none', stamp: LOOK.stamp.includes(e.look_stamp) ? e.look_stamp : 'none' });
  const eventOut = (e) => ({
    id: e.id, name: e.name, shots: e.shots, countdown: e.countdown, retentionDays: e.retention_days,
    lang: e.lang, emailSubject: e.email_subject, emailBody: e.email_body, createdAt: e.created_at,
    logoUrl: e.logo_file ? `/event-logo/${e.logo_file}` : null,
    boothGallery: !!e.booth_gallery, moderate: !!e.moderate, albumOwnOnly: !!e.album_own_only, askName: !!e.ask_name, makeStrip: !!e.make_strip, makeGif: !!e.make_gif, look: lookOf(e), guestbook: !!e.guestbook, voting: !!e.voting,
    challenges: rows('SELECT id, title FROM challenges WHERE event_id = ? ORDER BY sort', e.id),
    saver: saverTimes(),
    displayFeed: !!e.display_token,
    pressCount: e.press_count || 0,
    torchMode: e.torch_mode || 'off', zoom: e.zoom || 1,
    startsAt: e.starts_at || null, endsAt: e.ends_at || null, qrShare: !!e.qr_share,
    theme: Themes.ids.includes(e.theme) ? e.theme : 'default',
    ownerEmail: e.owner_email || '', backup: e.backup === undefined ? true : !!e.backup,
  });

  const window = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 4102444800000) throw U.httpError(400, 'invalid_time');
    return Math.round(n);
  };
  // keeps the id of a challenge whose title is unchanged (so its votes stay); null = leave the list alone
  function setChallenges(eventId, titles) {
    if (!titles) return;
    const old = rows('SELECT id, title FROM challenges WHERE event_id = ?', eventId);
    const keep = new Set();
    titles.forEach((title, i) => {
      const hit = old.find((o) => o.title === title);
      if (hit) { keep.add(hit.id); run('UPDATE challenges SET sort = ? WHERE id = ?', i, hit.id); }
      else { const id = U.uuid(); keep.add(id); run('INSERT INTO challenges (id, event_id, title, sort) VALUES (?,?,?,?)', id, eventId, title, i); }
    });
    for (const o of old) if (!keep.has(o.id)) { run('DELETE FROM votes WHERE challenge_id = ?', o.id); run('UPDATE sessions SET challenge_id = NULL WHERE challenge_id = ?', o.id); run('DELETE FROM challenges WHERE id = ?', o.id); }
  }
  function parseEventInput(b) {
    const name = String(b.name ?? '').trim();
    if (!name || name.length > 100) throw U.httpError(400, 'invalid_name');
    const num = (v, min, max, code) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) throw U.httpError(400, code);
      return n;
    };
    if (window(b.startsAt) && window(b.endsAt) && window(b.endsAt) <= window(b.startsAt)) throw U.httpError(400, 'invalid_time');
    const ownerEmail = String(b.ownerEmail ?? '').trim();
    if (ownerEmail && (ownerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail))) throw U.httpError(400, 'invalid_owner_email');
    const lang = b.lang === 'da' ? 'da' : 'en';
    const subject = String(b.emailSubject ?? '').slice(0, 200);
    const body = String(b.emailBody ?? '').slice(0, 2000);
    return {
      name,
      shots: num(b.shots ?? 1, 1, 4, 'invalid_shots'),
      countdown: num(b.countdown ?? 3, 0, 30, 'invalid_countdown'),
      retention: num(b.retentionDays ?? cfg.retentionDays, 1, 365, 'invalid_retention'),
      lang, subject, body,
      boothGallery: b.boothGallery === undefined ? 1 : (b.boothGallery ? 1 : 0),
      torch: ['off', 'shot', 'on'].includes(b.torchMode) ? b.torchMode : 'off',
      zoom: (() => { const z = Number(b.zoom ?? 1); if (!Number.isFinite(z) || z < 1 || z > 10) throw U.httpError(400, 'invalid_zoom'); return Math.round(z * 10) / 10; })(),
      startsAt: window(b.startsAt), endsAt: window(b.endsAt),
      qrShare: b.qrShare ? 1 : 0, moderate: b.moderate ? 1 : 0, askName: b.askName ? 1 : 0, makeStrip: b.makeStrip ? 1 : 0, makeGif: b.makeGif ? 1 : 0,
      guestbook: b.guestbook ? 1 : 0, voting: b.voting ? 1 : 0, albumOwnOnly: b.albumOwnOnly ? 1 : 0,
      challenges: Array.isArray(b.challenges) ? [...new Set(b.challenges.map((x) => String(x).replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, 12) : null,
      lookFilter: LOOK.filter.includes(b.look?.filter) ? b.look.filter : 'none', lookFrame: LOOK.frame.includes(b.look?.frame) ? b.look.frame : 'none', lookStamp: LOOK.stamp.includes(b.look?.stamp) ? b.look.stamp : 'none',
      ownerEmail, backup: b.backup === undefined ? 1 : (b.backup ? 1 : 0),
      theme: b.theme === undefined || b.theme === null ? 'default' : (Themes.ids.includes(b.theme) ? b.theme : (() => { throw U.httpError(400, 'invalid_theme'); })()),
    };
  }

  function isHttps(req) {
    return req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(String(req.headers['cf-visitor'] || ''));
  }

  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    let host;
    try { host = new URL(origin).host; } catch { return false; }
    const allowed = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean);
    if (cfg.publicUrl) { try { allowed.push(new URL(cfg.publicUrl).host); } catch { /* ignore */ } }
    return allowed.includes(host);
  }

  const isAdmin = (req) => auth.verify(U.parseCookies(req.headers.cookie)[auth.COOKIE]);

  function boothByCode(rawCode) {
    const code = U.normalizeCode(rawCode);
    if (!code) return null;
    return row('SELECT b.code AS code, e.* FROM booths b JOIN events e ON e.id = b.event_id WHERE b.code = ?', code);
  }

  function requireBooth(ctx) {
    const ip = ctx.ip;
    if (codeLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    const booth = boothByCode(ctx.params.code);
    if (!booth) { codeLimiter.record(ip); console.warn(`[camera] unknown code ${String(ctx.params.code).slice(0, 12)} for ${ctx.req.url.split('?')[0].split('/').pop()}`); throw U.httpError(404, 'unknown_code'); }
    return booth;
  }

  function sendFile(res, abs, { download, name } = {}) {
    let stat;
    try { stat = fs.statSync(abs); } catch { throw U.httpError(404, 'not_found'); }
    const headers = {
      'Content-Type': MIME[path.extname(abs)] || 'image/jpeg',
      'Content-Length': stat.size,
      'Cache-Control': 'private, no-store',
    };
    if (download) headers['Content-Disposition'] = `attachment; filename="${name}"`;
    res.writeHead(200, headers);
    fs.createReadStream(abs).pipe(res);
  }

  const photoAbs = (rel) => {
    const root = path.resolve(cfg.dataDir, 'photos');
    const abs = path.resolve(cfg.dataDir, rel);
    if (!abs.startsWith(root + path.sep)) throw U.httpError(404, 'not_found');
    return abs;
  };

  function storeJpeg(rel, buf) {
    const abs = photoAbs(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, abs);
  }

  // Builds and sends the photo mail for one session and records the result (shared by the booth and the
  // admin "send again" button). The audit log deliberately contains no email address.
  async function deliverMail({ ev, sessionId, to, lang, ip, actor }) {
    const photos = rows('SELECT id, idx, token, web_path, web_bytes FROM photos WHERE session_id = ? AND web_path IS NOT NULL ORDER BY idx', sessionId);
    if (!photos.length) throw U.httpError(409, 'no_photos');
    const totalBytes = photos.reduce((n, p) => n + (p.web_bytes || 0), 0);
    const attach = totalBytes <= cfg.mailMaxAttachBytes;
    let links;
    if (!attach) {
      if (!cfg.publicUrl) throw U.httpError(500, 'public_url_required');
      links = photos.map((p) => `${cfg.publicUrl}/p/${p.token}`);
    }
    const logoUrl = ev.logo_file && cfg.publicUrl ? `${cfg.publicUrl}/event-logo/${ev.logo_file}` : null;
    const mail = buildMail({ event: ev, lang, retentionDays: ev.retention_days, links, logoUrl });
    let status = 'sent';
    let error = null;
    try {
      const r = await sendMail(cfg, {
        to, ...mail, fromName: ev.name,
        attachments: attach ? photos.map((p) => ({ name: `photo-${p.idx}.jpg`, content: fs.readFileSync(photoAbs(p.web_path)) })) : [],
      });
      status = r.status;
    } catch (err) {
      status = 'failed';
      error = String(err.message).slice(0, 300);
    }
    run('INSERT INTO email_log (session_id, event_id, to_email, status, error, created_at) VALUES (?,?,?,?,?,?)', sessionId, ev.id, to, status, error, Date.now());
    if (error) console.error('[mail] sending failed:', scrub(error, to));
    audit(db, actor, ip, status === 'failed' ? 'email_failed' : 'email_sent', {
      event: ev.id, session: sessionId, status, mode: attach ? 'attachments' : 'links', ...(actor === 'admin' ? { resent: true } : {}),
      ...(error ? { error: scrub(error, to) } : {}),
    });
    return { status, error: error ? scrub(error, to) : null };
  }

  // ---------------------------------------------------------------- routes
  const routes = [];
  function route(method, pattern, opts, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ method, re, keys, opts, handler });
  }
  const ADMIN = { auth: 'admin' };
  const PUBLIC = { auth: 'none' };
  const page = (file) => ({ auth: 'none', page: file });
  const adminPage = (file) => ({ auth: 'admin', page: file });
  // Booth-level access: an admin, or a booth token for exactly this event. `ev` maps the URL params to an event id.
  const BY_ID = (p) => p.id;
  const BY_CODE = (p) => boothByCode(p.code)?.id;
  const BOOTH = { auth: 'booth', ev: BY_ID };
  const BOOTH_CODE = { auth: 'booth', ev: BY_CODE };
  const boothPage = (file) => ({ auth: 'booth', ev: BY_ID, page: file, enter: true });

  // --- pages
  route('GET', '/', PUBLIC, ({ res }) => { res.writeHead(302, { Location: '/admin' }); res.end(); });
  route('GET', '/login', page('login.html'), null);
  route('GET', '/admin', adminPage('admin.html'), null);
  route('GET', '/booth/:id', boothPage('booth.html'), null);
  route('GET', '/booth/:id/gallery', boothPage('booth-gallery.html'), null);
  route('GET', '/gallery/:id', adminPage('gallery.html'), null);
  route('GET', '/report/:id', adminPage('report.html'), null);
  route('GET', '/privacy', adminPage('privacy.html'), null);
  route('GET', '/archive', adminPage('archive.html'), null);
  route('GET', '/audit', adminPage('audit.html'), null);
  route('GET', '/about', adminPage('about.html'), null);
  route('GET', '/c', page('camera.html'), null);
  route('GET', '/c/:code', page('camera.html'), null);

  // --- static assets
  route('GET', '/assets/:file', PUBLIC, ({ res, params }) => serveStatic(res, 'assets', params.file));
  route('GET', '/i18n/:file', PUBLIC, ({ res, params }) => serveStatic(res, 'i18n', params.file));
  route('GET', '/brand/:file', PUBLIC, ({ res, params }) => serveStatic(res, 'brand', params.file, 3600));
  route('GET', '/fonts/:file', PUBLIC, ({ res, params }) => serveStatic(res, 'fonts', params.file, 86400));
  function serveStatic(res, dir, file, maxAge = 0) {
    if (!/^[A-Za-z0-9._-]+$/.test(file)) throw U.httpError(404, 'not_found');
    const abs = path.join(PUBLIC_DIR, dir, file);
    let data;
    try { data = fs.readFileSync(abs); } catch { throw U.httpError(404, 'not_found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-cache',
    });
    res.end(data);
  }

  // --- event logos (shown in booth, gallery and emails; never drawn onto photos)
  const logoDir = path.join(cfg.dataDir, 'logos');
  const logoPath = (file) => {
    if (!/^[A-Za-z0-9_-]+\.(png|jpg|webp)$/.test(file)) throw U.httpError(404, 'not_found');
    return path.join(logoDir, file);
  };
  route('GET', '/event-logo/:file', PUBLIC, ({ res, params }) => {
    const abs = logoPath(params.file);
    let data;
    try { data = fs.readFileSync(abs); } catch { throw U.httpError(404, 'not_found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(abs)],
      'Cache-Control': 'public, max-age=31536000, immutable', // file name changes with every upload
    });
    res.end(data);
  });
  route('POST', '/api/events/:id/logo', ADMIN, async ({ req, res, params, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const buf = await U.readBody(req, LOGO_MAX_BYTES);
    const kind = U.imageKind(buf);
    if (!kind) throw U.httpError(400, 'invalid_logo');
    const file = `${params.id}-${U.token(6)}.${kind}`;
    fs.mkdirSync(logoDir, { recursive: true });
    fs.writeFileSync(logoPath(file), buf);
    if (e.logo_file) { try { fs.unlinkSync(logoPath(e.logo_file)); } catch { /* already gone */ } }
    run('UPDATE events SET logo_file = ? WHERE id = ?', file, params.id);
    audit(db, 'admin', ip, 'event_logo_set', { id: params.id, bytes: buf.length });
    U.sendJson(res, 200, eventOut(row('SELECT * FROM events WHERE id = ?', params.id)));
  });
  route('DELETE', '/api/events/:id/logo', ADMIN, ({ res, params, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    if (e.logo_file) { try { fs.unlinkSync(logoPath(e.logo_file)); } catch { /* already gone */ } }
    run('UPDATE events SET logo_file = NULL WHERE id = ?', params.id);
    audit(db, 'admin', ip, 'event_logo_removed', { id: params.id });
    U.sendJson(res, 200, eventOut(row('SELECT * FROM events WHERE id = ?', params.id)));
  });

  // --- display feed: a read-only list of an event's web-sized photos behind a secret per event, for a TV or for PartyHub's display
  // page. No originals, no emails, no names. The admin makes or revokes the secret per event.
  const feedLimiter = limiterFor(240, 60 * 1000);
  const TOKEN_RE = /^[0-9a-f]{36}$/;
  const eventByFeed = (ip, token) => {
    if (feedLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    feedLimiter.record(ip);
    const e = TOKEN_RE.test(String(token)) ? row('SELECT * FROM events WHERE display_token = ?', token) : null;
    if (!e) throw U.httpError(404, 'not_found');
    return e;
  };
  route('GET', '/api/events/:id/display', ADMIN, ({ res, params }) => {
    const e = row('SELECT display_token FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    U.sendJson(res, 200, { path: e.display_token ? `/api/display/${e.display_token}` : null });
  });
  route('POST', '/api/events/:id/display', ADMIN, ({ res, params, ip }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    const token = crypto.randomBytes(18).toString('hex');
    run('UPDATE events SET display_token = ? WHERE id = ?', token, params.id);
    audit(db, 'admin', ip, 'display_feed_enabled', { id: params.id });
    U.sendJson(res, 200, { path: `/api/display/${token}` });
  });
  route('DELETE', '/api/events/:id/display', ADMIN, ({ res, params, ip }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    run('UPDATE events SET display_token = NULL WHERE id = ?', params.id);
    audit(db, 'admin', ip, 'display_feed_disabled', { id: params.id });
    U.sendJson(res, 200, { path: null });
  });
  // ---- share links: album (read) and guest upload (write). Both are secret addresses an event owner can renew or close.
  for (const [col, name] of [['album_token', 'album-link'], ['upload_token', 'upload-link']]) {
    const urlOf = (tok) => (tok ? `/${col === 'album_token' ? 'a' : 'u'}/${tok}` : null);
    route('GET', `/api/events/:id/${name}`, ADMIN, ({ res, params }) => {
      const e = row(`SELECT ${col} AS tok FROM events WHERE id = ?`, params.id);
      if (!e) throw U.httpError(404, 'not_found');
      U.sendJson(res, 200, { path: urlOf(e.tok) });
    });
    route('POST', `/api/events/:id/${name}`, ADMIN, ({ res, params, ip }) => {
      if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
      const tok = crypto.randomBytes(18).toString('hex');
      run(`UPDATE events SET ${col} = ? WHERE id = ?`, tok, params.id);
      audit(db, 'admin', ip, `${col}_enabled`, { id: params.id });
      U.sendJson(res, 200, { path: urlOf(tok) });
    });
    route('DELETE', `/api/events/:id/${name}`, ADMIN, ({ res, params, ip }) => {
      if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
      run(`UPDATE events SET ${col} = NULL WHERE id = ?`, params.id);
      audit(db, 'admin', ip, `${col}_disabled`, { id: params.id });
      U.sendJson(res, 200, { path: null });
    });
  }
  const shareLimiter = limiterFor(600, 10 * 60 * 1000); // per address; page views, thumbnails and uploads
  const eventBy = (col, ip, token) => {
    if (shareLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    shareLimiter.record(ip);
    const e = TOKEN_RE.test(String(token)) ? row(`SELECT * FROM events WHERE ${col} = ?`, token) : null;
    if (!e) throw U.httpError(404, 'not_found');
    return e;
  };
  const albumEvent = (ip, token) => eventBy('album_token', ip, token);
  const uploadEvent = (ip, token) => eventBy('upload_token', ip, token);
  const eventCard = (e) => ({ name: e.name, lang: e.lang, theme: eventOut(e).theme, logoUrl: e.logo_file ? `/event-logo/${e.logo_file}` : null });

  // streams a file with Range support (phones need it to play and seek videos)
  function sendMedia(req, res, abs, mime, { download, name } = {}) {
    let stat; try { stat = fs.statSync(abs); } catch { throw U.httpError(404, 'not_found'); }
    const headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' };
    if (download) headers['Content-Disposition'] = `attachment; filename="${name}"`;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0; let end = stat.size - 1; let status = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); } else { start = Math.max(0, stat.size - Number(m[2])); }
      if (start > end || start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return; }
      status = 206; headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(status, headers);
    fs.createReadStream(abs, { start, end }).pipe(res);
  }
  // writes a request body to a file without holding it in memory; removes the file when it is too big or the upload breaks
  function saveBody(req, abs, limit) {
    return new Promise((resolve, reject) => {
      if (parseInt(req.headers['content-length'] || '0', 10) > limit) { req.resume(); reject(U.httpError(413, 'too_large')); return; }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const out = fs.createWriteStream(abs);
      let size = 0; let over = false;
      const drop = () => { try { fs.unlinkSync(abs); } catch { /* nothing written */ } };
      req.on('data', (c) => { size += c.length; if (!over && size > limit) { over = true; req.unpipe(out); out.destroy(); } });
      req.on('end', () => { if (over) { drop(); reject(U.httpError(413, 'too_large')); } });
      req.on('close', () => { if (!req.complete) { out.destroy(); drop(); reject(U.httpError(400, 'upload_aborted')); } });
      req.on('error', (err) => { out.destroy(); drop(); reject(err); });
      out.on('error', (err) => { drop(); reject(err); });
      out.on('finish', () => resolve(size));
      req.pipe(out);
    });
  }
  function videoKind(abs) {
    const fd = fs.openSync(abs, 'r'); const b = Buffer.alloc(12);
    try { fs.readSync(fd, b, 0, 12, 0); } finally { fs.closeSync(fd); }
    if (b.toString('latin1', 4, 8) === 'ftyp') return b.toString('latin1', 8, 10) === 'qt' ? { ext: '.mov', mime: 'video/quicktime' } : { ext: '.mp4', mime: 'video/mp4' };
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: '.webm', mime: 'video/webm' };
    return null;
  }
  // album visitors identify their own uploads by a random id their browser keeps (only used when the event limits the album to own uploads)
  const albumCid = (query) => { const c = query.get('cid') || ''; return /^[0-9a-f]{16,40}$/.test(c) ? c : null; };
  const mine = (e, query) => (e.album_own_only ? { p: ' AND s.client_id = ?', v: ' AND client_id = ?', a: [albumCid(query) || '-'] } : { p: '', v: '', a: [] });
  const cleanName = (v) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);

  // album: what visitors of the album link see
  route('GET', '/a/:token', page('album.html'), null);
  route('GET', '/u/:token', page('upload.html'), null);
  route('GET', '/api/album/:token', PUBLIC, ({ res, params, query, ip }) => {
    const e = albumEvent(ip, params.token);
    const offset = Math.max(0, parseInt(query.get('offset'), 10) || 0);
    const m = mine(e, query);
    const photos = rows(`SELECT p.id AS id, s.guest_name AS who FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.event_id = ? AND p.web_path IS NOT NULL AND p.hidden = 0${m.p} ORDER BY p.created_at DESC, p.idx LIMIT 301 OFFSET ?`, e.id, ...m.a, offset);
    const videos = offset ? [] : rows(`SELECT id, uploader, bytes, mime FROM videos WHERE event_id = ? AND hidden = 0${m.v} ORDER BY created_at DESC`, e.id, ...m.a);
    U.sendJson(res, 200, {
      event: { ...eventCard(e), uploadUrl: e.upload_token ? `/u/${e.upload_token}` : null, ownOnly: !!e.album_own_only },
      photos: photos.slice(0, 300).map((p) => ({ id: p.id, who: p.who || null })), more: photos.length > 300,
      videos: videos.map((v) => ({ id: v.id, who: v.uploader, bytes: v.bytes, mime: v.mime })),
    });
  });
  route('GET', '/api/album/:token/photo/:id', PUBLIC, ({ res, params, query, ip }) => {
    const e = albumEvent(ip, params.token);
    const m = mine(e, query);
    const p = row(`SELECT p.web_path FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.id = ? AND p.event_id = ? AND p.web_path IS NOT NULL AND p.hidden = 0${m.p}`, params.id, e.id, ...m.a);
    if (!p) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(p.web_path));
  });
  route('GET', '/api/album/:token/original/:id', PUBLIC, ({ res, params, query, ip }) => {
    const e = albumEvent(ip, params.token);
    const m = mine(e, query);
    const p = row(`SELECT p.web_path, p.orig_path FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.id = ? AND p.event_id = ? AND p.web_path IS NOT NULL AND p.hidden = 0${m.p}`, params.id, e.id, ...m.a);
    if (!p) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(p.orig_path || p.web_path), { download: true, name: `photo-${params.id.slice(0, 8)}.jpg` });
  });
  route('GET', '/api/album/:token/video/:id', PUBLIC, ({ req, res, params, query, ip }) => {
    const e = albumEvent(ip, params.token);
    const m = mine(e, query);
    const v = row(`SELECT path, mime, filename FROM videos WHERE id = ? AND event_id = ? AND hidden = 0${m.v}`, params.id, e.id, ...m.a);
    if (!v) throw U.httpError(404, 'not_found');
    sendMedia(req, res, photoAbs(v.path), v.mime, { download: query.get('dl') === '1', name: `video-${params.id.slice(0, 8)}${path.extname(v.path)}` });
  });
  route('GET', '/api/album/:token/photos.zip', PUBLIC, async ({ res, params, query, ip }) => {
    const e = albumEvent(ip, params.token);
    const entries = [];
    const m = mine(e, query);
    rows(`SELECT p.id, p.web_path, p.orig_path FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.event_id = ? AND p.web_path IS NOT NULL AND p.hidden = 0${m.p} ORDER BY p.created_at, p.idx`, e.id, ...m.a).forEach((p, i) => {
      try { const abs = photoAbs(p.orig_path || p.web_path); fs.statSync(abs); entries.push({ name: `photo-${String(i + 1).padStart(4, '0')}.jpg`, abs, mtime: Date.now() }); } catch { /* missing */ }
    });
    if (!entries.length) throw U.httpError(404, 'no_photos');
    if (!fits(entries)) throw U.httpError(413, 'zip_too_large');
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="photos.zip"', 'Cache-Control': 'private, no-store' });
    await streamZip(res, entries);
  });

  // guest upload: name first, then photos (web copy + original made in the browser) and videos (raw file)
  route('GET', '/api/upload/:token', PUBLIC, ({ res, params, ip }) => {
    const e = uploadEvent(ip, params.token);
    U.sendJson(res, 200, { event: eventCard(e), maxVideoBytes: cfg.maxVideoBytes, albumUrl: e.album_token ? `/a/${e.album_token}` : null });
  });
  route('POST', '/api/upload/:token/slot', PUBLIC, async ({ req, res, params, ip }) => {
    const e = uploadEvent(ip, params.token);
    const body = (await U.readJson(req)) || {};
    const name = cleanName(body.name);
    if (!name) throw U.httpError(400, 'name_required');
    const cid = /^[0-9a-f]{16,40}$/.test(String(body.cid || '')) ? body.cid : null;
    const sid = U.uuid(); const photoId = U.uuid(); const now = Date.now();
    run('INSERT INTO sessions (id, event_id, created_at, uploaded, guest_name, client_id) VALUES (?,?,?,2,?,?)', sid, e.id, now, name, cid);
    run('INSERT INTO photos (id, session_id, event_id, idx, token, created_at) VALUES (?,?,?,?,?,?)', photoId, sid, e.id, 1, U.token(), now);
    U.sendJson(res, 200, { photoId });
  });
  route('POST', '/api/upload/:token/photo/:photo', PUBLIC, async (ctx) => {
    const e = uploadEvent(ctx.ip, ctx.params.token);
    const variant = ctx.query.get('variant');
    if (variant !== 'web' && variant !== 'orig') throw U.httpError(400, 'invalid_variant');
    const p = row('SELECT p.* FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.id = ? AND p.event_id = ? AND s.uploaded = 2', ctx.params.photo, e.id);
    if (!p) throw U.httpError(404, 'unknown_photo');
    if ((variant === 'web' && p.web_path) || (variant === 'orig' && p.orig_path)) throw U.httpError(409, 'already_uploaded');
    const buf = await U.readBody(ctx.req, variant === 'web' ? cfg.maxWebBytes : cfg.maxOriginalBytes);
    if (!U.isJpeg(buf)) throw U.httpError(400, 'not_jpeg');
    const rel = path.join('photos', p.event_id, p.session_id, `${p.id}-${variant}.jpg`);
    storeJpeg(rel, stripGps(buf));
    if (variant === 'web') run('UPDATE photos SET web_path = ?, web_bytes = ?, hidden = ? WHERE id = ?', rel, buf.length, e.moderate ? 1 : 0, p.id);
    else {
      const dim = (k) => { const n = parseInt(ctx.query.get(k), 10); return Number.isFinite(n) && n > 0 && n < 100000 ? n : null; };
      run('UPDATE photos SET orig_path = ?, orig_bytes = ?, orig_w = ?, orig_h = ? WHERE id = ?', rel, buf.length, dim('w'), dim('h'), p.id);
    }
    U.sendJson(ctx.res, 200, { ok: true });
  });
  route('POST', '/api/upload/:token/video', PUBLIC, async ({ req, res, params, query, ip }) => {
    const e = uploadEvent(ip, params.token);
    const name = cleanName(query.get('name'));
    if (!name) { req.resume(); throw U.httpError(400, 'name_required'); }
    const id = U.uuid();
    const rel = path.join('photos', e.id, 'videos', `${id}.upload`);
    const abs = photoAbs(rel);
    const bytes = await saveBody(req, abs, cfg.maxVideoBytes);
    const kind = bytes ? videoKind(abs) : null;
    if (!kind) { try { fs.unlinkSync(abs); } catch { /* ignore */ } throw U.httpError(400, 'not_video'); }
    const finalRel = rel.replace(/\.upload$/, kind.ext);
    fs.renameSync(abs, photoAbs(finalRel));
    run('INSERT INTO videos (id, event_id, uploader, filename, mime, path, bytes, hidden, created_at, client_id) VALUES (?,?,?,?,?,?,?,?,?,?)', id, e.id, name, cleanName(query.get('filename')).slice(0, 120) || null, kind.mime, finalRel, bytes, e.moderate ? 1 : 0, Date.now(), albumCid(query));
    U.sendJson(res, 200, { ok: true, id });
  });
  // admin: the event's videos
  // everything sorted into one folder per uploader (?name= limits it to one person)
  route('GET', '/api/events/:id/by-uploader.zip', ADMIN, async ({ res, params, query }) => {
    const e = row('SELECT id, name FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const only = String(query.get('name') || '').trim().toLowerCase();
    const folder = (n) => (n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 60) || 'unnamed');
    const folders = new Map(); const counts = new Map(); const entries = [];
    const dirOf = (n) => { const k = n.toLowerCase(); if (!folders.has(k)) folders.set(k, folder(n)); return { k, dir: folders.get(k) }; };
    const add = (n, abs, base, ext, at) => {
      const { k, dir } = dirOf(n);
      if (only && k !== only) return;
      try { fs.statSync(abs); } catch { return; }
      const ck = `${k}/${base}`; const i = (counts.get(ck) || 0) + 1; counts.set(ck, i);
      entries.push({ name: `${dir}/${base}-${String(i).padStart(4, '0')}${ext}`, abs, mtime: at });
    };
    for (const p of rows('SELECT p.web_path, p.orig_path, p.created_at, s.guest_name, s.uploaded FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.event_id = ? AND p.web_path IS NOT NULL ORDER BY p.created_at, p.idx', params.id)) {
      add(p.guest_name || (p.uploaded ? 'Uploaded by admin' : 'Photobooth'), photoAbs(p.orig_path || p.web_path), 'photo', '.jpg', p.created_at);
    }
    for (const v of rows('SELECT uploader, path, created_at FROM videos WHERE event_id = ? ORDER BY created_at', params.id)) add(v.uploader, photoAbs(v.path), 'video', path.extname(v.path), v.created_at);
    if (!entries.length) throw U.httpError(404, 'no_photos');
    if (!fits(entries)) throw U.httpError(413, 'zip_too_large');
    const fname = `${folder(e.name)}${only ? `-${folder(only)}` : '-by-uploader'}.zip`;
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`, 'Cache-Control': 'private, no-store' });
    await streamZip(res, entries);
  });
  route('GET', '/api/videos/:id/file', ADMIN, ({ req, res, params }) => {
    const v = row('SELECT path, mime FROM videos WHERE id = ?', params.id);
    if (!v) throw U.httpError(404, 'not_found');
    sendMedia(req, res, photoAbs(v.path), v.mime);
  });
  route('PUT', '/api/videos/:id/flags', ADMIN, async ({ req, res, params, ip }) => {
    const v = row('SELECT id FROM videos WHERE id = ?', params.id);
    if (!v) throw U.httpError(404, 'not_found');
    const hidden = ((await U.readJson(req)) || {}).hidden ? 1 : 0;
    run('UPDATE videos SET hidden = ? WHERE id = ?', hidden, v.id);
    audit(db, 'admin', ip, hidden ? 'video_hidden' : 'video_shown', { video: v.id });
    U.sendJson(res, 200, { hidden: !!hidden });
  });
  route('DELETE', '/api/videos/:id', ADMIN, ({ res, params, ip }) => {
    const v = row('SELECT id, path FROM videos WHERE id = ?', params.id);
    if (!v) throw U.httpError(404, 'not_found');
    try { fs.unlinkSync(photoAbs(v.path)); } catch { /* already gone */ }
    run('DELETE FROM videos WHERE id = ?', v.id);
    audit(db, 'admin', ip, 'video_deleted', { video: v.id });
    U.sendJson(res, 200, { ok: true });
  });

  route('GET', '/api/display/:token/photos', PUBLIC, ({ res, params, query, ip }) => {
    const e = eventByFeed(ip, params.token);
    const limit = Math.min(Math.max(Number(query.get('limit')) || 40, 1), 300);
    const photos = rows('SELECT p.id AS id, s.created_at AS created_at FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.event_id = ? AND p.web_path IS NOT NULL AND p.hidden = 0 ORDER BY s.created_at DESC, p.idx LIMIT ?', e.id, limit)
      .map((p) => ({ id: p.id, createdAt: p.created_at }));
    U.sendJson(res, 200, { event: { name: e.name, logoUrl: e.logo_file ? `/event-logo/${e.logo_file}` : null, theme: eventOut(e).theme, lang: e.lang, voting: !!e.voting && rows('SELECT id FROM challenges WHERE event_id = ? LIMIT 1', e.id).length > 0 }, photos });
  });
  route('GET', '/api/display/:token/photo/:id', PUBLIC, ({ res, params, ip }) => {
    const e = eventByFeed(ip, params.token);
    const p = row('SELECT web_path FROM photos WHERE id = ? AND event_id = ? AND web_path IS NOT NULL AND hidden = 0', params.id, e.id);
    if (!p) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(p.web_path));
  });

  // --- health / version
  route('GET', '/healthz', PUBLIC, ({ res }) => {
    row('SELECT 1 AS ok');
    U.sendJson(res, 200, { ok: true, version: cfg.version });
  });
  route('GET', '/api/version', PUBLIC, ({ res }) => U.sendJson(res, 200, { version: cfg.version, build: cfg.gitSha }));
  route('GET', '/api/changelog', ADMIN, ({ res }) => {
    let text = '';
    try { text = fs.readFileSync(CHANGELOG, 'utf8'); } catch { /* optional */ }
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(text);
  });

  // Booth cookie of the request; invalid when it was issued before the last "sign out all devices"
  const boothEventOf = (req) => {
    const raw = U.parseCookies(req.headers.cookie)[auth.BOOTH_COOKIE];
    const id = auth.verifyBooth(raw);
    if (!id) return null;
    return auth.boothIssuedAt(raw) < Number(setting('devices_revoked_at') || 0) ? null : id;
  };
  route('POST', '/api/devices/revoke', ADMIN, ({ res, ip }) => {
    const n = run('DELETE FROM booths').changes;
    setSetting('devices_revoked_at', String(Date.now()));
    audit(db, 'admin', ip, 'devices_revoked', { codes: n });
    U.sendJson(res, 200, { ok: true });
  });

  // --- admin login history (About > Logins): every login is recorded; last_seen_at moves while the session is used
  const lastTouch = new Map();
  function startAdminSession(req, ip, method) {
    const sid = auth.newSid();
    const now = Date.now();
    const cc = String(req.headers['cf-ipcountry'] || '').toUpperCase();
    const country = /^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1' ? cc : null;
    const city = req.headers['cf-ipcity'] ? decodeURIComponent(String(req.headers['cf-ipcity'])).slice(0, 80) : null;
    run('INSERT INTO admin_logins (id, started_at, last_seen_at, ip, method, country, city, user_agent) VALUES (?,?,?,?,?,?,?,?)', sid, now, now, ip || '', method, country, city, String(req.headers['user-agent'] || '').slice(0, 200));
    if (U.isPrivateAddr(ip)) run("UPDATE admin_logins SET country = 'LAN' WHERE id = ?", sid);
    else if (cfg.geoLookup && !city) geoLookup(sid, ip);
    return auth.issue(sid);
  }
  function geoLookup(sid, ip) {
    fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country_code,city`, { signal: AbortSignal.timeout(4000) })
      .then((r) => r.json())
      .then((g) => { if (g && g.success) run('UPDATE admin_logins SET country = COALESCE(country, ?), city = COALESCE(city, ?) WHERE id = ?', g.country_code || null, g.city || null, sid); })
      .catch(() => { /* location is optional */ });
  }
  function touchAdminSession(sid) {
    if (!sid) return;
    const now = Date.now();
    if (now - (lastTouch.get(sid) || 0) < 60000) return;
    lastTouch.set(sid, now);
    if (lastTouch.size > 500) lastTouch.clear();
    run('UPDATE admin_logins SET last_seen_at = ? WHERE id = ? AND ended_at IS NULL', now, sid);
  }
  function endAdminSession(sid, reason) {
    if (!sid) return;
    const now = Date.now();
    run('UPDATE admin_logins SET ended_at = ?, last_seen_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL', now, now, reason, sid);
  }
  route('GET', '/api/settings', ADMIN, ({ res }) => U.sendJson(res, 200, { saver: saverTimes(), limits: SAVER_LIMITS }));
  route('PUT', '/api/settings', ADMIN, async ({ req, res, ip }) => {
    const body = await U.readJson(req);
    const s = (body && body.saver) || {};
    const next = {};
    for (const [k, [lo, hi]] of Object.entries(SAVER_LIMITS)) {
      const n = Number(s[k]);
      if (!Number.isInteger(n) || n < lo || n > hi) throw U.httpError(400, 'invalid_input');
      next[k] = n;
    }
    for (const [k, n] of Object.entries(next)) setSetting(`saver_${k}`, String(n));
    audit(db, 'admin', ip, 'settings_changed', { saver: next });
    U.sendJson(res, 200, { saver: saverTimes(), limits: SAVER_LIMITS });
  });

  // Overview per IP address: how often, from where, for how long, and failed attempts (from the audit log)
  route('GET', '/api/logins/stats', ADMIN, ({ res }) => {
    const now = Date.now();
    const dur = 'MAX(0, COALESCE(ended_at, last_seen_at) - started_at)';
    const ips = rows(`SELECT ip, COUNT(*) AS logins, MIN(started_at) AS first_at, MAX(started_at) AS last_at, SUM(${dur}) AS total_ms, MAX(${dur}) AS longest_ms,
        COUNT(DISTINCT user_agent) AS devices, SUM(started_at > ?) AS last30,
        GROUP_CONCAT(DISTINCT method) AS methods, MAX(country) AS country, MAX(city) AS city
      FROM admin_logins GROUP BY ip`, now - 30 * 86400000);
    const failed = new Map(rows("SELECT ip, COUNT(*) AS n, MAX(ts) AS last FROM audit_log WHERE action IN ('login_failed', 'login_2fa_failed') AND ip IS NOT NULL GROUP BY ip").map((f) => [f.ip, f]));
    const out = ips.map((r) => {
      const f = failed.get(r.ip); failed.delete(r.ip);
      return { ip: r.ip, country: r.country, city: r.city, logins: r.logins, firstAt: r.first_at, lastAt: r.last_at, totalMs: r.total_ms, avgMs: Math.round(r.total_ms / r.logins), longestMs: r.longest_ms,
        devices: r.devices, last30: r.last30, methods: String(r.methods || '').split(',').filter(Boolean), failed: f ? f.n : 0, lastFailedAt: f ? f.last : null };
    });
    // addresses that only ever failed to log in
    for (const [ip, f] of failed) out.push({ ip, country: null, city: null, logins: 0, firstAt: null, lastAt: null, totalMs: 0, avgMs: 0, longestMs: 0, devices: 0, last30: 0, methods: [], failed: f.n, lastFailedAt: f.last });
    const tot = row(`SELECT COUNT(*) AS n, COALESCE(AVG(${dur}), 0) AS avg_ms, COALESCE(MAX(${dur}), 0) AS max_ms, COALESCE(SUM(started_at > ?), 0) AS d7, COUNT(DISTINCT country || '|' || COALESCE(city, '')) AS places FROM admin_logins`, now - 7 * 86400000);
    const methods = Object.fromEntries(rows('SELECT method, COUNT(*) AS n FROM admin_logins GROUP BY method').map((m) => [m.method, m.n]));
    U.sendJson(res, 200, { summary: { logins: tot.n, ips: ips.length, places: tot.places, avgMs: Math.round(tot.avg_ms), longestMs: tot.max_ms, last7: tot.d7, failed: rows("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('login_failed', 'login_2fa_failed')")[0].n, methods }, ips: out });
  });
  route('GET', '/api/logins', ADMIN, ({ res, admin }) => {
    const list = rows('SELECT * FROM admin_logins ORDER BY started_at DESC LIMIT 200').map((l) => ({
      startedAt: l.started_at, lastSeenAt: l.last_seen_at, endedAt: l.ended_at, endReason: l.end_reason, ip: l.ip, method: l.method,
      country: l.country, city: l.city, userAgent: l.user_agent, current: l.id === admin,
    }));
    U.sendJson(res, 200, { logins: list });
  });

  // --- admin session
  route('POST', '/api/login', PUBLIC, async ({ req, res, ip }) => {
    if (loginLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    const body = await U.readJson(req);
    if (!auth.checkPassword(body.password)) {
      loginLimiter.record(ip);
      audit(db, 'anonymous', ip, 'login_failed');
      throw U.httpError(401, 'wrong_password');
    }
    if (twofaEnabled()) {
      // password is right, but a code from the authenticator app is still needed
      audit(db, 'anonymous', ip, 'login_password_ok_2fa_pending');
      U.sendJson(res, 200, { twofa: true, ticket: auth.issueTicket() });
      return;
    }
    loginLimiter.reset(ip);
    audit(db, 'admin', ip, 'login');
    res.setHeader('Set-Cookie', auth.cookieHeader(startAdminSession(req, ip, 'password'), isHttps(req)));
    U.sendJson(res, 200, { ok: true });
  });
  route('POST', '/api/login/2fa', PUBLIC, async ({ req, res, ip }) => {
    if (loginLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    const body = await U.readJson(req);
    const id = auth.verifyTicket(body.ticket);
    if (!id || !twofaEnabled()) throw U.httpError(401, 'ticket_expired');
    const tries = (ticketTries.get(id) || 0) + 1;
    ticketTries.set(id, tries);
    if (tries > 5) throw U.httpError(429, 'too_many_attempts');
    const factor = checkSecondFactor(body.code);
    if (!factor) {
      loginLimiter.record(ip);
      audit(db, 'anonymous', ip, 'login_2fa_failed');
      throw U.httpError(401, 'wrong_code');
    }
    ticketTries.delete(id);
    loginLimiter.reset(ip);
    audit(db, 'admin', ip, 'login', { twofa: true });
    res.setHeader('Set-Cookie', auth.cookieHeader(startAdminSession(req, ip, factor === 'recovery' ? 'password+recovery' : 'password+authenticator'), isHttps(req)));
    U.sendJson(res, 200, { ok: true });
  });

  // --- two-factor (authenticator app): setup, enable, disable
  route('GET', '/api/2fa', ADMIN, ({ res }) => U.sendJson(res, 200, { enabled: twofaEnabled(), recoveryLeft: JSON.parse(setting('totp_recovery') || '[]').length }));
  route('POST', '/api/2fa/setup', ADMIN, ({ res }) => {
    if (twofaEnabled()) throw U.httpError(409, 'already_enabled');
    const secret = totp.newSecret();
    setSetting('totp_pending', secret);
    U.sendJson(res, 200, { secret, otpauth: totp.otpauth(secret, 'admin', `Photobooth ${new URL(cfg.publicUrl || 'http://localhost').hostname}`) });
  });
  route('POST', '/api/2fa/enable', ADMIN, async ({ req, res, ip }) => {
    const body = await U.readJson(req);
    const pending = setting('totp_pending');
    if (!pending) throw U.httpError(409, 'no_setup');
    const step = totp.verify(pending, body.code);
    if (step === null) throw U.httpError(401, 'wrong_code');
    const codes = totp.newRecoveryCodes();
    setSetting('totp_secret', pending); setSetting('totp_last_step', String(step));
    setSetting('totp_recovery', JSON.stringify(codes.map(totp.hashRecovery)));
    db.prepare("DELETE FROM settings WHERE key = 'totp_pending'").run();
    audit(db, 'admin', ip, '2fa_enabled');
    U.sendJson(res, 200, { ok: true, recoveryCodes: codes });
  });
  route('POST', '/api/2fa/disable', ADMIN, async ({ req, res, ip }) => {
    const body = await U.readJson(req);
    if (!twofaEnabled()) throw U.httpError(409, 'not_enabled');
    if (!auth.checkPassword(body.password) || !checkSecondFactor(body.code)) { audit(db, 'admin', ip, '2fa_disable_failed'); throw U.httpError(401, 'wrong_code'); }
    for (const k of ['totp_secret', 'totp_last_step', 'totp_recovery', 'totp_pending']) db.prepare('DELETE FROM settings WHERE key = ?').run(k);
    audit(db, 'admin', ip, '2fa_disabled');
    U.sendJson(res, 200, { ok: true });
  });
  route('POST', '/api/logout', PUBLIC, ({ req, res }) => {
    endAdminSession(isAdmin(req), 'logout');
    res.setHeader('Set-Cookie', auth.cookieHeader('', isHttps(req)));
    U.sendJson(res, 200, { ok: true });
  });
  route('GET', '/api/me', PUBLIC, ({ req, res }) => U.sendJson(res, 200, { authenticated: !!isAdmin(req), version: cfg.version }));

  // --- events
  route('GET', '/api/events', ADMIN, ({ res }) => {
    const list = rows('SELECT * FROM events ORDER BY created_at DESC').map((e) => ({
      ...eventOut(e),
      sessionCount: row('SELECT COUNT(*) AS n FROM sessions WHERE event_id = ?', e.id).n,
      photoCount: row('SELECT COUNT(*) AS n FROM photos WHERE event_id = ? AND web_path IS NOT NULL', e.id).n,
    }));
    U.sendJson(res, 200, { events: list, defaults: { retentionDays: cfg.retentionDays, lang: cfg.defaultLang } });
  });
  route('POST', '/api/events', ADMIN, async ({ req, res, ip }) => {
    const v = parseEventInput(await U.readJson(req));
    const id = U.uuid();
    run(
      'INSERT INTO events (id, name, created_at, shots, countdown, retention_days, lang, email_subject, email_body, booth_gallery, torch_mode, zoom, starts_at, ends_at, qr_share, theme, owner_email, backup, moderate, ask_name, make_strip, make_gif, look_filter, look_frame, look_stamp, guestbook, voting) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, v.name, Date.now(), v.shots, v.countdown, v.retention, v.lang, v.subject, v.body, v.boothGallery, v.torch, v.zoom, v.startsAt, v.endsAt, v.qrShare, v.theme, v.ownerEmail, v.backup, v.moderate, v.askName, v.makeStrip, v.makeGif, v.lookFilter, v.lookFrame, v.lookStamp, v.guestbook, v.voting,
    );
    run('UPDATE events SET album_own_only = ? WHERE id = ?', v.albumOwnOnly, id);
    setChallenges(id, v.challenges);
    audit(db, 'admin', ip, 'event_created', { id, name: v.name });
    U.sendJson(res, 201, eventOut(row('SELECT * FROM events WHERE id = ?', id)));
  });
  route('GET', '/api/events/:id', BOOTH, ({ res, params }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    U.sendJson(res, 200, eventOut(e));
  });
  route('PUT', '/api/events/:id', ADMIN, async ({ req, res, params, ip }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    const v = parseEventInput(await U.readJson(req));
    run(
      'UPDATE events SET name=?, shots=?, countdown=?, retention_days=?, lang=?, email_subject=?, email_body=?, booth_gallery=?, torch_mode=?, zoom=?, starts_at=?, ends_at=?, qr_share=?, theme=?, owner_email=?, backup=?, moderate=?, ask_name=?, make_strip=?, make_gif=?, look_filter=?, look_frame=?, look_stamp=?, guestbook=?, voting=? WHERE id=?',
      v.name, v.shots, v.countdown, v.retention, v.lang, v.subject, v.body, v.boothGallery, v.torch, v.zoom, v.startsAt, v.endsAt, v.qrShare, v.theme, v.ownerEmail, v.backup, v.moderate, v.askName, v.makeStrip, v.makeGif, v.lookFilter, v.lookFrame, v.lookStamp, v.guestbook, v.voting, params.id,
    );
    run('UPDATE events SET album_own_only = ? WHERE id = ?', v.albumOwnOnly, params.id);
    setChallenges(params.id, v.challenges);
    for (const bo of rows('SELECT code FROM booths WHERE event_id = ?', params.id)) hub.publish(`c:${bo.code}`, 'settings', { torch: v.torch, zoom: v.zoom, look: { filter: v.lookFilter, frame: v.lookFrame, stamp: v.lookStamp }, title: v.name }); // live update for paired phones
    audit(db, 'admin', ip, 'event_updated', { id: params.id, name: v.name });
    U.sendJson(res, 200, eventOut(row('SELECT * FROM events WHERE id = ?', params.id)));
  });
  route('DELETE', '/api/events/:id', ADMIN, ({ res, params, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const counts = deleteEvent(db, cfg.dataDir, params.id);
    audit(db, 'admin', ip, 'event_deleted', { id: params.id, name: e.name, ...counts });
    U.sendJson(res, 200, { ok: true });
  });

  // --- archive: an event is reduced to a summary row
  const archiveOut = (a) => ({ id: a.id, name: a.name, closedAt: a.closed_at, archivedAt: a.archived_at, photoCount: a.photo_count, emailCount: a.email_count, ownerEmail: a.owner_email, logoUrl: a.logo_file ? `/event-logo/${a.logo_file}` : null });
  route('POST', '/api/events/:id/archive', ADMIN, ({ res, params, ip }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    const a = archiveEvent(db, cfg.dataDir, params.id);
    audit(db, 'admin', ip, 'event_archived', { id: a.id, name: a.name, photos: a.photo_count });
    U.sendJson(res, 200, archiveOut(a));
  });
  route('GET', '/api/archive', ADMIN, ({ res }) => U.sendJson(res, 200, { events: rows('SELECT * FROM archived_events ORDER BY archived_at DESC').map(archiveOut) }));
  route('DELETE', '/api/archive/:id', ADMIN, ({ res, params, ip }) => {
    const a = row('SELECT * FROM archived_events WHERE id = ?', params.id);
    if (!a) throw U.httpError(404, 'not_found');
    run('DELETE FROM archived_events WHERE id = ?', params.id);
    if (a.logo_file) { try { fs.unlinkSync(path.join(cfg.dataDir, 'logos', path.basename(a.logo_file))); } catch { /* already gone */ } }
    audit(db, 'admin', ip, 'archive_entry_removed', { id: a.id, name: a.name });
    U.sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/events/:id/reset-counter', ADMIN, ({ res, params, ip }) => {
    const e = row('SELECT id, press_count FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    run('UPDATE events SET press_count = 0 WHERE id = ?', params.id);
    audit(db, 'admin', ip, 'counter_reset', { id: e.id, was: e.press_count || 0 });
    U.sendJson(res, 200, { pressCount: 0 });
  });

  // --- gallery (admin)
  route('GET', '/api/events/:id/gallery', ADMIN, ({ res, params }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const sessions = rows('SELECT id, created_at, guest_name, message, challenge_id, uploaded, strip_path, gif_path FROM sessions WHERE event_id = ? ORDER BY created_at DESC LIMIT 300', params.id)
      .map((s) => ({
        id: s.id, uploaded: !!s.uploaded, guestName: s.guest_name || null, message: s.message || null, challenge: s.challenge_id ? (row('SELECT title FROM challenges WHERE id = ?', s.challenge_id) || {}).title || null : null, strip: !!s.strip_path, gif: !!s.gif_path,
        createdAt: s.created_at,
        emailsSent: row("SELECT COUNT(*) AS n FROM email_log WHERE session_id = ? AND status IN ('sent','skipped')", s.id).n,
        photos: rows('SELECT id, idx, web_bytes, orig_bytes, orig_w, orig_h, orig_path, hidden, favorite FROM photos WHERE session_id = ? AND web_path IS NOT NULL ORDER BY idx', s.id)
          .map((p) => ({ hidden: !!p.hidden, favorite: !!p.favorite, id: p.id, idx: p.idx, webBytes: p.web_bytes, origBytes: p.orig_bytes, w: p.orig_w, h: p.orig_h, hasOriginal: !!p.orig_path })),
      }))
      .filter((s) => s.photos.length);
    const videos = rows('SELECT id, uploader, bytes, mime, hidden, created_at FROM videos WHERE event_id = ? ORDER BY created_at DESC', params.id).map((v) => ({ id: v.id, uploader: v.uploader, bytes: v.bytes, mime: v.mime, hidden: !!v.hidden, createdAt: v.created_at }));
    // who uploaded what (same person written with different capitals counts once)
    const who = new Map();
    const bump = (name, key) => { const k = name.toLowerCase(); const u = who.get(k) || { name, photos: 0, videos: 0 }; u[key]++; who.set(k, u); };
    for (const r of rows('SELECT s.guest_name AS n FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.event_id = ? AND p.web_path IS NOT NULL AND s.guest_name IS NOT NULL', params.id)) bump(r.n, 'photos');
    for (const r of rows('SELECT uploader AS n FROM videos WHERE event_id = ?', params.id)) bump(r.n, 'videos');
    const uploaders = [...who.values()].sort((a, b) => a.name.localeCompare(b.name));
    U.sendJson(res, 200, { event: eventOut(e), sessions, videos, uploaders });
  });
  // Guest-safe gallery for the booth: web-sized photos only, no originals, no delete, no emails.
  route('GET', '/api/events/:id/booth-gallery', BOOTH, ({ res, params }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    if (!e.booth_gallery) throw U.httpError(403, 'gallery_disabled');
    const photos = rows('SELECT p.id AS id, s.created_at AS created_at FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.event_id = ? AND p.web_path IS NOT NULL AND p.hidden = 0 ORDER BY s.created_at DESC, p.idx LIMIT 400', params.id)
      .map((p) => ({ id: p.id, createdAt: p.created_at }));
    U.sendJson(res, 200, { event: { id: e.id, name: e.name, logoUrl: eventOut(e).logoUrl, lang: e.lang, theme: eventOut(e).theme }, photos });
  });
  // --- event report (admin only: contains email addresses). Built from the data still stored, which the
  // retention job deletes after the event's retention period (default 30 days).
  route('GET', '/api/events/:id/report', ADMIN, ({ res, params, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    audit(db, 'admin', ip, 'report_viewed', { event: e.id });
    U.sendJson(res, 200, buildReport(db, e));
  });
  route('GET', '/api/events/:id/report.csv', ADMIN, ({ res, params, query, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const type = query.get('type') === 'emails' ? 'emails' : 'photos';
    const r = buildReport(db, e);
    const body = Buffer.from(type === 'emails' ? emailsCsv(r) : photosCsv(r), 'utf8');
    const name = `report-${type}-${e.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event'}-${new Date().toISOString().slice(0, 10)}.csv`;
    audit(db, 'admin', ip, 'report_exported', { event: e.id, type });
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Length': body.length, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' });
    res.end(body);
  });
  route('GET', '/api/photos/:id/:variant', PUBLIC, ({ req, res, params, admin }) => {
    const p = row('SELECT * FROM photos WHERE id = ?', params.id);
    if (!p) throw U.httpError(404, 'not_found');
    const boothEvent = boothEventOf(req);
    const boothOk = params.variant === 'web' && boothEvent === p.event_id && row('SELECT booth_gallery FROM events WHERE id = ?', p.event_id)?.booth_gallery;
    if (!admin && !boothOk) throw U.httpError(401, 'unauthorized');
    if (params.variant === 'web') return sendFile(res, photoAbs(p.web_path));
    if (params.variant === 'original') {
      if (!p.orig_path) throw U.httpError(404, 'not_found');
      return sendFile(res, photoAbs(p.orig_path), { download: true, name: `photo-${p.event_id.slice(0, 8)}-${p.id.slice(0, 8)}.jpg` });
    }
    throw U.httpError(404, 'not_found');
  });
  route('DELETE', '/api/sessions/:id', ADMIN, ({ res, params, ip }) => {
    const s = row('SELECT event_id FROM sessions WHERE id = ?', params.id);
    if (!s) throw U.httpError(404, 'not_found');
    const photos = deleteSession(db, cfg.dataDir, params.id);
    audit(db, 'admin', ip, 'session_deleted', { session: params.id, event: s.event_id, photos });
    U.sendJson(res, 200, { ok: true });
  });

  // Public, unguessable link (used in emails when photos are too large to attach).
  route('GET', '/p/:token', PUBLIC, ({ res, params }) => {
    const p = row('SELECT web_path FROM photos WHERE token = ?', params.token);
    if (!p || !p.web_path) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(p.web_path));
  });

  // --- audit log
  route('GET', '/api/audit', ADMIN, ({ res, query }) => {
    const before = Number(query.get('before')) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(Number(query.get('limit')) || 100, 500);
    const entries = rows('SELECT * FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?', before, limit)
      .map((r) => ({ id: r.id, ts: r.ts, actor: r.actor, ip: r.ip, action: r.action, detail: r.detail ? JSON.parse(r.detail) : null }));
    U.sendJson(res, 200, { entries });
  });

  // --- booth (admin side of the relay)
  route('POST', '/api/events/:id/booth', BOOTH, async ({ req, res, params, ip }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    // Reuse an existing code (e.g. after visiting the gallery) so the paired phone stays connected.
    const wanted = U.normalizeCode(((await U.readJson(req).catch(() => ({}))) || {}).code);
    if (wanted && row('SELECT code FROM booths WHERE code = ? AND event_id = ?', wanted, params.id)) {
      run('UPDATE booths SET last_seen = ? WHERE code = ?', Date.now(), wanted);
      return U.sendJson(res, 200, { code: wanted });
    }
    let code;
    do { code = U.pairingCode(); } while (row('SELECT code FROM booths WHERE code = ?', code));
    run('INSERT INTO booths (code, event_id, created_at) VALUES (?,?,?)', code, params.id, Date.now());
    audit(db, 'admin', ip, 'booth_opened', { event: params.id });
    U.sendJson(res, 201, { code });
  });

  route('GET', '/api/booth/:code/stream', BOOTH_CODE, ({ res, params }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    run('UPDATE booths SET last_seen = ? WHERE code = ?', Date.now(), booth.code);
    hub.open(`b:${booth.code}`, res);
    Hub.send(res, 'camera', { connected: hub.count(`c:${booth.code}`) > 0 });
  });

  route('POST', '/api/booth/:code/sessions', BOOTH_CODE, async ({ req, res, params }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    const now = Date.now();
    if ((booth.starts_at && now < booth.starts_at) || (booth.ends_at && now > booth.ends_at)) throw U.httpError(403, 'event_closed');
    const id = U.uuid();
    const body = (await U.readJson(req).catch(() => ({}))) || {};
    const guestName = booth.ask_name ? String(body.guestName ?? '').trim().slice(0, 60) || null : null;
    const challengeId = body.challengeId && row('SELECT id FROM challenges WHERE id = ? AND event_id = ?', String(body.challengeId), booth.id) ? String(body.challengeId) : null;
    const shareToken = booth.qr_share ? U.token(16) : null;
    run('INSERT INTO sessions (id, event_id, created_at, token, guest_name, challenge_id) VALUES (?,?,?,?,?,?)', id, booth.id, now, shareToken, guestName, challengeId);
    run('UPDATE events SET press_count = press_count + 1 WHERE id = ?', booth.id);
    const pressCount = row('SELECT press_count FROM events WHERE id = ?', booth.id).press_count;
    U.sendJson(res, 201, { sessionId: id, shots: booth.shots, countdown: booth.countdown, pressCount, shareToken, shareUrl: shareToken && cfg.publicUrl ? `${cfg.publicUrl}/s/${shareToken}` : null });
  });

  route('POST', '/api/booth/:code/trigger', BOOTH_CODE, async ({ req, res, params }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    const b = await U.readJson(req);
    const idx = Number(b.idx);
    if (!Number.isInteger(idx) || idx < 1 || idx > booth.shots) throw U.httpError(400, 'invalid_idx');
    const s = row('SELECT id FROM sessions WHERE id = ? AND event_id = ?', String(b.sessionId), booth.id);
    if (!s) throw U.httpError(404, 'unknown_session');
    if (!hub.count(`c:${booth.code}`)) throw U.httpError(409, 'no_camera');
    run('DELETE FROM photos WHERE session_id = ? AND idx = ? AND web_path IS NULL', s.id, idx);
    const photoId = U.uuid();
    run('INSERT INTO photos (id, session_id, event_id, idx, token, created_at) VALUES (?,?,?,?,?,?)', photoId, s.id, booth.id, idx, U.token(), Date.now());
    hub.publish(`c:${booth.code}`, 'capture', { photoId, idx, shots: booth.shots });
    U.sendJson(res, 200, { photoId });
  });

  // Strip / GIF composed by the booth from the session's photos
  route('POST', '/api/booth/:code/sessions/:sid/extra', BOOTH_CODE, async (ctx) => {
    const booth = boothByCode(ctx.params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    const kind = ctx.query.get('kind');
    if (kind !== 'strip' && kind !== 'gif') throw U.httpError(400, 'invalid_variant');
    if (!(kind === 'strip' ? booth.make_strip : booth.make_gif)) throw U.httpError(403, 'not_enabled');
    const s = row('SELECT id, strip_path, gif_path FROM sessions WHERE id = ? AND event_id = ?', ctx.params.sid, booth.id);
    if (!s) throw U.httpError(404, 'unknown_session');
    const buf = await U.readBody(ctx.req, 8 * 1024 * 1024);
    if (kind === 'strip' ? !U.isJpeg(buf) : buf.subarray(0, 4).toString('latin1') !== 'GIF8') throw U.httpError(400, 'not_jpeg');
    const rel = path.join('photos', booth.id, s.id, kind === 'strip' ? 'extra-strip.jpg' : 'extra-anim.gif');
    storeJpeg(rel, buf);
    run(`UPDATE sessions SET ${kind}_path = ? WHERE id = ?`, rel, s.id);
    U.sendJson(ctx.res, 200, { ok: true });
  });
  route('GET', '/x/:token/:kind', PUBLIC, ({ res, params, ip }) => {
    if (feedLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    feedLimiter.record(ip);
    const s = row('SELECT strip_path, gif_path FROM sessions WHERE token = ?', params.token);
    const rel = s && (params.kind === 'strip' ? s.strip_path : params.kind === 'gif' ? s.gif_path : null);
    if (!rel) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(rel), { download: true, name: params.kind === 'strip' ? 'photo-strip.jpg' : 'photo-animation.gif' });
  });
  route('GET', '/api/sessions/:id/extra/:kind', ADMIN, ({ res, params }) => {
    const s = row('SELECT strip_path, gif_path FROM sessions WHERE id = ?', params.id);
    const rel = s && (params.kind === 'strip' ? s.strip_path : params.kind === 'gif' ? s.gif_path : null);
    if (!rel) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(rel), { download: true, name: params.kind === 'strip' ? 'photo-strip.jpg' : 'photo-animation.gif' });
  });
  // ---- voting: public page behind the display feed token; one vote per challenge and voter (a browser id), changeable
  const voteLimiter = limiterFor(60, 60 * 1000);
  const entriesOf = (eventId) => {
    const out = [];
    for (const c of rows('SELECT id, title FROM challenges WHERE event_id = ? ORDER BY sort', eventId)) {
      const entries = rows('SELECT s.id AS sid, s.guest_name AS name, (SELECT p.id FROM photos p WHERE p.session_id = s.id AND p.web_path IS NOT NULL AND p.hidden = 0 ORDER BY p.idx LIMIT 1) AS photo, (SELECT COUNT(*) FROM votes v WHERE v.session_id = s.id AND v.challenge_id = ?) AS votes FROM sessions s WHERE s.event_id = ? AND s.challenge_id = ? ORDER BY s.created_at', c.id, eventId, c.id).filter((x) => x.photo);
      out.push({ id: c.id, title: c.title, entries });
    }
    return out;
  };
  route('GET', '/api/vote/:token', PUBLIC, ({ res, params, query, ip }) => {
    const e = eventByFeed(ip, params.token);
    const voter = String(query.get('v') || '').slice(0, 64);
    const mine = voter ? rows('SELECT challenge_id, session_id FROM votes WHERE voter = ? AND challenge_id IN (SELECT id FROM challenges WHERE event_id = ?)', voter, e.id) : [];
    U.sendJson(res, 200, {
      event: { name: e.name, lang: e.lang, theme: eventOut(e).theme, logoUrl: e.logo_file ? `/event-logo/${e.logo_file}` : null, voting: !!e.voting },
      challenges: entriesOf(e.id).map((c) => ({ id: c.id, title: c.title, entries: c.entries.map((x) => ({ sessionId: x.sid, name: x.name, photoId: x.photo })) })),
      mine: Object.fromEntries(mine.map((m) => [m.challenge_id, m.session_id])),
    });
  });
  route('POST', '/api/vote/:token', PUBLIC, async ({ req, res, params, ip }) => {
    if (voteLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    voteLimiter.record(ip);
    const e = eventByFeed(ip, params.token);
    if (!e.voting) throw U.httpError(403, 'voting_closed');
    const b = (await U.readJson(req)) || {};
    const voter = String(b.voter || '');
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(voter)) throw U.httpError(400, 'invalid_voter');
    const s = row('SELECT id, challenge_id FROM sessions WHERE id = ? AND event_id = ? AND challenge_id IS NOT NULL', String(b.sessionId), e.id);
    if (!s) throw U.httpError(404, 'not_found');
    run('INSERT INTO votes (challenge_id, voter, session_id, created_at) VALUES (?,?,?,?) ON CONFLICT(challenge_id, voter) DO UPDATE SET session_id = excluded.session_id, created_at = excluded.created_at', s.challenge_id, voter, s.id, Date.now());
    U.sendJson(res, 200, { ok: true, challengeId: s.challenge_id, sessionId: s.id });
  });
  route('GET', '/vote/:token', page('vote.html'), null);
  route('GET', '/api/events/:id/challenge-results', ADMIN, ({ res, params }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    U.sendJson(res, 200, { challenges: entriesOf(params.id).map((c) => ({ id: c.id, title: c.title, entries: c.entries.map((x) => ({ sessionId: x.sid, name: x.name, photoId: x.photo, votes: x.votes })).sort((a, b) => b.votes - a.votes) })) });
  });
  route('POST', '/api/booth/:code/sessions/:sid/message', BOOTH_CODE, async ({ req, res, params }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    if (!booth.guestbook) throw U.httpError(403, 'not_enabled');
    if (!row('SELECT id FROM sessions WHERE id = ? AND event_id = ?', params.sid, booth.id)) throw U.httpError(404, 'unknown_session');
    const msg = String(((await U.readJson(req)) || {}).message ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    run('UPDATE sessions SET message = ? WHERE id = ?', msg || null, params.sid);
    U.sendJson(res, 200, { ok: true });
  });
  // Printable event album (open it and print to PDF from the browser): cover, then every visible photo session with name and greeting
  route('GET', '/api/events/:id/album', ADMIN, ({ res, params, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const esc = U.escapeHtml;
    const fmt = (ms) => new Date(ms).toLocaleString(e.lang === 'da' ? 'da-DK' : 'en-GB', { dateStyle: 'long', timeStyle: 'short' });
    const sessions = rows('SELECT id, created_at, guest_name, message FROM sessions WHERE event_id = ? ORDER BY created_at', e.id)
      .map((s) => ({ ...s, photos: rows('SELECT id FROM photos WHERE session_id = ? AND web_path IS NOT NULL AND hidden = 0 ORDER BY idx', s.id) }))
      .filter((s) => s.photos.length);
    const da = e.lang === 'da';
    const first = sessions[0]; const last = sessions[sessions.length - 1];
    const html = `<!doctype html><html lang="${da ? 'da' : 'en'}"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${esc(e.name)}</title>
<style>body{font-family:Georgia,serif;margin:0;color:#10264a}.cover{height:96vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;page-break-after:always}
.cover img{max-height:200px;max-width:70%}.cover h1{font-size:3rem;margin:1rem 0 .3rem}.cover p{color:#5b6b86;font-size:1.2rem}
.entry{break-inside:avoid;page-break-inside:avoid;margin:0 auto 2rem;max-width:760px;padding:0 1rem}.entry .ph{display:flex;gap:.5rem;flex-wrap:wrap}.entry .ph img{flex:1 1 30%;max-width:100%;min-width:0;max-height:300px;object-fit:cover;border-radius:4px}
.entry h2{font-size:1.1rem;margin:.2rem 0}.entry .t{color:#7a869c;font-size:.85rem}.entry blockquote{margin:.5rem 0;font-style:italic;font-size:1.15rem}
@media print{.noprint{display:none}}</style></head><body>
<p class="noprint" style="text-align:center;padding:1rem"><button onclick="print()">${da ? 'Udskriv / gem som PDF' : 'Print / save as PDF'}</button></p>
<div class="cover">${e.logo_file ? `<img src="/event-logo/${esc(e.logo_file)}" alt="">` : ''}<h1>${esc(e.name)}</h1><p>${first ? esc(fmt(first.created_at)) : ''}</p><p>${sessions.length} ${da ? 'fotosessioner' : 'photo sessions'}</p></div>
${sessions.map((s) => `<section class="entry"><h2>${esc(s.guest_name || (da ? 'En gæst' : 'A guest'))}</h2><div class="t">${esc(fmt(s.created_at))}</div>${s.message ? `<blockquote>“${esc(s.message)}”</blockquote>` : ''}<div class="ph">${s.photos.map((p) => `<img src="/api/photos/${esc(p.id)}/web" alt="">`).join('')}</div></section>`).join('')}
</body></html>`;
    audit(db, 'admin', ip, 'album_opened', { event: e.id, sessions: sessions.length, last: last ? last.created_at : null });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'" });
    res.end(html);
  });
  route('POST', '/api/booth/:code/sessions/:sid/discard', BOOTH_CODE, ({ res, params, ip }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    if (!row('SELECT id FROM sessions WHERE id = ? AND event_id = ?', params.sid, booth.id)) throw U.httpError(404, 'unknown_session');
    const photos = deleteSession(db, cfg.dataDir, params.sid);
    audit(db, 'admin', ip, 'session_discarded', { session: params.sid, event: booth.id, photos });
    U.sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/booth/:code/email', BOOTH_CODE, async ({ req, res, params, ip }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    const b = await U.readJson(req);
    const to = String(b.email ?? '').trim();
    if (!EMAIL_RE.test(to) || to.length > 254) throw U.httpError(400, 'invalid_email');
    if (b.consent !== true) throw U.httpError(400, 'consent_required');
    const s = row('SELECT id FROM sessions WHERE id = ? AND event_id = ?', String(b.sessionId), booth.id);
    if (!s) throw U.httpError(404, 'unknown_session');
    if (mailLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    if (row("SELECT COUNT(*) AS n FROM email_log WHERE session_id = ? AND status IN ('sent','skipped')", s.id).n >= 3) {
      throw U.httpError(429, 'mail_limit_session');
    }
    if (!row('SELECT 1 FROM photos WHERE session_id = ? AND web_path IS NOT NULL', s.id)) throw U.httpError(409, 'no_photos');
    mailLimiter.record(ip);
    const r = await deliverMail({ ev: booth, sessionId: s.id, to, lang: b.lang === 'da' ? 'da' : booth.lang, ip, actor: 'guest' });
    const status = r.status;
    if (status === 'failed') throw U.httpError(424, 'mail_failed');
    U.sendJson(res, 200, { ok: true, status });
  });

  // Removes the recipient address and the API key from text that is logged or shown.
  const scrub = (text, to) => {
    let out = String(text);
    if (to) out = out.split(to).join('[email]');
    if (cfg.brevoApiKey) out = out.split(cfg.brevoApiKey).join('[key]');
    return out;
  };

  // --- email diagnostics (admin): shows whether Brevo is configured and sends a test mail
  route('GET', '/api/mail/status', ADMIN, ({ res }) => {
    U.sendJson(res, 200, {
      configured: !!(cfg.brevoApiKey && cfg.mailFromEmail),
      from: cfg.mailFromEmail || null,
      fromName: cfg.mailFromName,
      publicUrlSet: !!cfg.publicUrl,
    });
  });
  route('POST', '/api/mail/test', ADMIN, async ({ req, res, ip }) => {
    const to = String((await U.readJson(req)).to ?? '').trim();
    if (!EMAIL_RE.test(to) || to.length > 254) throw U.httpError(400, 'invalid_email');
    if (mailLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    mailLimiter.record(ip);
    try {
      const r = await sendMail(cfg, {
        to,
        subject: 'Photobooth test email',
        text: 'This is a test email from your Photobooth server. Email sending works.',
        html: '<p>This is a test email from your Photobooth server. Email sending works.</p>',
      });
      audit(db, 'admin', ip, 'mail_test', { status: r.status });
      U.sendJson(res, 200, { ok: true, status: r.status });
    } catch (err) {
      const detail = scrub(err.message, to).slice(0, 400);
      console.error('[mail] test failed:', detail);
      audit(db, 'admin', ip, 'mail_test', { status: 'failed', error: detail });
      U.sendJson(res, 424, { error: 'mail_failed', detail });
    }
  });

  // --- admin: send the photos again (only to an address that already received them)
  route('POST', '/api/sessions/:id/resend', ADMIN, async ({ req, res, params, ip }) => {
    const s = row('SELECT id, event_id FROM sessions WHERE id = ?', params.id);
    if (!s) throw U.httpError(404, 'not_found');
    const to = String((await U.readJson(req)).to ?? '').trim();
    if (!row("SELECT 1 FROM email_log WHERE session_id = ? AND lower(to_email) = lower(?) AND status = 'sent'", s.id, to)) throw U.httpError(403, 'recipient_not_allowed');
    if (mailLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    mailLimiter.record(ip);
    const ev = row('SELECT * FROM events WHERE id = ?', s.event_id);
    const r = await deliverMail({ ev, sessionId: s.id, to, lang: ev.lang, ip, actor: 'admin' });
    if (r.status === 'failed') { U.sendJson(res, 424, { error: 'mail_failed', detail: r.error }); return; }
    U.sendJson(res, 200, { ok: true, status: r.status });
  });

  // --- admin: download all photos of an event as one ZIP (originals where available)
  // Pre-loading: the admin uploads photos in the browser; each becomes its own session without share link or counter.
  route('POST', '/api/events/:id/uploads', ADMIN, ({ res, params }) => {
    if (!row('SELECT id FROM events WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    const sid = U.uuid(); const photoId = U.uuid(); const now = Date.now();
    run('INSERT INTO sessions (id, event_id, created_at, uploaded) VALUES (?,?,?,1)', sid, params.id, now);
    run('INSERT INTO photos (id, session_id, event_id, idx, token, created_at) VALUES (?,?,?,?,?,?)', photoId, sid, params.id, 1, U.token(), now);
    U.sendJson(res, 200, { sessionId: sid, photoId });
  });
  route('POST', '/api/events/:id/uploads/:photo', ADMIN, async (ctx) => {
    const variant = ctx.query.get('variant');
    if (variant !== 'web' && variant !== 'orig') throw U.httpError(400, 'invalid_variant');
    const p = row('SELECT p.* FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.id = ? AND p.event_id = ? AND s.uploaded = 1', ctx.params.photo, ctx.params.id);
    if (!p) throw U.httpError(404, 'unknown_photo');
    if ((variant === 'web' && p.web_path) || (variant === 'orig' && p.orig_path)) throw U.httpError(409, 'already_uploaded');
    const buf = await U.readBody(ctx.req, variant === 'web' ? cfg.maxWebBytes : cfg.maxOriginalBytes);
    if (!U.isJpeg(buf)) throw U.httpError(400, 'not_jpeg');
    const rel = path.join('photos', p.event_id, p.session_id, `${p.id}-${variant}.jpg`);
    storeJpeg(rel, stripGps(buf));
    if (variant === 'web') run('UPDATE photos SET web_path = ?, web_bytes = ? WHERE id = ?', rel, buf.length, p.id);
    else {
      const dim = (k) => { const n = parseInt(ctx.query.get(k), 10); return Number.isFinite(n) && n > 0 && n < 100000 ? n : null; };
      run('UPDATE photos SET orig_path = ?, orig_bytes = ?, orig_w = ?, orig_h = ? WHERE id = ?', rel, buf.length, dim('w'), dim('h'), p.id);
    }
    if (variant === 'web') audit(db, 'admin', ctx.ip, 'photo_uploaded', { event: p.event_id, photo: p.id });
    U.sendJson(ctx.res, 200, { ok: true });
  });
  route('PUT', '/api/photos/:id/flags', ADMIN, async ({ req, res, params, ip }) => {
    const p = row('SELECT id, hidden, favorite FROM photos WHERE id = ?', params.id);
    if (!p) throw U.httpError(404, 'not_found');
    const b = (await U.readJson(req)) || {};
    const hidden = b.hidden === undefined ? p.hidden : (b.hidden ? 1 : 0);
    const favorite = b.favorite === undefined ? p.favorite : (b.favorite ? 1 : 0);
    run('UPDATE photos SET hidden = ?, favorite = ? WHERE id = ?', hidden, favorite, p.id);
    if (hidden !== p.hidden) audit(db, 'admin', ip, hidden ? 'photo_hidden' : 'photo_shown', { photo: p.id });
    U.sendJson(res, 200, { hidden: !!hidden, favorite: !!favorite });
  });
  async function zipSession(res, sessionId, label) {
    const rowsP = rows('SELECT idx, web_path, orig_path FROM photos WHERE session_id = ? AND web_path IS NOT NULL ORDER BY idx', sessionId);
    const entries = rowsP.map((p) => { let abs; try { abs = photoAbs(p.orig_path || p.web_path); fs.statSync(abs); } catch { return null; } return { name: `photo-${p.idx}.jpg`, abs, mtime: Date.now() }; }).filter(Boolean);
    const ex = row('SELECT strip_path, gif_path FROM sessions WHERE id = ?', sessionId) || {};
    for (const [rel, nm] of [[ex.strip_path, 'photo-strip.jpg'], [ex.gif_path, 'photo-animation.gif']]) { if (!rel) continue; try { const abs = photoAbs(rel); fs.statSync(abs); entries.push({ name: nm, abs, mtime: Date.now() }); } catch { /* missing */ } }
    if (!entries.length) throw U.httpError(404, 'no_photos');
    if (!fits(entries)) throw U.httpError(413, 'zip_too_large');
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${label}.zip"`, 'Cache-Control': 'private, no-store' });
    await streamZip(res, entries);
  }
  route('GET', '/api/sessions/:id/photos.zip', ADMIN, async ({ res, params }) => {
    if (!row('SELECT id FROM sessions WHERE id = ?', params.id)) throw U.httpError(404, 'not_found');
    await zipSession(res, params.id, `session-${params.id.slice(0, 8)}`);
  });
  route('GET', '/api/s/:token/photos.zip', PUBLIC, async ({ res, params, ip }) => {
    if (feedLimiter.blocked(ip)) throw U.httpError(429, 'too_many_attempts');
    feedLimiter.record(ip);
    const s = row('SELECT id FROM sessions WHERE token = ?', params.token);
    if (!s) throw U.httpError(404, 'not_found');
    await zipSession(res, s.id, `photos-${s.id.slice(0, 8)}`);
  });
  route('GET', '/api/events/:id/photos.zip', ADMIN, async ({ res, params, ip }) => {
    const e = row('SELECT * FROM events WHERE id = ?', params.id);
    if (!e) throw U.httpError(404, 'not_found');
    const pad = (n) => String(n).padStart(2, '0');
    const entries = rows('SELECT id, session_id, idx, created_at, web_path, orig_path FROM photos WHERE event_id = ? AND web_path IS NOT NULL ORDER BY created_at, idx', e.id)
      .map((p) => {
        const d = new Date(p.created_at);
        let abs; try { abs = photoAbs(p.orig_path || p.web_path); fs.statSync(abs); } catch { return null; }
        return { name: `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${p.session_id.slice(0, 6)}_${p.idx}.jpg`, abs, mtime: p.created_at };
      }).filter(Boolean);
    if (!entries.length) throw U.httpError(404, 'no_photos');
    if (!fits(entries)) throw U.httpError(413, 'zip_too_large');
    const fname = `photos-${e.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event'}-${new Date().toISOString().slice(0, 10)}.zip`;
    audit(db, 'admin', ip, 'photos_zip_downloaded', { event: e.id, photos: entries.length });
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${fname}"`, 'Cache-Control': 'private, no-store' });
    await streamZip(res, entries);
  });

  // --- admin: privacy requests. Find / delete everything tied to one email address.
  route('POST', '/api/privacy/search', ADMIN, async ({ req, res, ip }) => {
    const email = String((await U.readJson(req)).email ?? '').trim();
    if (!EMAIL_RE.test(email)) throw U.httpError(400, 'invalid_email');
    U.sendJson(res, 200, privacyScan(email));
  });
  route('POST', '/api/privacy/delete', ADMIN, async ({ req, res, ip }) => {
    const email = String((await U.readJson(req)).email ?? '').trim();
    if (!EMAIL_RE.test(email)) throw U.httpError(400, 'invalid_email');
    const found = privacyScan(email);
    let photos = 0;
    for (const sid of found.sessionIds) photos += deleteSession(db, cfg.dataDir, sid);
    run('DELETE FROM email_log WHERE lower(to_email) = lower(?)', email);
    audit(db, 'admin', ip, 'privacy_delete', { sessions: found.sessions, photos }); // no address in the log
    U.sendJson(res, 200, { ok: true, sessions: found.sessions, photos });
  });
  function privacyScan(email) {
    const sessionIds = rows('SELECT DISTINCT session_id FROM email_log WHERE lower(to_email) = lower(?) AND session_id IS NOT NULL', email).map((r) => r.session_id);
    const photos = sessionIds.reduce((n, id) => n + row('SELECT COUNT(*) AS n FROM photos WHERE session_id = ?', id).n, 0);
    const mails = row('SELECT COUNT(*) AS n FROM email_log WHERE lower(to_email) = lower(?)', email).n;
    const events = [...new Set(sessionIds.map((id) => row('SELECT e.name AS name FROM sessions s JOIN events e ON e.id = s.event_id WHERE s.id = ?', id)?.name).filter(Boolean))];
    return { sessions: sessionIds.length, photos, mails, events, sessionIds };
  }

  // --- admin: disk space, stored photos, database backup
  route('GET', '/api/system', ADMIN, ({ res }) => {
    let disk = null;
    try { const st = fs.statfsSync(cfg.dataDir); disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } catch { /* not supported */ }
    const agg = row('SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(orig_bytes,0) + COALESCE(web_bytes,0)),0) AS bytes FROM photos WHERE web_path IS NOT NULL');
    let dbBytes = 0; try { dbBytes = fs.statSync(path.join(cfg.dataDir, 'photobooth.db')).size; } catch { /* ignore */ }
    U.sendJson(res, 200, { disk, photos: agg.n, photoBytes: agg.bytes, dbBytes, retentionDays: cfg.retentionDays });
  });
  route('GET', '/api/backup/db', ADMIN, ({ res, ip }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbbak-'));
    const file = path.join(dir, 'photobooth.sqlite');
    db.exec(`VACUUM INTO '${file}'`);
    audit(db, 'admin', ip, 'db_backup_downloaded');
    const size = fs.statSync(file).size;
    res.writeHead(200, { 'Content-Type': 'application/vnd.sqlite3', 'Content-Length': size, 'Content-Disposition': `attachment; filename="photobooth-${new Date().toISOString().slice(0, 10)}.sqlite"`, 'Cache-Control': 'private, no-store' });
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    res.on('close', () => fs.rmSync(dir, { recursive: true, force: true }));
  });

  // --- admin: are SPF / DKIM / DMARC set up for the sender domain? (informational)
  // --- Jottacloud backup (nightly, see src/backup.js)
  // --- operations dashboard: one page that says whether camera, display, disk, mail, backup and database are fine
  route('GET', '/api/health', ADMIN, ({ res }) => {
    const now = Date.now();
    const day = now - 86400000;
    let disk = null;
    try { const st = fs.statfsSync(cfg.dataDir); disk = { total: st.blocks * st.bsize, free: st.bfree * st.bsize }; } catch { /* not supported */ }
    let integrity = 'unknown';
    try { integrity = db.prepare('PRAGMA quick_check').get().quick_check; } catch (ex) { integrity = String(ex.message || ex); }
    let dbSize = 0; try { dbSize = fs.statSync(path.join(cfg.dataDir, 'photobooth.db')).size; } catch { /* ignore */ }
    const booths = rows('SELECT b.code AS code, b.last_seen AS last_seen, e.id AS event_id, e.name AS name FROM booths b JOIN events e ON e.id = b.event_id ORDER BY COALESCE(b.last_seen, b.created_at) DESC')
      .map((b) => ({ battery: (camStats.get(b.code) || {}).battery || null, previewAgeMs: camStats.get(b.code) && camStats.get(b.code).last ? Date.now() - camStats.get(b.code).last : null, fps: camStats.get(b.code) ? Math.round(camStats.get(b.code).stamps.filter((x) => Date.now() - x < 10000).length / 10 * 10) / 10 : 0, code: b.code, eventId: b.event_id, event: b.name, displayOnline: hub.count(`b:${b.code}`) > 0, cameraOnline: hub.count(`c:${b.code}`) > 0, lastSeen: b.last_seen || null }));
    let backupLast = null; try { backupLast = JSON.parse(backup.getSetting(db, 'backup_last') || 'null'); } catch { /* ignore */ }
    let dbLast = null; try { dbLast = JSON.parse(backup.getSetting(db, 'dbbackup_last') || 'null'); } catch { /* ignore */ }
    const mail = {
      configured: !!cfg.brevoApiKey,
      sent24h: row("SELECT COUNT(*) AS n FROM email_log WHERE status = 'sent' AND created_at > ?", day).n,
      failed24h: row("SELECT COUNT(*) AS n FROM email_log WHERE status = 'failed' AND created_at > ?", day).n,
      lastError: (row("SELECT error, created_at FROM email_log WHERE status = 'failed' ORDER BY id DESC LIMIT 1") || null),
    };
    const errors = rows("SELECT ts AS at, action, detail FROM audit_log WHERE action LIKE '%failed%' OR action LIKE '%error%' ORDER BY id DESC LIMIT 10").map((r) => ({ at: r.at, action: r.action, detail: r.detail }));
    U.sendJson(res, 200, {
      version: cfg.version, node: process.version, uptime: Math.round(process.uptime()),
      disk, db: { integrity, size: dbSize },
      memory: { rss: process.memoryUsage().rss, free: os.freemem(), total: os.totalmem() }, load: os.loadavg(),
      booths, mail,
      backup: { configured: !!cfg.rcloneUrl, weakPassword: !!cfg.rcloneUrl && cfg.rclonePass === 'change-me-backup', last: backupLast, dbLast },
      activity: {
        sessionsToday: row('SELECT COUNT(*) AS n FROM sessions WHERE created_at > ?', day).n,
        photosToday: row('SELECT COUNT(*) AS n FROM photos WHERE web_path IS NOT NULL AND created_at > ?', day).n,
        pendingSlots: row('SELECT COUNT(*) AS n FROM photos WHERE web_path IS NULL AND created_at > ?', now - 600000).n,
        hidden: row('SELECT COUNT(*) AS n FROM photos WHERE hidden = 1').n,
      },
      errors,
    });
  });
  route('GET', '/health', adminPage('health.html'), null);
  // Camera test before an event: asks the paired phone for one real photo, times it, then throws the test photo away.
  route('POST', '/api/booths/:code/test', ADMIN, async ({ res, params, ip }) => {
    const booth = boothByCode(params.code);
    if (!booth) throw U.httpError(404, 'unknown_code');
    if (!hub.count(`c:${booth.code}`)) throw U.httpError(409, 'no_camera');
    const sid = U.uuid(); const photoId = U.uuid();
    run('INSERT INTO sessions (id, event_id, created_at) VALUES (?,?,?)', sid, booth.id, Date.now());
    run('INSERT INTO photos (id, session_id, event_id, idx, token, created_at, hidden) VALUES (?,?,?,?,?,?,1)', photoId, sid, booth.id, 1, U.token(), Date.now());
    const t0 = Date.now();
    const got = new Promise((resolve) => { testWaiters.set(photoId, resolve); setTimeout(() => resolve(null), 15000); });
    hub.publish(`c:${booth.code}`, 'capture', { photoId, idx: 1, shots: 1 });
    const bytes = await got;
    testWaiters.delete(photoId);
    const ms = Date.now() - t0;
    deleteSession(db, cfg.dataDir, sid);
    audit(db, 'admin', ip, 'camera_test', { code: booth.code, ok: !!bytes, ms });
    U.sendJson(res, 200, { ok: !!bytes, ms, bytes: bytes || 0 });
  });

  route('POST', '/api/backup/restore-test', ADMIN, async ({ res }) => {
    if (!cfg.rcloneUrl || !cfg.rcloneDbRemote) throw U.httpError(400, 'not_configured');
    U.sendJson(res, 200, await backup.restoreTest({ db, cfg }));
  });
  route('GET', '/api/backup/status', ADMIN, ({ res }) => {
    let last = null; try { last = JSON.parse(backup.getSetting(db, 'backup_last') || 'null'); } catch { /* ignore */ }
    let dbLast = null; try { dbLast = JSON.parse(backup.getSetting(db, 'dbbackup_last') || 'null'); } catch { /* ignore */ }
    U.sendJson(res, 200, { configured: !!cfg.rcloneUrl, weakPassword: cfg.rclonePass === 'change-me-backup', remote: cfg.rcloneRemote, time: cfg.backupTime, running: backup.isRunning(), last, db: { restore: (() => { try { return JSON.parse(backup.getSetting(db, 'restore_test_last') || 'null'); } catch { return null; } })(), remote: cfg.rcloneDbRemote, keep: cfg.dbBackupKeep, running: backup.isDbRunning(), last: dbLast } });
  });
  route('POST', '/api/backup/run', ADMIN, ({ res, ip }) => {
    if (!cfg.rcloneUrl) throw U.httpError(409, 'backup_not_configured');
    if (backup.isRunning()) throw U.httpError(409, 'backup_running');
    audit(db, 'admin', ip, 'backup_started_manually');
    backup.runBackup({ db, cfg }).catch((err) => console.error('[backup]', err));
    U.sendJson(res, 202, { started: true });
  });
  route('POST', '/api/backup/db/run', ADMIN, ({ res, ip }) => {
    if (!cfg.rcloneUrl || !cfg.rcloneDbRemote) throw U.httpError(409, 'backup_not_configured');
    if (backup.isDbRunning()) throw U.httpError(409, 'backup_running');
    audit(db, 'admin', ip, 'db_backup_started_manually');
    backup.runDbBackup({ db, cfg }).catch((err) => console.error('[backup]', err));
    U.sendJson(res, 202, { started: true });
  });
  route('GET', '/api/mail/dns', ADMIN, async ({ res }) => {
    const domain = String(cfg.mailFromEmail || '').split('@')[1] || '';
    if (!domain) return U.sendJson(res, 200, { domain: null });
    // Ask public resolvers (the same view the receiving mail servers have) and fall back to the container's own DNS,
    // which on a home network may be filtered or cache old answers. A lookup that errors is not the same as "no record".
    const resolvers = cfg.dnsResolver ? [cfg.dnsResolver] : [];
    if (!resolvers.length) {
      for (const ip of ['1.1.1.1', '8.8.8.8']) { const r = new dnsp.Resolver({ timeout: 3000, tries: 1 }); r.setServers([ip]); resolvers.push(r); }
      resolvers.push(dnsp);
    }
    const lookup = async (fn, ok) => {
      for (const r of resolvers) { try { const v = await fn(r); if (ok(v)) return v; } catch { /* try the next resolver */ } }
      return [];
    };
    const txt = (name) => lookup(async (r) => (await r.resolveTxt(name)).map((a) => a.join('')), (v) => v.length > 0);
    const cname = (name) => lookup((r) => r.resolveCname(name), (v) => v.length > 0);
    const spf = (await txt(domain)).filter((v) => v.toLowerCase().startsWith('v=spf1'));
    const dmarc = (await txt(`_dmarc.${domain}`)).filter((v) => v.toLowerCase().startsWith('v=dmarc1'));
    let dkim = null;
    for (const sel of ['brevo1', 'brevo2']) if ((await cname(`${sel}._domainkey.${domain}`)).length) { dkim = sel; break; }
    if (!dkim && (await txt(`mail._domainkey.${domain}`)).some((v) => /v=dkim1/i.test(v))) dkim = 'mail';
    U.sendJson(res, 200, {
      domain,
      spf: { found: spf.length > 0, brevo: spf.some((v) => /brevo|sendinblue/i.test(v)) },
      dmarc: { found: dmarc.length > 0 },
      dkim: { found: !!dkim, selector: dkim },
    });
  });

  // --- public share page for one session (only when the event has QR sharing on; unguessable token)
  route('GET', '/s/:token', page('session.html'), null);
  route('GET', '/live/:token', page('live.html'), null); // TV display: slideshow or mosaic, secret address = the display feed token
  route('GET', '/api/s/:token', PUBLIC, ({ res, params }) => {
    const s = row('SELECT s.id AS id, s.strip_path AS strip_path, s.gif_path AS gif_path, s.created_at AS created_at, e.name AS name, e.lang AS lang, e.logo_file AS logo_file, e.theme AS theme, e.retention_days AS retention_days FROM sessions s JOIN events e ON e.id = s.event_id WHERE s.token = ?', params.token);
    if (!s) throw U.httpError(404, 'not_found');
    const photos = rows('SELECT idx, token, orig_path FROM photos WHERE session_id = ? AND web_path IS NOT NULL ORDER BY idx', s.id).map((p) => ({ idx: p.idx, token: p.token, hasOriginal: !!p.orig_path }));
    U.sendJson(res, 200, { extras: { strip: !!s.strip_path, gif: !!s.gif_path }, event: { name: s.name, lang: s.lang, logoUrl: s.logo_file ? `/event-logo/${s.logo_file}` : null, theme: Themes.ids.includes(s.theme) ? s.theme : 'default' }, photos, expiresAt: s.created_at + s.retention_days * 86400000 });
  });
  route('GET', '/o/:token', PUBLIC, ({ res, params }) => {
    const p = row('SELECT p.orig_path AS orig_path, p.id AS id FROM photos p JOIN sessions s ON s.id = p.session_id WHERE p.token = ? AND s.token IS NOT NULL', params.token);
    if (!p || !p.orig_path) throw U.httpError(404, 'not_found');
    sendFile(res, photoAbs(p.orig_path), { download: true, name: `photo-${p.id.slice(0, 8)}.jpg` });
  });

  // --- camera (phone side of the relay; authenticated by the pairing code)
  // A paired phone owns the booth: another phone cannot take over while the owner is connected or was seen
  // in the last LOCK_GRACE_MS. The owner is identified by a random id that its browser keeps (not secret
  // from the phone, never shown on the booth), so the same phone can always reconnect.
  const owners = new Map(); // booth code -> { cid, seen }
  const camStats = new Map(); // booth code -> { battery, last, stamps[] } for the health page
  const testWaiters = new Map(); // photo id -> resolve (camera test)
  const LOCK_GRACE_MS = 120000;
  const cidOf = (v) => { const s = String(v ?? ''); return /^[A-Za-z0-9_-]{8,64}$/.test(s) ? s : null; };
  // A page loaded from an older cached script sends no client id: derive a stable one from IP + browser
  // instead of refusing it (which looked like "Unknown code" on the phone).
  const clientId = (ctx, given) => cidOf(given)
    || `legacy-${crypto.createHash('sha256').update(`${ctx.ip}|${ctx.req.headers['user-agent'] || ''}`).digest('hex').slice(0, 24)}`;

  // Lets the phone tell a genuinely unknown code (404) from a passing network or proxy error.
  route('GET', '/api/camera/:code/check', PUBLIC, (ctx) => {
    requireBooth(ctx);
    U.sendJson(ctx.res, 200, { ok: true });
  });

  route('GET', '/api/camera/:code/stream', PUBLIC, (ctx) => {
    const booth = requireBooth(ctx);
    const key = `c:${booth.code}`;
    const cid = clientId(ctx, ctx.query.get('cid'));
    const owner = owners.get(booth.code);
    if (owner && owner.cid !== cid && (hub.count(key) > 0 || Date.now() - owner.seen < LOCK_GRACE_MS)) {
      ctx.res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
      console.warn(`[camera] pairing refused for ${booth.code} (owned by another phone)`);
      Hub.send(ctx.res, 'locked', {});
      audit(db, 'guest', ctx.ip, 'camera_pair_refused', { event: booth.id });
      return ctx.res.end();
    }
    run('UPDATE booths SET last_seen = ? WHERE code = ?', Date.now(), booth.code);
    owners.set(booth.code, { cid, seen: Date.now() });
    hub.closeAll(key, 'replaced'); // the same phone reconnecting replaces its stale connection
    hub.open(key, ctx.res, () => {
      const o = owners.get(booth.code);
      if (o && o.cid === cid) o.seen = Date.now();
      if (!hub.count(key)) hub.publish(`b:${booth.code}`, 'camera', { connected: false });
    });
    Hub.send(ctx.res, 'hello', { event: { name: booth.name, shots: booth.shots, lang: booth.lang }, settings: { torch: booth.torch_mode, zoom: booth.zoom, look: lookOf(booth), title: booth.name } });
    hub.publish(`b:${booth.code}`, 'camera', { connected: true });
  });

  route('POST', '/api/camera/:code/preview', PUBLIC, async (ctx) => {
    const booth = requireBooth(ctx);
    const owner = owners.get(booth.code);
    if (!owner || owner.cid !== clientId(ctx, ctx.req.headers['x-client'])) throw U.httpError(409, 'camera_locked');
    owner.seen = Date.now();
    const buf = await U.readBody(ctx.req, cfg.maxPreviewBytes);
    if (!U.isJpeg(buf)) throw U.httpError(400, 'not_jpeg');
    const bm = /^(\d{1,3});([01])$/.exec(String(ctx.req.headers['x-battery'] || ''));
    const battery = bm && Number(bm[1]) <= 100 ? { level: Number(bm[1]), charging: bm[2] === '1' } : undefined;
    { const now = Date.now(); const st = camStats.get(booth.code) || { stamps: [] }; st.last = now; if (battery) st.battery = battery; st.stamps.push(now); st.stamps = st.stamps.filter((x) => now - x < 10000); camStats.set(booth.code, st); }
    const watching = hub.publish(`b:${booth.code}`, 'preview', { img: buf.toString('base64'), battery }) > 0;
    U.sendJson(ctx.res, 200, { watching });
  });

  route('POST', '/api/camera/:code/photo', PUBLIC, async (ctx) => {
    const booth = requireBooth(ctx);
    const variant = ctx.query.get('variant');
    if (variant !== 'web' && variant !== 'orig') throw U.httpError(400, 'invalid_variant');
    const p = row('SELECT * FROM photos WHERE id = ? AND event_id = ?', String(ctx.query.get('photo')), booth.id);
    if (!p) throw U.httpError(404, 'unknown_photo'); // only slots issued by the booth can be filled
    if ((variant === 'web' && p.web_path) || (variant === 'orig' && p.orig_path)) throw U.httpError(409, 'already_uploaded');
    const buf = await U.readBody(ctx.req, variant === 'web' ? cfg.maxWebBytes : cfg.maxOriginalBytes);
    if (!U.isJpeg(buf)) throw U.httpError(400, 'not_jpeg');
    const rel = path.join('photos', booth.id, p.session_id, `${p.id}-${variant}.jpg`);
    storeJpeg(rel, stripGps(buf)); // the originals can be downloaded by guests and mirrored: no GPS position in them
    if (variant === 'web') {
      run('UPDATE photos SET web_path = ?, web_bytes = ?, hidden = ? WHERE id = ?', rel, buf.length, booth.moderate ? 1 : 0, p.id);
      if (testWaiters.has(p.id)) testWaiters.get(p.id)(buf.length);
      hub.publish(`b:${booth.code}`, 'photo', { photoId: p.id, idx: p.idx, token: p.token });
    } else {
      const dim = (k) => { const n = parseInt(ctx.query.get(k), 10); return Number.isFinite(n) && n > 0 && n < 100000 ? n : null; };
      run('UPDATE photos SET orig_path = ?, orig_bytes = ?, orig_w = ?, orig_h = ? WHERE id = ?', rel, buf.length, dim('w'), dim('h'), p.id);
      hub.publish(`b:${booth.code}`, 'original', { photoId: p.id, idx: p.idx });
    }
    U.sendJson(ctx.res, 200, { ok: true });
  });

  // ---------------------------------------------------------------- dispatcher
  const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

  async function handle(req, res) {
    const ip = U.clientIp(req);
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CSP);
    try {
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      let matched = null;
      let pathMatched = false;
      for (const r of routes) {
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        pathMatched = true;
        if (r.method !== method) continue;
        const params = {};
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
        matched = { r, params };
        break;
      }
      if (!matched) throw U.httpError(pathMatched ? 405 : 404, pathMatched ? 'method_not_allowed' : 'not_found');
      const { r, params } = matched;

      if (method !== 'GET' && !sameOrigin(req)) throw U.httpError(403, 'bad_origin');
      const admin = isAdmin(req);
      if (admin && r.opts.auth === 'admin') touchAdminSession(admin);
      const boothEvent = boothEventOf(req);
      let allowed = true;
      if (r.opts.auth === 'admin') allowed = admin;
      else if (r.opts.auth === 'booth') allowed = admin || (!!boothEvent && boothEvent === r.opts.ev(params));
      if (!allowed) {
        if (r.opts.page) {
          res.writeHead(302, { Location: `/login?next=${encodeURIComponent(url.pathname)}` });
          return res.end();
        }
        throw U.httpError(401, 'unauthorized');
      }
      if (r.opts.page) {
        // The version in every asset URL means a new release is never served from an old cached copy
        // (browser, phone or Cloudflare cache) - old scripts talking to a new server broke pairing before.
        const html = fs.readFileSync(path.join(PUBLIC_DIR, 'pages', r.opts.page), 'utf8').replaceAll('__V__', encodeURIComponent(cfg.version));
        const headers = { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' };
        if (r.opts.enter) {
          // Opening the booth turns this browser into a kiosk: it gets a booth-only token and the admin
          // login is dropped, so guests at the touchscreen cannot reach the admin pages.
          const eventId = r.opts.ev(params);
          if (!row('SELECT id FROM events WHERE id = ?', eventId)) throw U.httpError(404, 'not_found');
          const cookies = [auth.boothCookieHeader(auth.issueBooth(eventId), isHttps(req))];
          if (admin) {
            endAdminSession(admin, 'booth');
            cookies.push(auth.cookieHeader('', isHttps(req)));
            audit(db, 'admin', ip, 'booth_mode_entered', { event: eventId });
          }
          headers['Set-Cookie'] = cookies;
        }
        res.writeHead(200, headers);
        return res.end(html);
      }
      await r.handler({ req, res, params, query: url.searchParams, ip, admin });
    } catch (err) {
      if (res.headersSent) { res.end(); return; }
      const status = err.status || 500;
      if (status >= 500) console.error('[error]', req.method, req.url, err);
      U.sendJson(res, status, { error: err.status ? err.code : 'internal_error' });
    }
  }

  const server = http.createServer(handle);
  server.keepAliveTimeout = 65000;

  const touchBooths = () => {
    for (const k of hub.channels.keys()) if (/^[bc]:/.test(k)) run('UPDATE booths SET last_seen = ? WHERE code = ?', Date.now(), k.slice(2));
  };
  const purge = () => {
    try { touchBooths(); return purgeExpired({ db, dataDir: cfg.dataDir }); } catch (err) { console.error('[purge]', err); return null; }
  };
  const purgeTimer = setInterval(() => {
    purge();
    for (const code of owners.keys()) if (!row('SELECT code FROM booths WHERE code = ?', code)) owners.delete(code);
  }, 60 * 60 * 1000);
  purgeTimer.unref();

  let stopScheduler = () => {};
  return {
    cfg, db, server, hub, purge,
    listen(port = cfg.port) {
      purge();
      stopScheduler = backup.startScheduler({ db, cfg });
      return new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));
    },
    close() {
      clearInterval(purgeTimer);
      stopScheduler();
      hub.shutdown();
      return new Promise((resolve) => {
        server.close(() => { db.close(); resolve(); });
        server.closeAllConnections?.();
      });
    },
  };
}

if (require.main === module) {
  const app = createApp();
  app.listen().then((port) => {
    console.log(`Photobooth v${app.cfg.version} (${app.cfg.gitSha}) listening on :${port}, data in ${app.cfg.dataDir}`);
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = { createApp };
