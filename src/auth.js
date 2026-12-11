'use strict';

const crypto = require('node:crypto');

const COOKIE = 'pb_admin';
const TTL_MS = 12 * 3600 * 1000;

function makeAuth({ adminPassword, sessionSecret }) {
  const secret = sessionSecret || crypto.randomBytes(32).toString('hex');
  const pwDigest = crypto.createHash('sha256').update(adminPassword).digest();

  const sign = (s) => crypto.createHmac('sha256', secret).update(s).digest('base64url');

  function checkPassword(candidate) {
    const d = crypto.createHash('sha256').update(String(candidate ?? '')).digest();
    return crypto.timingSafeEqual(d, pwDigest);
  }

  // The cookie carries a random session id so every login can be recorded and followed (admin_logins table).
  const newSid = () => crypto.randomBytes(9).toString('base64url');
  function issue(sid = newSid()) {
    const body = `${sid}.${Date.now() + TTL_MS}`;
    return `${body}.${sign(`admin:${body}`)}`;
  }

  // Returns the session id of a valid cookie, otherwise null.
  function verify(value) {
    const parts = String(value || '').split('.');
    if (parts.length !== 3) return null;
    const [sid, exp, sig] = parts;
    const want = sign(`admin:${sid}.${exp}`);
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    return Number(exp) > Date.now() ? sid : null;
  }

  function cookieHeader(value, secure) {
    const flags = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? TTL_MS / 1000 : 0}`];
    if (secure) flags.push('Secure');
    return `${COOKIE}=${value || ''}; ${flags.join('; ')}`;
  }

  // Booth token: lets a kiosk browser run ONE event's booth and gallery, but never the admin pages.
  const BOOTH_COOKIE = 'pb_booth';
  const BOOTH_TTL_MS = 24 * 3600 * 1000;
  function issueBooth(eventId) {
    const body = `${eventId}.${Date.now() + BOOTH_TTL_MS}`;
    return `${body}.${sign(`booth:${body}`)}`;
  }
  // when the booth cookie was issued (for "sign out all devices")
  function boothIssuedAt(value) {
    const exp = Number(String(value || '').split('.')[1]);
    return Number.isFinite(exp) ? exp - BOOTH_TTL_MS : 0;
  }
  function verifyBooth(value) {
    const parts = String(value || '').split('.');
    if (parts.length !== 3) return null;
    const [eventId, exp, sig] = parts;
    const want = sign(`booth:${eventId}.${exp}`);
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    return Number(exp) > Date.now() ? eventId : null;
  }
  function boothCookieHeader(value, secure) {
    const flags = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? BOOTH_TTL_MS / 1000 : 0}`];
    if (secure) flags.push('Secure');
    return `${BOOTH_COOKIE}=${value || ''}; ${flags.join('; ')}`;
  }

  // Step-1 ticket (password accepted, second factor still missing): 5 minutes, one random id per ticket.
  function issueTicket() {
    const body = `${crypto.randomBytes(9).toString('base64url')}.${Date.now() + 5 * 60 * 1000}`;
    return `${body}.${sign(`2fa:${body}`)}`;
  }
  function verifyTicket(value) {
    const parts = String(value || '').split('.');
    if (parts.length !== 3) return null;
    const [id, exp, sig] = parts;
    const want = sign(`2fa:${id}.${exp}`);
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    return Number(exp) > Date.now() ? id : null;
  }

  return { boothIssuedAt, newSid, issueTicket, verifyTicket, COOKIE, BOOTH_COOKIE, checkPassword, issue, verify, cookieHeader, issueBooth, verifyBooth, boothCookieHeader };
}

module.exports = { makeAuth };
