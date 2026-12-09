# Changelog

All notable changes to Photobooth are listed here. The project follows
[Semantic Versioning](https://semver.org/). The current version is shown on the About page in the app
and in `package.json`.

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
