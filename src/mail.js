'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { escapeHtml } = require('./util');

const dicts = {};
function dict(lang) {
  const l = lang === 'da' ? 'da' : 'en';
  if (!dicts[l]) dicts[l] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', `${l}.json`), 'utf8'));
  return dicts[l];
}

function tr(lang, key, vars = {}) {
  let s = dict(lang)[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

// Builds subject + html/text. `links` is used instead of attachments when the photos are
// too large to attach (Brevo limits attachment size).
function buildMail({ event, lang, retentionDays, links }) {
  const vars = { event: event.name, days: String(retentionDays) };
  const subject = (event.email_subject || tr(lang, 'mail.subject', vars)).replaceAll('{event}', event.name);
  const body = (event.email_body || tr(lang, 'mail.body', vars)).replaceAll('{event}', event.name);
  const retention = tr(lang, 'mail.retention', vars);

  const textParts = [body];
  const htmlParts = [`<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>`];
  if (links && links.length) {
    textParts.push(tr(lang, 'mail.links_intro'), ...links);
    htmlParts.push(
      `<p>${escapeHtml(tr(lang, 'mail.links_intro'))}</p><ul>${links
        .map((u) => `<li><a href="${escapeHtml(u)}">${escapeHtml(u)}</a></li>`)
        .join('')}</ul>`,
    );
  }
  textParts.push(retention);
  htmlParts.push(`<p style="color:#666;font-size:13px">${escapeHtml(retention)}</p>`);
  return { subject, text: textParts.join('\n\n'), html: htmlParts.join('') };
}

// Sends a transactional email through Brevo (https://developers.brevo.com).
// Without BREVO_API_KEY / MAIL_FROM_EMAIL nothing is sent and { status: 'skipped' } is returned,
// which keeps local development simple.
async function sendMail(cfg, { to, subject, text, html, attachments }) {
  if (!cfg.brevoApiKey || !cfg.mailFromEmail) return { status: 'skipped' };
  const payload = {
    sender: { name: cfg.mailFromName, email: cfg.mailFromEmail },
    to: [{ email: to }],
    subject,
    htmlContent: html,
    textContent: text,
  };
  if (attachments && attachments.length) {
    payload.attachment = attachments.map((a) => ({ name: a.name, content: a.content.toString('base64') }));
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': cfg.brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Brevo ${res.status}: ${detail}`);
  }
  return { status: 'sent' };
}

module.exports = { buildMail, sendMail, tr };
