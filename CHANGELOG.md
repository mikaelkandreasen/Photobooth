# Changelog

All notable changes to Photobooth are listed here. The project follows
[Semantic Versioning](https://semver.org/). The current version is shown on the About page in the app
and in `package.json`.

## 0.24.1

- Security: the Docker image now uses `node:24-alpine` instead of `node:22-alpine` (Node 22 reaches end of life on 30 April 2027). The tests pass on Node 24. The image is also rebuilt every Monday so it picks up new Node and Alpine security fixes. No change to the app itself.

## 0.24.0

- Gallery: "Uploaders" card with one line per person (photos and videos counted, same name in different capitals counts once). Click a name to filter photos and videos to that person.
- ZIP per uploader and "download all, sorted by uploader" (one folder per person, originals and videos included; photobooth photos go in a `Photobooth` folder).
- New event option: guests only see their own uploads in the album (matched by a random id kept in the uploader's browser). Off = album shows everything visible.
- Migration 20.

## 0.23.0

- Album link per event (`/a/<token>`): anyone with the link sees the event's visible photos and videos, opens them large, and downloads single photos (original), videos, or everything as a ZIP. Hidden photos are left out.
- Guest upload link per event (`/u/<token>`): the uploader must give a name (remembered on the device), then sends photos and videos. Photos are converted in the browser like the admin upload; videos (MP4, MOV, WebM, checked by content) are streamed straight to disk with a size limit (`VIDEO_MAX_MB`, default 95, because Cloudflare caps request bodies at 100 MB).
- Both links are secret addresses with QR code, copy, renew and close buttons in the event form. Uploads are marked with the uploader's name in the gallery and start hidden when the event approves photos first. Admin can hide or delete videos. Videos follow the retention period and event deletion; videos are not shown on the TV slideshow.
- Migration 19.

## 0.22.0

- **Pre-load photos from the browser:** the event gallery has an upload box (drag and drop or choose files). Each picture becomes its own session marked "Uploaded", with a web copy (max 1920 px) and an original (the file itself when it is a JPEG, otherwise re-encoded), made in the browser, so JPEG, PNG, WebP and anything the browser can open works. Uploaded photos show in the booth gallery, on the pause screen, in the display feed and on the TV slideshow/mosaic like guest photos, can be hidden, favourited and deleted, but do not count as photo sessions and have no share link. GPS is stripped from JPEGs as for guest photos. Admin only; migration 18.
- Test fix: an expiry-warning test depended on the date it was run.

## 0.21.1

- **Big button support:** a USB or Bluetooth button that sends Enter or Space (e.g. the Mikamax Big Enter Button) works like the round camera button on the booth: it starts a photo when the booth is ready and returns to the start screen from the result screen. It is ignored while typing in a field, while the gallery or a photo is open, and the press that wakes the pause screen only wakes it. A focused button on screen cannot also fire.

## 0.21.0

Fifth release of the review backlog: photo challenges.

- **Challenges per event:** up to 12 tasks (one per line in Edit event), e.g. "Funniest grimace". The booth offers them before the countdown (or "Just a photo"); the chosen task shows while the guest poses and in the admin gallery.
- **Voting:** a public vote page `/vote/<display feed token>`; one vote per challenge per phone (changeable), switched on/off with "Voting is open". The TV slideshow/mosaic shows a "Scan and vote" QR code while voting is open. Hidden photos are never shown there.
- **Results:** the event gallery shows each challenge's entries ranked by votes (🏆 for the leader). Renaming a challenge starts it fresh; an unchanged title keeps its votes; removing one drops its votes.
- Needs the display feed to be switched on for the event. Migration 17.

## 0.20.0

Fourth release of the review backlog: guestbook, album, restore test and GDPR notes.

- **Digital guestbook:** optional per event. The result screen offers a greeting (max 300 characters); it is kept with the session, shown and searchable in the admin gallery. The wedding preset turns it on.
- **Album:** "Album (print / PDF)" in the event gallery opens a printable page with cover (logo, name, date) and every visible photo session with guest name, time and greeting. Hidden photos are left out. Print to PDF from the browser. Everything is escaped.
- **Restore test:** About > Backup > "Test restore now" fetches the newest database copy back from Jottacloud, unpacks it, runs an integrity check and counts events/sessions/photos, without touching the live database. It also runs once a month by itself and mails the alert address if it fails.
- **GDPR:** the Privacy page now explains how deletion relates to the photo mirror (removed at the next daily backup) and to the weekly database copies (kept about 15 weeks, no photos).
- Migration 16.

## 0.19.0

Third release of the review backlog: photo look and TV display.

- **Photo look** per event: colour filter (black & white, vintage, warm, cool, vivid), frame (white, black, polaroid with event name, gold) and a corner stamp (heart, party, star, tree, cake, toast). The phone applies it to the web copy and the original when it takes the photo, so downloads and mails have it; the booth preview shows the colour filter. Photos with a look are re-encoded, which also drops all EXIF data.
- **TV slideshow and mosaic:** `/live/<display feed token>` (slides) and `?mode=mosaic`; `?secs=` sets the seconds per slide. New photos appear within seconds, the newest slide jumps in first, new mosaic tiles pop. Links in Edit event under the display feed.
- Hidden photos are now also refused by the display feed's single-photo route (the list already left them out).
- The display feed returns event logo and theme, and accepts `limit` up to 300.
- Migration 15.

## 0.18.0

Second release of the review backlog: camera checks and more photo formats.

- **Health > Test camera:** asks the paired phone for one real photo, shows the time it took and the size, and deletes the test photo. Per booth the page also shows the phone's battery, preview frame rate and age of the last preview.
- **Photo strip:** optional per event (2+ photos). Composed on the booth screen (white card, event logo, name and date) and stored with the session.
- **Animated GIF / boomerang:** optional per event (2+ photos); the series plays forward and back. Own GIF encoder, no libraries.
- Strip and GIF show on the booth's result screen, on the guest's share page, in the admin gallery and in the session ZIP. They are deleted with the session.
- Event presets: wedding turns the strip on, Christmas lunch the GIF.
- Already present and unchanged: use/retake choice on the result screen with automatic return to the start screen after 2 minutes, front/back camera switch, low-battery warning on the booth.
- Migration 14.

## 0.17.0

First release of the review backlog: operations, moderation and faster event set-up.

- New page **Health** (admin): camera and display online per booth, disk, database integrity check, memory and load, mail status (24 h) with last error, photo and database backup status, activity, latest errors. Refreshes every 30 s.
- **Moderation:** hide/show and favourite (★) per photo in the event gallery, filter on favourites/hidden, search on guest name or time. Hidden photos never reach the booth gallery, the pause screen or the display feed. Optional event setting "Approve photos before they are shown to others" (new photos start hidden). The guest always keeps their own photos.
- **Guest name:** optional event setting; the booth asks for a name before the countdown (can be skipped). Shown in the gallery and searchable.
- **Download session as ZIP:** in the admin gallery and on the guest's share page ("Download all").
- **Event presets** when creating an event: wedding, birthday, confirmation, company party, Christmas lunch, family gathering (fills shots, countdown, theme, retention, QR, gallery, name, moderation; all editable).
- Migration 13.

## 0.16.0

Security hardening after an external review of the project.

- Originals no longer carry a GPS position: the GPS block of the EXIF data is zeroed when the phone uploads a photo (image data and orientation are untouched, no recompression).
- About > Settings: "Sign out all devices" removes every pairing code and invalidates every booth cookie issued before. Booth screens are opened again from Events, phones are paired again.
- About > Backup: a red warning while the backup service still uses the default password `change-me-backup`.
- Tests for GPS stripping and for the sign-out of all devices.

## 0.15.0

- **Display feed** (from the supplied patch, originally "0.12.0"): each event can have a secret, read-only feed of its web-sized photos (`/api/display/<secret>/photos` and `/photo/<id>`), made, renewed or turned off under *Edit event > Display feed*. Used by PartyHub's display page to show the photobooth pictures on a TV. No originals, emails or names are exposed; a new secret closes the old one. Migration 12 adds the column.
- Countdown: the booth now uses the event's current countdown and number of photos each time a session starts, so a change in the admin works without reloading the booth screen. The countdown can be set to 0-30 seconds (was 0-10).
- *Edit event > Photo session counter*: shows the count and has a "Reset counter" button (photos and sessions are kept; the reset is logged).
- Event logo is up to four times larger: booth top bar and gallery (up to 176 px high, the screen layout makes room), share page, emails, and 2x in the admin event list.
- The event logo is shown on the pause screen (in the corner next to the photos, large in the middle when the gallery is off).

## 0.14.0

- Weekly database backup to Jottacloud: a consistent gzipped copy of the database (`photobooth-YYYY-MM-DD.sqlite.gz`) is uploaded to its own folder `jotta:Photobooth-db` (`RCLONE_DB_REMOTE`) with the daily 07:50 run once a week (first copy at the first run; a failed attempt is retried the next day). Only the newest 15 copies are kept (`DB_BACKUP_KEEP`); older ones are deleted, but only after the new copy is confirmed in Jottacloud. A failed copy mails `ADMIN_EMAIL`/`BACKUP_ALERT_EMAIL`. About > Jottacloud backup shows the status and has a "Copy the database now" button.

## 0.13.0

- About > Logins has two tabs. The new "IP overview" tab lists every IP address with number of logins (sortable), share, logins in the last 30 days, first/last seen, total and average time on site, number of devices and failed attempts (from the Audit log; addresses that only failed are included and marked red), with a "new" tag for addresses first seen within 7 days. Summary tiles: total logins, different IPs and places, logins in the last 7 days, average and longest session, failed attempts, most used method.

## 0.12.1

- About > Settings: the pause screen times (start after 10–3600 s without touch, change photo every 5–600 s) are set once for the whole photobooth, not per event. Defaults 180 s and 45 s. Booth screens pick the values up when they reload.

## 0.12.0

- Booth pause screen: after 3 minutes without touch the booth shows the event's photos (only if the gallery is on for the event, otherwise just the logo), the time and the date. The photo changes every 45 seconds; previous/next buttons and two small rotate buttons (left/right) in the corner; a tap on the photo (or any key) goes back to taking pictures. It never starts during a photo session.

## 0.11.1

- Booth: the gallery now opens on top of the booth in the same page, so fullscreen is kept until you switch it off yourself (a new page always ended fullscreen). The Admin button is hidden while fullscreen, and the Fullscreen button reads "Exit fullscreen".

## 0.11.0

- About > Logins (admin only): every admin login with time, location (Cloudflare country/city headers, else a lookup at ipwho.is; `GEOIP_LOOKUP=0` turns the lookup off), IP, method (password, password + authenticator, password + recovery code), browser/OS, time on site (login to last activity or logout) and status. Kept for a year. Migration v11 (backup `photobooth.db.bak-v10`).
- The admin cookie now carries a session id, so everyone is signed out once when this version is installed.

## 0.10.1

- Archive page: "Back to live events" button.

## 0.10.0

- "I'm still here" mail to the admin every 85 days (`HEARTBEAT_DAYS`, 0 = off) at the daily 07:50 run, to `ADMIN_EMAIL` (falls back to `BACKUP_ALERT_EMAIL`). It also keeps the Brevo API key active (Brevo deactivates keys after 90 days without use). A failed send is retried the next day.

## 0.9.2

- DNS check (SPF/DKIM/DMARC) asks 1.1.1.1 and 8.8.8.8 first and falls back to the container's own DNS, so a filtered or stale local resolver no longer shows SPF as missing.

## 0.9.1

- Failed mail sending now answers HTTP 424 instead of 502. Cloudflare replaces origin 502 answers with its own error page, so guests only saw "Something went wrong" instead of "The email could not be sent", and the reason was lost in the About test mail. The reason is in the Audit log (`email_failed`).

## 0.9.0

- Archive: events are archived instead of deleted. An archived event keeps only name, close date, archive date, photos taken, different addresses mailed and owner email (plus its logo); photos, sessions and the mail log are deleted. New Archive page lists them (logo next to the name). Migration v10 (backup `photobooth.db.bak-v9`).
- About page: short description and latest version; everything else sits behind headings in a collapsible side menu (deep links such as `/about#backup`).
- Audit log and archive use the full page width; long details wrap.
- Booth: QR code on the "Connect a camera" screen that opens the camera page with the code filled in.

## 0.8.1

- Mails to guests: the sender name is the event title; the address stays `MAIL_FROM_EMAIL` (default now `noreply@saem.dk`). The event owner's address is added at the bottom of the mail in parentheses.

## 0.8.0

- Nightly Jottacloud backup (07:50): the ORIGINAL photos are mirrored through an rclone sidecar, one folder per event. The mirror follows deletions, so expired or privacy-deleted photos also leave Jottacloud. About page shows status and has "Run backup now".
- Event owner email per event: mail after each backup with new photos (new + total count), and a warning 10 days and 1 day before the photos are deleted. Optional `BACKUP_ALERT_EMAIL` gets failure mails.
- Default retention is now 100 days (events still on the old 30-day default are moved to 100 by the migration).
- Booth: the Admin button now has a "Back to the booth" link on the login page; "Start over" is renamed "Take pictures" / "Tag billeder".
- Migration v9 (automatic backup `photobooth.db.bak-v8`). compose.yaml gains the `rclone` service.

## 0.7.0

- Two-factor sign-in for the admin with an authenticator app (TOTP: Microsoft/Google Authenticator, Authy, 1Password ...). Set up on the About page with a QR code; 8 one-time recovery codes; each code works once; turning it off needs password + code. Audit log entries for every step. `RESET_2FA=1` in the environment switches it off at start-up (lost phone, no recovery codes).
- New themes: 18, 30, 40, 50 and 60 year birthdays (with number medallion), Anniversary/jubilee, School start, Naming celebration, Running/race. Confirmation is now a big theme too.
- Migration v8 (settings table; automatic backup `photobooth.db.bak-v7`).

## 0.6.0

- Booth themes per event (in addition to the event logo): Football, Handball, Gymnastics, Trampoline gym, Floorball, Christmas, Easter, Midsummer, Copper wedding (12½), Wedding, Silver wedding (25), Birthday, Baptism, New Year's Eve, Halloween, Graduation party, Confirmation, Fastelavn.
- Each theme has traditional colours and small graphics; the big occasions (Christmas, Easter, weddings, birthday, baptism, New Year, Halloween, graduation) also get garlands/bunting, corner ornaments, falling snow/confetti and, for the anniversaries, a "12½" / "25" medallion.
- The theme also styles the booth gallery and the public QR page. No external files: all graphics are inline SVG.
- Migration v7 (automatic backup `photobooth.db.bak-v6`).

## 0.5.0

- Event settings: phone light (off / flash during photo / always on), zoom, opening hours; changes reach the phone live.
- Optional QR code on the booth result screen with a private public page per session (`/s/<token>`) for photo and original download.
- Download all photos of an event as ZIP (gallery).
- Privacy page: search and delete everything tied to one email address (audit-logged, counts only).
- Report: send photos again to an address that already received them.
- Booth shows phone battery, warns below 20 % when not charging.
- Phone keeps failed uploads in IndexedDB and retries after reconnect or reload.
- About: disk space and storage, database backup download, SPF/DKIM/DMARC check for the sender domain.
- Migration v6 (automatic backup `photobooth.db.bak-v5` before it runs).

## [0.4.1] - 2026-12-09

### Added
- Booth: a counter in the top bar shows how many times "take photo" has been pressed in the event
  ("Photo sessions: N"). Retakes count too, and the counter survives the retention clean-up. The same number
  is on the event report. Database migration v5 (`events.press_count`), automatic backup first.

## [0.4.0] - 2026-12-09

### Added
- Event report (admin only, button "Report" on each event): photo sessions and photos, how many sessions were
  emailed / had no email / failed, every email address with the number of mails, sessions and photos and
  first/last sent time, when photos were taken (incl. photos per hour) and a session list. CSV downloads for
  emails and photos (Excel-friendly: `;` separated, UTF-8 with BOM). Opening and exporting a report is audited.
- The report only holds data that is still stored: sessions, photos and email addresses are deleted
  automatically after the event's retention period (default 30 days), so the report is only available in that
  window. The booth token cannot read it.

## [0.3.3] - 2026-12-09

### Fixed
- A phone (or booth) running an older cached copy of the scripts could fail to pair and show "Unknown code".
  Page assets and language files now carry the version in their URL (`?v=0.3.3`), so a new release is never
  served from a stale browser or Cloudflare cache.
- A phone page that sends no client id (old cached script) is no longer refused; the server derives one.

### Added
- Server log lines `[camera] unknown code …` and `[camera] pairing refused …` to make pairing problems visible
  in the container log.

## [0.3.2] - 2026-12-09

### Fixed
- Phone showed "Unknown code" a moment after connecting. Any failed reconnect (for example a 502 from the
  proxy or tunnel while the connection is re-established) was treated as a wrong code. The phone now asks the
  server whether the code is really unknown and otherwise keeps reconnecting with a growing delay.
- A booth was deleted 24 hours after it was created, even if still in use, which would also give "Unknown
  code". Booths now count as abandoned only after 24 hours without use (database migration v4, `last_seen`).

## [0.3.1] - 2026-12-09

### Security
- Camera pairing lock: a paired phone owns the booth. Another phone is refused while the owner is connected
  or was seen in the last 2 minutes (the refusal is audited). The owning phone identifies itself with a random
  id kept in its browser and can always reconnect; preview frames are only accepted from it.
- Client IP: proxy headers (`CF-Connecting-IP`, `X-Forwarded-For`) are only trusted when the TCP peer is a
  private or loopback address, so rate limits cannot be dodged by faking a header from outside.
- `BIND_ADDRESS` (compose) lets you publish the port on `127.0.0.1` only.

### Changed
- Phone camera page: remembers the booth code and reconnects by itself when reopened, keeps the screen awake,
  and shows a black screen once paired (tap to show the status for a few seconds). New "Disconnect" button.
- Booth: a round camera button is always visible (also in the gallery). On the booth it takes a photo; in the
  gallery it goes back to the photo screen. It replaces the big start button.

## [0.3.0] - 2026-12-09

### Added
- Gallery on the booth screen: a touch-friendly "Gallery" button next to the booth controls opens the
  event's photos (web size only, with a swipeable full-screen viewer). No originals, no deleting, no
  emails. Can be switched off per event ("Show the gallery on the booth screen").
- Booth mode: opening the booth gives that browser a booth-only token (24 h, bound to one event) and
  signs the admin login out of it. The "Admin" button on the booth now asks for the admin password,
  so guests at the touchscreen cannot reach admin, audit log or settings.
- Phone camera page works in landscape (compact layout, safe-area aware).
- Touch support everywhere: 44 px (52 px on touch screens) targets, no double-tap delay, no hover-only
  behaviour, on-screen keyboard scrolls the email field into view.

### Changed
- The booth remembers its pairing code in the browser, so visiting the gallery (or reloading) does not
  disconnect the phone.
- Database migration v3 (`events.booth_gallery`, default on); an automatic backup is taken first.

## [0.2.2] - 2026-12-09

### Fixed
- Booth: the result screen could not be scrolled, so on small screens or with the on-screen keyboard the
  buttons were out of reach and the booth could not return to the start. The stage now scrolls, there is a
  "Start over" button in the top bar on the result screen, and the booth returns to the start by itself
  after 2 minutes without activity.

### Added
- Email diagnostics: the About page shows whether Brevo is configured and can send a test email, with the
  exact error from Brevo (API key and addresses removed). Failed guest emails now include the reason in
  the audit log and the container log.
- Clearer error for network problems when reaching Brevo.

## [0.2.1] - 2026-12-09

### Changed
- Renamed `docker-compose.yml` to `compose.yaml` (Dockhand's default file name) and made the stack always
  build the image from the repository (`pull_policy: build`), so a Git stack in Dockhand needs no registry.
- README: step-by-step Dockhand, Cloudflare Tunnel and update instructions.

## [0.2.0] - 2026-12-09

### Added
- SAEM design throughout (admin, login, booth, phone camera): navy, gold and stone palette from the brand
  guide, the SAEM logo (reverse version on navy), SAEM Hand for large short texts such as the countdown,
  SAEM Normal for headings and system sans for body text, as on saem.dk. Logos and fonts are bundled
  (`public/brand`, `public/fonts`, OFL licence included), so nothing is loaded from third parties.
- Event logo: upload a PNG, JPEG or WebP (max 2 MB) per event. It is shown on the booth screen, in the
  gallery and at the top of the email (when `PUBLIC_URL` is set). Without a logo the SAEM logo is shown.
- Test that photos are stored and served byte for byte: nothing is ever drawn onto them, no watermark.
- SAEM icon as favicon. Database migration 2 (`events.logo_file`) runs automatically.

### Changed
- Emails use Arial and the SAEM text colours (per the brand guide's rule for mail).

## [0.1.0] - 2026-12-09

First prototype.

### Added
- Events with per-event settings: photos per session (1-4), countdown, retention (default 30 days),
  booth language (English/Danish) and email subject/text.
- Booth page that pairs with an Android phone through a 6-character code. The phone is the camera:
  it streams a small live preview and takes full-resolution photos on command (ImageCapture API).
- Everything is relayed through the server (Server-Sent Events + HTTPS uploads), so booth and phone
  only need internet access and no direct connection. Works behind Cloudflare.
- Web-sized copy is uploaded first for a fast result, the original follows in the background.
- Email the photos to a guest through Brevo (attachments, or links when too large), with a consent checkbox.
- Admin gallery with original downloads and deletion; automatic deletion after the retention period.
- Audit log of admin actions, sessions, deletions, emails and purges (no email addresses in the log).
- English (default) and Danish UI.
- Admin login, login rate limiting, origin checks, upload validation.
- Docker image without npm dependencies, health check, automatic database migrations,
  GitHub Actions for tests and image publishing.
