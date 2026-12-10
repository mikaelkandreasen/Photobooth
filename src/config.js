'use strict';

const path = require('node:path');
const pkg = require('../package.json');

function int(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max ?? n, Math.max(min ?? n, n));
}

function loadConfig(env = process.env) {
  return {
    version: pkg.version,
    gitSha: env.GIT_SHA || 'dev',
    production: env.NODE_ENV === 'production',
    port: int(env.PORT, 3000, 1, 65535),
    dataDir: path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data')),
    adminPassword: env.ADMIN_PASSWORD || '',
    reset2fa: env.RESET_2FA === '1',
    sessionSecret: env.SESSION_SECRET || '',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    retentionDays: int(env.RETENTION_DAYS, 30, 1, 365),
    defaultLang: env.DEFAULT_LANG === 'da' ? 'da' : 'en',
    brevoApiKey: env.BREVO_API_KEY || '',
    mailFromEmail: env.MAIL_FROM_EMAIL || '',
    mailFromName: env.MAIL_FROM_NAME || 'Photobooth',
    // Raw bytes of attachments per mail; above this the mail contains links instead.
    mailMaxAttachBytes: int(env.MAIL_MAX_ATTACH_BYTES, 3000000, 100000, 20000000),
    maxOriginalBytes: 40 * 1024 * 1024,
    maxWebBytes: 8 * 1024 * 1024,
    maxPreviewBytes: 100 * 1024,
  };
}

module.exports = { loadConfig };
