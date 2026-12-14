'use strict';

const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

// Append-only list. Never edit an applied migration; add a new one instead.
// The database is migrated automatically on startup, so updating the app is just
// "start the new version". A copy of the database is kept before any migration.
const MIGRATIONS = [
  {
    version: 1,
    sql: `
      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        shots INTEGER NOT NULL DEFAULT 1,
        countdown INTEGER NOT NULL DEFAULT 3,
        retention_days INTEGER NOT NULL,
        lang TEXT NOT NULL DEFAULT 'en',
        email_subject TEXT NOT NULL DEFAULT '',
        email_body TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE booths (
        code TEXT PRIMARY KEY,
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX sessions_event ON sessions(event_id, created_at);
      CREATE TABLE photos (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        event_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        token TEXT NOT NULL UNIQUE,
        web_path TEXT,
        orig_path TEXT,
        web_bytes INTEGER,
        orig_bytes INTEGER,
        orig_w INTEGER,
        orig_h INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX photos_session ON photos(session_id);
      CREATE TABLE email_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT,
        event_id TEXT,
        to_email TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        actor TEXT NOT NULL,
        ip TEXT,
        action TEXT NOT NULL,
        detail TEXT
      );
    `,
  },
  {
    version: 2,
    sql: `ALTER TABLE events ADD COLUMN logo_file TEXT;`,
  },
  {
    version: 3,
    sql: `ALTER TABLE events ADD COLUMN booth_gallery INTEGER NOT NULL DEFAULT 1;`,
  },
  {
    version: 4,
    sql: `ALTER TABLE booths ADD COLUMN last_seen INTEGER;`,
  },
  {
    version: 5,
    // Total number of times "take photo" was pressed in the event. A plain counter (no personal data), so it
    // keeps counting retakes and survives the retention clean-up.
    sql: `ALTER TABLE events ADD COLUMN press_count INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 6,
    // phone camera settings, opening hours, QR sharing (public per-session link)
    sql: `
      ALTER TABLE events ADD COLUMN torch_mode TEXT NOT NULL DEFAULT 'off';
      ALTER TABLE events ADD COLUMN zoom REAL NOT NULL DEFAULT 1;
      ALTER TABLE events ADD COLUMN starts_at INTEGER;
      ALTER TABLE events ADD COLUMN ends_at INTEGER;
      ALTER TABLE events ADD COLUMN qr_share INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE sessions ADD COLUMN token TEXT;
      CREATE INDEX idx_sessions_token ON sessions(token);
    `,
  },
  {
    version: 7,
    // booth theme (colours and graphics), chosen per event; 'default' = plain SAEM look
    sql: `ALTER TABLE events ADD COLUMN theme TEXT NOT NULL DEFAULT 'default';`,
  },
  {
    version: 8,
    // key/value settings (two-factor login for the admin)
    sql: `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  },
  {
    version: 9,
    // owner mails + Jottacloud mirror; retention default is now 100 days (events still on the old default move along)
    sql: `
      ALTER TABLE events ADD COLUMN owner_email TEXT NOT NULL DEFAULT '';
      ALTER TABLE events ADD COLUMN backup INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE events ADD COLUMN backup_dir TEXT;
      ALTER TABLE events ADD COLUMN warn10_for INTEGER;
      ALTER TABLE events ADD COLUMN warn1_for INTEGER;
      ALTER TABLE photos ADD COLUMN backed_up_at INTEGER;
      UPDATE events SET retention_days = 100 WHERE retention_days = 30;
    `,
  },
  {
    version: 10,
    // archived events keep only a summary row (their photos, sessions and mail log are deleted)
    sql: `CREATE TABLE archived_events (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      closed_at INTEGER,
      archived_at INTEGER NOT NULL,
      photo_count INTEGER NOT NULL DEFAULT 0,
      email_count INTEGER NOT NULL DEFAULT 0,
      owner_email TEXT NOT NULL DEFAULT '',
      logo_file TEXT
    );`,
  },
  {
    version: 11,
    // one row per admin login: where from, how, and how long the session was in use
    sql: `CREATE TABLE admin_logins (
      id TEXT PRIMARY KEY,
      started_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL,
      ended_at INTEGER,
      end_reason TEXT,
      ip TEXT,
      method TEXT NOT NULL,
      country TEXT,
      city TEXT,
      user_agent TEXT
    );
    CREATE INDEX admin_logins_started ON admin_logins (started_at);`,
  },
  {
    version: 12,
    // a secret per event for the read-only display feed (used by PartyHub's display page); NULL = feed off
    sql: `ALTER TABLE events ADD COLUMN display_token TEXT;
    CREATE UNIQUE INDEX events_display_token ON events (display_token) WHERE display_token IS NOT NULL;`,
  },
  {
    version: 13,
    // moderation (hidden photos never reach booth gallery / display feed / pause screen), favourites, guest names
    sql: `ALTER TABLE photos ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE photos ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN guest_name TEXT;
    ALTER TABLE events ADD COLUMN moderate INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE events ADD COLUMN ask_name INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 14,
    // photo strip and GIF/boomerang composed by the booth and stored next to the session's photos
    sql: `ALTER TABLE sessions ADD COLUMN strip_path TEXT;
    ALTER TABLE sessions ADD COLUMN gif_path TEXT;
    ALTER TABLE events ADD COLUMN make_strip INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE events ADD COLUMN make_gif INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 15,
    // photo look applied by the phone: colour filter, frame, corner stamp
    sql: `ALTER TABLE events ADD COLUMN look_filter TEXT NOT NULL DEFAULT 'none';
    ALTER TABLE events ADD COLUMN look_frame TEXT NOT NULL DEFAULT 'none';
    ALTER TABLE events ADD COLUMN look_stamp TEXT NOT NULL DEFAULT 'none';`,
  },
  {
    version: 16,
    // digital guestbook: a greeting per photo session
    sql: `ALTER TABLE sessions ADD COLUMN message TEXT;
    ALTER TABLE events ADD COLUMN guestbook INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 17,
    // photo challenges: tasks per event, a session can answer one, guests vote (one vote per challenge and voter)
    sql: `CREATE TABLE challenges (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      sort INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX challenges_event ON challenges (event_id, sort);
    ALTER TABLE sessions ADD COLUMN challenge_id TEXT;
    ALTER TABLE events ADD COLUMN voting INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE votes (
      challenge_id TEXT NOT NULL,
      voter TEXT NOT NULL,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (challenge_id, voter)
    );
    CREATE INDEX votes_session ON votes (session_id);`,
  },
  {
    version: 18,
    // photos uploaded by the admin in the browser (pre-loaded for the gallery, pause screen and TV)
    sql: `ALTER TABLE sessions ADD COLUMN uploaded INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 19,
    // share links: album (view/download the event's photos and videos) and guest upload (photos + videos with the uploader's name)
    sql: `ALTER TABLE events ADD COLUMN album_token TEXT;
    ALTER TABLE events ADD COLUMN upload_token TEXT;
    CREATE UNIQUE INDEX events_album_token ON events (album_token) WHERE album_token IS NOT NULL;
    CREATE UNIQUE INDEX events_upload_token ON events (upload_token) WHERE upload_token IS NOT NULL;
    CREATE TABLE videos (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      uploader TEXT NOT NULL,
      filename TEXT,
      mime TEXT NOT NULL,
      path TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX videos_event ON videos (event_id, created_at);`,
  },
  {
    version: 20,
    // optional: album visitors only see what they uploaded themselves (matched by a random id kept in their browser)
    sql: `ALTER TABLE events ADD COLUMN album_own_only INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sessions ADD COLUMN client_id TEXT;
    ALTER TABLE videos ADD COLUMN client_id TEXT;`,
  },
];

function migrate(db, file) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const current = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get().v;
  const pending = MIGRATIONS.filter((m) => m.version > current);
  if (!pending.length) return { from: current, to: current };

  if (current > 0 && file && file !== ':memory:') {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(file, `${file}.bak-v${current}`);
  }
  for (const m of pending) {
    db.exec('BEGIN');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, Date.now());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return { from: current, to: pending[pending.length - 1].version };
}

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db, file);
  return db;
}

function audit(db, actor, ip, action, detail) {
  db.prepare('INSERT INTO audit_log (ts, actor, ip, action, detail) VALUES (?, ?, ?, ?, ?)').run(
    Date.now(), actor, ip || null, action, detail === undefined ? null : JSON.stringify(detail),
  );
}

module.exports = { openDb, audit, MIGRATIONS };
