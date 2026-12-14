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
    retentionDays: int(env.RETENTION_DAYS, 100, 1, 365),
    // Jottacloud mirror through an rclone sidecar (rclone's remote-control API); off when RCLONE_URL is empty
    rcloneUrl: env.RCLONE_URL || '',
    rclonePass: env.RCLONE_RC_PASS || 'change-me-backup',
    rcloneRemote: env.RCLONE_REMOTE || 'jotta:Photobooth',
    rcloneSrc: env.RCLONE_SRC || '/data/backup',
    // weekly copy of the database to Jottacloud: its own folder (never inside the mirror folder, which is synced = emptied of strangers)
    rcloneDbRemote: env.RCLONE_DB_REMOTE === undefined ? 'jotta:Photobooth-db' : env.RCLONE_DB_REMOTE,
    rcloneDbSrc: env.RCLONE_DB_SRC || '/data/backup-db',
    dbBackupKeep: Math.max(1, Math.min(104, parseInt(env.DB_BACKUP_KEEP, 10) || 15)),
    backupTime: env.BACKUP_TIME === undefined ? '07:50' : env.BACKUP_TIME,
    backupAlertEmail: env.BACKUP_ALERT_EMAIL || '',
    // "I'm still here" mail to the admin every HEARTBEAT_DAYS days (0 = off); also keeps the Brevo API key active
    adminEmail: env.ADMIN_EMAIL || env.BACKUP_ALERT_EMAIL || '',
    heartbeatDays: env.HEARTBEAT_DAYS === undefined ? 85 : Math.max(0, Math.min(365, parseInt(env.HEARTBEAT_DAYS, 10) || 0)),
    // look up the city of admin login IPs at ipwho.is (only used when Cloudflare gives no city); GEOIP_LOOKUP=0 turns it off
    geoLookup: env.GEOIP_LOOKUP !== '0',
    defaultLang: env.DEFAULT_LANG === 'da' ? 'da' : 'en',
    brevoApiKey: env.BREVO_API_KEY || '',
    mailFromEmail: env.MAIL_FROM_EMAIL || '',
    mailFromName: env.MAIL_FROM_NAME || 'Photobooth',
    // Raw bytes of attachments per mail; above this the mail contains links instead.
    mailMaxAttachBytes: int(env.MAIL_MAX_ATTACH_BYTES, 3000000, 100000, 20000000),
    maxOriginalBytes: 40 * 1024 * 1024,
    // Cloudflare's proxy refuses request bodies over 100 MB on the Free and Pro plans, so stay below that
    maxVideoBytes: Math.min(Math.max(Number(env.VIDEO_MAX_MB) || 95, 1), 2000) * 1024 * 1024,
    maxWebBytes: 8 * 1024 * 1024,
    maxPreviewBytes: 100 * 1024,
  };
}

module.exports = { loadConfig };
