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
(default 30 days, set per event). The audit log keeps no email addresses.

## Deploy (Dockhand)

1. Create a stack from this repository's `docker-compose.yml` (or paste the file).
2. Set the environment variables (see `.env.example`). Required: `ADMIN_PASSWORD`.
   Recommended: `SESSION_SECRET` (`openssl rand -hex 32`), `PUBLIC_URL`, and for email
   `BREVO_API_KEY` + `MAIL_FROM_EMAIL` (a sender verified in Brevo).
3. Deploy. The app listens on port 3000 in the container, published as `HOST_PORT` (default 8085).
   Data lives in the `photobooth-data` volume (`/data`: `photobooth.db` and `photos/`).
4. In Cloudflare, point `photobooth.saem.dk` at the container (Tunnel or proxied DNS record to
   `nuc:8085`). Nothing special is needed: the live connection is Server-Sent Events over plain HTTPS.

Image source: GitHub Actions publishes `ghcr.io/<owner>/photobooth:<version>` on every push to `main`.
If the package is private, add the GHCR credentials in Dockhand, or let Dockhand build from the
repository instead (the compose file has a `build:` section).

## Updating

1. Change the code, bump `version` in `package.json`, add an entry to `CHANGELOG.md`.
2. Commit and push to `main` (GitHub Desktop). GitHub Actions runs the tests and builds the image.
3. In Dockhand, re-pull / redeploy the stack (or set `PHOTOBOOTH_VERSION` to the new version).

The database is migrated automatically on start-up; a copy of the old database is written next to it
(`photobooth.db.bak-v<N>`) before a migration runs. The running version is shown in the app footer
and on the **About** page together with the change log, and at `/api/version`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | (required) | Admin login |
| `SESSION_SECRET` | random per start | Signs the admin cookie; set it to stay logged in across restarts |
| `PUBLIC_URL` | | Public base URL, used for links in emails and origin checks |
| `RETENTION_DAYS` | 30 | Default retention for new events |
| `DEFAULT_LANG` | en | Default language of new events (`en`/`da`) |
| `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | | Brevo transactional email. Without them nothing is sent |
| `MAIL_MAX_ATTACH_BYTES` | 3000000 | Above this the mail contains links instead of attachments |
| `PORT`, `DATA_DIR` | 3000, `./data` | Listen port and data directory |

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
