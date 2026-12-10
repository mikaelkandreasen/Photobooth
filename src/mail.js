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
function buildMail({ event, lang, retentionDays, links, logoUrl }) {
  const vars = { event: event.name, days: String(retentionDays) };
  const subject = (event.email_subject || tr(lang, 'mail.subject', vars)).replaceAll('{event}', event.name);
  const body = (event.email_body || tr(lang, 'mail.body', vars)).replaceAll('{event}', event.name);
  const retention = tr(lang, 'mail.retention', vars);

  const textParts = [body];
  const htmlParts = [];
  if (logoUrl) {
    htmlParts.push(`<p><img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(event.name)}" style="max-height:64px;max-width:240px"></p>`);
  }
  htmlParts.push(`<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>`);
  if (links && links.length) {
    textParts.push(tr(lang, 'mail.links_intro'), ...links);
    htmlParts.push(
      `<p>${escapeHtml(tr(lang, 'mail.links_intro'))}</p><ul>${links
        .map((u) => `<li><a href="${escapeHtml(u)}">${escapeHtml(u)}</a></li>`)
        .join('')}</ul>`,
    );
  }
  textParts.push(retention);
  htmlParts.push(`<p style="color:#5A6B85;font-size:13px">${escapeHtml(retention)}</p>`);
  // The sender is a no-reply address, so the event owner's address goes at the bottom in parentheses.
  const owner = String(event.owner_email || '').trim();
  if (owner) {
    textParts.push(`(${owner})`);
    htmlParts.push(`<p style="color:#5A6B85;font-size:13px">(${escapeHtml(owner)})</p>`);
  }
  // Arial for mail, colours from the SAEM palette (slate text, muted footer).
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#33445E">${htmlParts.join('')}</div>`;
  return { subject, text: textParts.join('\n\n'), html };
}

// Sends a transactional email through Brevo (https://developers.brevo.com).
// Without BREVO_API_KEY / MAIL_FROM_EMAIL nothing is sent and { status: 'skipped' } is returned,
// which keeps local development simple.
async function sendMail(cfg, { to, subject, text, html, attachments, fromName }) {
  if (!cfg.brevoApiKey || !cfg.mailFromEmail) return { status: 'skipped' };
  const payload = {
    sender: { name: fromName || cfg.mailFromName, email: cfg.mailFromEmail }, // fromName: the event title for guest mails
    to: [{ email: to }],
    subject,
    htmlContent: html,
    textContent: text,
  };
  if (attachments && attachments.length) {
    payload.attachment = attachments.map((a) => ({ name: a.name, content: a.content.toString('base64') }));
  }
  let res;
  try {
    res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': cfg.brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    // e.g. DNS or firewall problems inside the container: say why, not just "fetch failed"
    throw new Error(`Network error reaching Brevo: ${err.cause?.code || err.cause?.message || err.message}`);
  }
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Brevo ${res.status}: ${detail}`);
  }
  return { status: 'sent' };
}

module.exports = { buildMail, sendMail, tr };
