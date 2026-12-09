'use strict';

const crypto = require('node:crypto');

const DAY = 24 * 3600 * 1000;

const uuid = () => crypto.randomUUID();
const token = (bytes = 18) => crypto.randomBytes(bytes).toString('base64url');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
function pairingCode(len = 6) {
  const b = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
}
function normalizeCode(raw) {
  const c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{6}$/.test(c) ? c : null;
}

function httpError(status, code) {
  const e = new Error(code);
  e.status = status;
  e.code = code;
  return e;
}

// Behind Cloudflare the real client IP is in CF-Connecting-IP. These headers can be
// spoofed if the container port is reachable directly, so they are only used for
// rate limiting and the audit log, never for authorisation.
// Proxy headers (Cloudflare Tunnel / reverse proxy) are only believed when the TCP peer is a private or
// loopback address, so a request that reaches the app directly cannot fake its IP to dodge rate limits.
function isPrivateAddr(a) {
  const s = String(a || '').replace(/^::ffff:/, '');
  return s === '::1' || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s) || /^f[cd][0-9a-f]{2}:/i.test(s) || /^fe80:/i.test(s);
}

function clientIp(req) {
  if (!isPrivateAddr(req.socket.remoteAddress)) return req.socket.remoteAddress || '';
  const cf = req.headers['cf-connecting-ip'];
  if (cf) return String(cf).trim();
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    let size = 0;
    let tooBig = declared > limit;
    const chunks = [];
    req.on('data', (c) => {
      if (tooBig) return; // keep draining so the 413 can still be delivered
      size += c.length;
      if (size > limit) { tooBig = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => (tooBig ? reject(httpError(413, 'too_large')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

async function readJson(req, limit = 64 * 1024) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    const v = JSON.parse(buf.toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw httpError(400, 'bad_json');
  }
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function limiter(limit, windowMs) {
  const m = new Map();
  return {
    blocked(key) {
      const b = m.get(key);
      return !!b && b.reset > Date.now() && b.count >= limit;
    },
    record(key) {
      const now = Date.now();
      if (m.size > 5000) for (const [k, v] of m) if (v.reset <= now) m.delete(k);
      let b = m.get(key);
      if (!b || b.reset <= now) { b = { count: 0, reset: now + windowMs }; m.set(key, b); }
      b.count++;
    },
    reset(key) { m.delete(key); },
  };
}

// Event logos: PNG, JPEG or WebP only (no SVG, which could carry scripts).
function imageKind(buf) {
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (isJpeg(buf)) return 'jpg';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

const isJpeg = (buf) => buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports = {
  DAY, uuid, token, pairingCode, normalizeCode, httpError, clientIp, parseCookies,
  isPrivateAddr, readBody, readJson, sendJson, limiter, isJpeg, imageKind, escapeHtml,
};
