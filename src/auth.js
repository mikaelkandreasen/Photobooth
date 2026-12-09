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

  function issue() {
    const exp = String(Date.now() + TTL_MS);
    return `${exp}.${sign(exp)}`;
  }

  function verify(value) {
    if (!value) return false;
    const [exp, sig] = String(value).split('.');
    if (!exp || !sig) return false;
    const want = sign(exp);
    if (sig.length !== want.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
    return Number(exp) > Date.now();
  }

  function cookieHeader(value, secure) {
    const flags = ['Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? TTL_MS / 1000 : 0}`];
    if (secure) flags.push('Secure');
    return `${COOKIE}=${value || ''}; ${flags.join('; ')}`;
  }

  return { COOKIE, checkPassword, issue, verify, cookieHeader };
}

module.exports = { makeAuth };
