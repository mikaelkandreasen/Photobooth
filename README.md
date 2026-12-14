# Photobooth

Self-hosted photo booth. An Android phone is the camera (full photo resolution), any browser is the booth
display. The two never talk to each other directly: both connect to **your server** (e.g.
`photobooth.saem.dk`), which relays commands, the live preview and the photos. Both devices only need
internet access.

```
Booth browser  <--HTTPS/SSE-->  Server (Docker, behind Cloudflare)  <--HTTPS/SSE-->  Phone (Chrome)
  countdown, result, email         SQLite + photo files, Brevo mail                  camera page
```

No npm dependencies: the app uses only Node 22 built-ins (`node:http`, `node:sqlite`, `fetch`).

## Design

The app follows the SAEM brand guide: navy `#0B1F3A`, gold `#C9A66B` (text only on navy; dark gold
`#8A6A2F` on light backgrounds), stone `#F7F6F2`. SAEM Hand is used for large short texts (countdown,
booth titles), SAEM Normal for headings, system sans for body text. All colours and fonts are CSS
variables at the top of `public/assets/style.css`; logos are in `public/brand/`, fonts in `public/fonts/`.

**Event logo:** in the event dialog you can upload a logo (PNG, JPEG or WebP, max 2 MB, ideally with a
transparent background and light colours, since the booth is navy). It appears on the booth, in the
gallery and at the top of the email. **Photos are never modified: there is no watermark and no logo is drawn
onto them.**

## Using it

1. Open `https://photobooth.saem.dk/admin`, sign in with `ADMIN_PASSWORD`, create an **event**.
2. Click **Open booth** on the screen that guests will use (a laptop, a tablet, a TV browser).
   It shows a 6-character code.
3. On the Android phone open `https://photobooth.saem.dk/c` in **Chrome**, enter the code, allow the
   camera. Put the phone on a tripod, keep the screen on.
4. Press **Start** on the booth. After the countdown the phone takes the photo; a web-sized copy shows up
   on the booth within a couple of seconds, the full-resolution original follows in the background
   (download it from the **Gallery**).
5. Guests can enter their email address (with a consent checkbox) to get the photos through Brevo.

Photos, email addresses and sessions are **deleted automatically after the retention period**
(default 100 days, set per event). The audit log keeps no email addresses.

## Deploy (Dockhand, from Git)

1. **Repository:** in Dockhand add the Git repository `https://github.com/mikaelkandreasen/Photobooth.git`
   (branch `main`; add credentials if the repository is private).
2. **Stack:** create a stack from that repository. Compose file: `compose.yaml` (the default).
   The image is built from the repository, so no registry is needed.
3. **Environment variables** (see `.env.example`). Required: `ADMIN_PASSWORD`. Recommended:
   `SESSION_SECRET` (`openssl rand -hex 32`), `PUBLIC_URL=https://photobooth.saem.dk`, and for email
   `BREVO_API_KEY` + `MAIL_FROM_EMAIL` (a sender verified in Brevo). Pick a free `HOST_PORT` (default 8085).
4. **Deploy.** Check `http://<host>:<HOST_PORT>/healthz`. Data lives in the `photobooth-data` volume
   (`/data`: `photobooth.db`, `photos/`, `logos/`).
5. **Cloudflare Tunnel:** add a public hostname `photobooth.saem.dk` pointing to `http://<host>:<HOST_PORT>`.
   Nothing else is needed: the live connection is Server-Sent Events over plain HTTPS. If Rocket Loader is
   enabled for the zone, turn it off for this hostname (it rewrites scripts, which the content security
   policy blocks).
6. **Auto-deploy (optional):** enable the webhook on the Dockhand stack and add its URL as a webhook in the
   GitHub repository, so every push to `main` redeploys.

The Git history also contains a GitHub Actions workflow that publishes an image to GHCR; it is optional
and not used by the stack above.

## Updating

1. Change the code, bump `version` in `package.json`, add an entry to `CHANGELOG.md`.
2. Commit and push to `main` (GitHub Desktop).
3. In Dockhand, sync/redeploy the stack (automatic with the webhook).

The database is migrated automatically on start-up; a copy of the old database is written next to it
(`photobooth.db.bak-v<N>`) before a migration runs. The running version is shown in the app footer
and on the **About** page together with the change log, and at `/api/version`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | (required) | Admin login |
| `SESSION_SECRET` | random per start | Signs the admin cookie; set it to stay logged in across restarts |
| `PUBLIC_URL` | | Public base URL, used for links in emails and origin checks |
| `RETENTION_DAYS` | 100 | Default retention for new events |
| `DEFAULT_LANG` | en | Default language of new events (`en`/`da`) |
| `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | | Brevo transactional email. Without them nothing is sent |
| `MAIL_MAX_ATTACH_BYTES` | 3000000 | Above this the mail contains links instead of attachments |
| `PORT`, `DATA_DIR` | 3000, `./data` | Listen port and data directory |

## Hardening checklist

- **Cloudflare Access (recommended):** in Zero Trust create a self-hosted application for `photobooth.saem.dk`
  with an *Allow* policy for your email (one-time PIN). Add *Bypass* policies for the paths guests and the
  phone need: `/c/*`, `/api/camera/*`, `/p/*`, `/assets/*`, `/i18n/*`, `/brand/*`, `/fonts/*`, `/event-logo/*`.
  The booth computer passes Access once, then runs on its own booth token.
- **Do not expose the app port.** Use `BIND_ADDRESS=127.0.0.1` when the tunnel runs on the same host, or block
  the port in your firewall, so everything goes through Cloudflare.
- Use a long random `ADMIN_PASSWORD` and `SESSION_SECRET`; change `SESSION_SECRET` to sign out all booth tokens.
- Rebuild the image now and then (Dockhand: redeploy) to pick up `node:22-alpine` security updates.

If Cloudflare caches too aggressively on `saem.dk` (a "Cache Everything" rule), add a Cache Rule that bypasses
the cache for `photobooth.saem.dk`; use **Purge Everything** after a release if a device shows old behaviour.

## Phone camera

Open `/c` on the phone once and enter the booth code. The phone remembers it, keeps the screen awake and
goes black; reopening the page reconnects by itself. Another phone cannot take over while it is connected
(or was connected in the last 2 minutes). Tap the black screen to see the status, **Disconnect** to unpair.

## Event report

**Events → Report** shows, for an event: sessions and photos, how many sessions got an email, had no email or
failed, every email address that received photos (mails, sessions, photos, first/last sent), when photos were
taken and per hour. Use the CSV buttons to take the lists into Excel. Email addresses are personal data: the
report is admin only, every view/export is in the audit log, and everything is deleted automatically after the
event's retention period (default 100 days), so download what you need before then.

## Booth mode, gallery and touch

Click **Open booth** on the booth computer. That browser becomes a kiosk: it can run this event's booth and
show its gallery, but the admin login is dropped. Tapping **Admin** on the booth asks for the password again.
Open the booth on the booth computer (not in the browser you use for admin), otherwise your admin tab is
signed out too. The booth gallery shows web-size photos to anyone at the screen; turn it off per event for
private events. The whole UI works by touch, and the phone camera page also works in landscape.

## If email fails

Open **About** in the admin and use **Send test email**; it shows the exact error from Brevo. Typical causes:

- **401 / "unrecognised IP address":** Brevo blocks API calls from IPs it does not know. In Brevo go to
  Security → Authorised IPs and add your public IP (or turn the blocking off).
- **400 / sender:** `MAIL_FROM_EMAIL` must be a verified sender or on an authenticated domain in Brevo.
- **401 / key:** wrong or revoked API key (it must be an API v3 key, not an SMTP password).
- **Network error:** the container cannot reach `api.brevo.com` (DNS or firewall).

Failed guest emails are also recorded in the audit log with the reason.

## Good to know

- **Camera access needs HTTPS** (or localhost). Behind Cloudflare this is already the case.
- **Android + Chrome** gives full photo resolution (ImageCapture API). Other browsers, including iPhone
  Safari, fall back to a video frame (about 1080p).
- The live preview is a small image sent a few times per second, not smooth video. It slows down
  automatically when the booth is not looking.
- One phone per pairing code; connecting a second phone replaces the first.
- Admin pages use the built-in login. The phone and booth endpoints are authorised by the pairing code
  (the booth by the admin login). Do not expose the container port directly to the internet: client IPs
  for rate limiting come from `CF-Connecting-IP`/`X-Forwarded-For`.
- The original photo keeps its EXIF data (e.g. location). The web copy used for the booth and email has
  it stripped.
- Backup: the `photobooth-data` volume.

## Development

```
npm test          # unit and integration tests (no dependencies to install)
npm run dev       # http://localhost:3000, password "admin"
```

Camera access works on `http://localhost`, so booth and phone page can be tried on one machine.
Release zips are named `photobooth-v<version>.zip` and include `.git`.


## Backup

Everything lives in the `photobooth-data` volume (database plus photos). Photos expire after the retention period anyway, so the important part is the database.
- Quick: About > Storage and backup > "Download database backup".
- Full: stop nothing, just archive the volume, e.g. `docker run --rm -v photobooth-data:/d -v "$PWD":/b alpine tar czf /b/photobooth-data-$(date +%F).tgz -C /d .`
- Migrations make an automatic `photobooth.db.bak-v<N>` copy before changing the schema.

## Monitoring (Uptime Kuma)

Add an HTTP(s) monitor for `https://photobooth.saem.dk/healthz` (expect 200, interval 60 s). The disk-space warning is also shown in About.

## Email deliverability (Brevo)

Authenticate the sender domain in Brevo (Senders, Domains & Dedicated IPs): add the DKIM records, an SPF record that includes `spf.brevo.com`, and a DMARC record such as `v=DMARC1; p=none; rua=mailto:you@yourdomain`. About shows what the server can see in DNS.

## Event features (0.5)

- **Phone light / zoom**: per event, applied on Android Chrome when the camera supports them.
- **Opening hours**: outside the window the booth refuses new photos.
- **QR sharing**: anyone with the link can see that session's photos until retention deletes them. Off by default.
- **Privacy**: `/privacy` finds and deletes data for one email address.

## Display feed (for PartyHub or a TV)
Admin > edit an event > *Display feed* > **Make feed address**. The address (`https://<your photobooth>/api/display/<secret>`)
lists that event's web-sized photos, newest first, and serves them one by one: `/photos?limit=40` and `/photo/<id>`.
There are no originals, emails or names in the feed. Anyone with the address can see the photos, so use it only for
your own display; **Make new link** closes the old address and **Turn feed off** closes it for good. PartyHub's
Display tab takes this address to show the photos on its TV page.

## Themes

Pick a theme per event in the event dialog. Themes are defined in `public/assets/themes.js` (colours, motifs, garlands); add a theme there plus a `theme.<id>` name in both `public/i18n/*.json` files. Animations stop automatically if the screen is set to "reduce motion".

## Two-factor sign-in

About > Two-factor sign-in > Set up: scan the QR code with an authenticator app, enter the 6-digit code, and save the recovery codes. After that the login asks for a code after the password.
- This is a time-based code (TOTP), not a push approval: push prompts in Microsoft Authenticator only exist for Microsoft Entra accounts, and need a push service for anything self-hosted.
- The phone's clock must be right (automatic time). Each code works once.
- Lost phone: use a recovery code, or start the container once with `RESET_2FA=1`, sign in with the password, set it up again, then remove the variable.
- The secret is stored in the database (so also in database backups); keep backups private.

## Weekly database backup

Once a week (with the daily run) the database is copied, gzipped, to `RCLONE_DB_REMOTE` (default `jotta:Photobooth-db`, a folder of its own: never put it inside the photo mirror folder, which is synced). The newest `DB_BACKUP_KEEP` copies (15) are kept and older ones deleted once the new copy is confirmed. Restore: gunzip the file and replace `photobooth.db` in the data volume while the app is stopped.

## Login history

About > Logins lists every admin login: time, location, IP, method, browser and time on site. Location comes from Cloudflare's `CF-IPCountry` header (add the city with Cloudflare's "Add visitor location headers" managed transform); without a city the IP is looked up at ipwho.is, which sends the admin's IP to that service. Set `GEOIP_LOOKUP=0` to turn that off. Entries are deleted after a year.

## Heartbeat

Every `HEARTBEAT_DAYS` days (default 85, 0 = off) the admin address (`ADMIN_EMAIL`, else `BACKUP_ALERT_EMAIL`) gets an "I'm still here" mail. It is sent by the daily job, and as a mail sent through the API it keeps the Brevo key from being deactivated after 90 days of inactivity.

## Jottacloud backup

Every morning at 07:50 (`BACKUP_TIME`, container time) the original photos are mirrored to Jottacloud, one folder per event (`2026-12-12 Event name/`). Only originals; web copies are not backed up. The mirror matches what exists in the app: photos deleted here (after the retention period, or through the Privacy page) are removed from Jottacloud on the next run.

Mails (to the "Event owner email" set on the event, sent through Brevo):
- after a backup that contained new photos: the number of new photos and the total;
- 10 days and 1 day before the event's newest photo reaches the retention limit (100 days by default). New photos push the date back and re-arm the warnings.
- If `BACKUP_ALERT_EMAIL` is set, that address gets a mail when a nightly backup fails.

One-time setup:
1. Deploy the stack (it now contains the `rclone` service next to `photobooth`; keep `RCLONE_RC_PASS` secret and change it).
2. In Jottacloud's web interface create a *personal login token* (Settings > Security).
3. Configure the remote inside the rclone container: `docker exec -it photobooth-rclone rclone config` > `n` (new remote) > name `jotta` > type `jottacloud` > paste the token and answer the other questions with the defaults. Then `docker restart photobooth-rclone`.
4. About > Jottacloud backup > "Run backup now" to test. The folder is `jotta:Photobooth` unless you set `RCLONE_REMOTE`.

Leave `RCLONE_URL` empty to turn the whole backup off. Jottacloud then holds guests' photos too: keep it in mind in your privacy notice.

## Security notes

- **Bind address.** `compose.yaml` publishes the app on `${BIND_ADDRESS:-0.0.0.0}`. When Cloudflare Tunnel (`cloudflared`) runs on the same host, set `BIND_ADDRESS=127.0.0.1` so only the tunnel can reach the app. Leave it as is when cloudflared runs on another machine.
- **Backup service password.** Set a long random `RCLONE_RC_PASS`; About > Backup warns while the default is in use.
- **Guest-facing endpoints** (no admin login): `/s/:token`, `/o/:token`, `/p/:token` (unguessable tokens), `/api/camera/:code/*` and `/api/booth/:code/*` (pairing code, rate limited, uploads only fill slots issued by the booth, JPEG only, size limited), `/api/display/:token/*` (per-event secret, rate limited). Everything else needs the admin or booth cookie.
- **Sign out all devices** (About > Settings) closes every pairing code and booth cookie at once.
- **GPS.** Originals have the GPS block of their EXIF data zeroed on upload; other EXIF data (camera, time, orientation) is kept.

## Roadmap (from the external review)

Done: GPS stripping, sign out all devices, health page, moderation, guest name, session ZIP, presets, camera test, photo strip, GIF/boomerang, filters/frames/stamps, TV slideshow/mosaic, guestbook, album, restore test, GDPR notes (result choice and auto-return already existed).
Done as well: photo challenges with voting.
Next: (7) printing as a separate service (skipped for now; needs the printer model and how it is connected), (10) AI studio (needs an external image service and a decision on privacy).

## Sharing: album link and guest upload

In the event form you can create an **album link** (guests view and download the photos and videos) and an **upload link** (guests give their name and send photos and videos). Both are secret addresses: renew or close them any time. `VIDEO_MAX_MB` (default 95) limits a video; keep it under 100 because Cloudflare refuses larger request bodies. Everyone with the album link can see all visible photos, so share it only with the guests, or tick "Album: guests only see their own uploads" in the event form. In the gallery, the Uploaders card filters by person and downloads one ZIP per uploader (or all, sorted into one folder per uploader).

## Big button

Any USB/Bluetooth button that sends Enter or Space starts a photo on the booth screen (tested idea: Mikamax Big Enter Button). Plug it into the booth PC; no setup needed. On a programmable arcade button, set the key to Enter or Space.
