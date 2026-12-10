'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildMail, sendMail } = require('../src/mail');

const cfg = { brevoApiKey: 'key-123', mailFromEmail: 'booth@example.test', mailFromName: 'Booth' };

test('sendMail posts the expected payload to Brevo', async () => {
  const realFetch = global.fetch;
  let seen;
  global.fetch = async (url, init) => { seen = { url, init }; return { ok: true, text: async () => '' }; };
  try {
    const r = await sendMail(cfg, {
      to: 'guest@example.test', subject: 'S', text: 'T', html: '<p>T</p>',
      attachments: [{ name: 'photo-1.jpg', content: Buffer.from('abc') }],
    });
    assert.equal(r.status, 'sent');
  } finally { global.fetch = realFetch; }
  assert.equal(seen.url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(seen.init.headers['api-key'], 'key-123');
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.sender, { name: 'Booth', email: 'booth@example.test' });
  assert.deepEqual(body.to, [{ email: 'guest@example.test' }]);
  assert.deepEqual(body.attachment, [{ name: 'photo-1.jpg', content: Buffer.from('abc').toString('base64') }]);
});

test('sendMail surfaces Brevo errors', async () => {
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' });
  try {
    await assert.rejects(sendMail(cfg, { to: 'a@b.dk', subject: 's', text: 't', html: 'h' }), /Brevo 401/);
  } finally { global.fetch = realFetch; }
});

test('sendMail is skipped when Brevo is not configured', async () => {
  const r = await sendMail({ brevoApiKey: '', mailFromEmail: '' }, { to: 'a@b.dk', subject: 's', text: 't', html: 'h' });
  assert.equal(r.status, 'skipped');
});

test('buildMail uses default texts per language, event overrides and escapes HTML', () => {
  const ev = { name: 'Anna <3 Ben', email_subject: '', email_body: '' };
  const en = buildMail({ event: ev, lang: 'en', retentionDays: 30 });
  assert.match(en.subject, /Your photos from Anna <3 Ben/);
  assert.match(en.html, /Anna &lt;3 Ben/);
  assert.match(en.text, /30 days/);
  const da = buildMail({ event: ev, lang: 'da', retentionDays: 14 });
  assert.match(da.subject, /Dine billeder fra/);
  const custom = buildMail({ event: { name: 'X', email_subject: 'Hi from {event}', email_body: 'Line1\nLine2' }, lang: 'en', retentionDays: 30 });
  assert.equal(custom.subject, 'Hi from X');
  assert.match(custom.html, /Line1<br>Line2/);
});

test('buildMail adds links when given', () => {
  const m = buildMail({ event: { name: 'X', email_subject: '', email_body: '' }, lang: 'en', retentionDays: 30, links: ['https://x.test/p/abc'] });
  assert.match(m.text, /https:\/\/x\.test\/p\/abc/);
  assert.match(m.html, /<a href="https:\/\/x\.test\/p\/abc">/);
});

test('buildMail shows the event logo only when a logo URL is given and uses SAEM colours', () => {
  const ev = { name: 'X', email_subject: '', email_body: '' };
  const without = buildMail({ event: ev, lang: 'en', retentionDays: 30 });
  assert.ok(!without.html.includes('<img'));
  const withLogo = buildMail({ event: ev, lang: 'en', retentionDays: 30, logoUrl: 'https://p.test/event-logo/a.png' });
  assert.match(withLogo.html, /<img src="https:\/\/p\.test\/event-logo\/a\.png"/);
  assert.match(withLogo.html, /#33445E/);
});

test('guest mail: sender name is the event title and the owner address is at the bottom in parentheses', async () => {
  const m = buildMail({ event: { name: 'Kobberbryllup', owner_email: 'ejer@example.dk', email_subject: '', email_body: '' }, lang: 'da', retentionDays: 100, links: [], logoUrl: null });
  assert.ok(m.text.trimEnd().endsWith('(ejer@example.dk)'));
  assert.match(m.html, /\(ejer@example\.dk\)<\/p><\/div>$/);
  const none = buildMail({ event: { name: 'X', owner_email: '' }, lang: 'en', retentionDays: 100, links: [], logoUrl: null });
  assert.ok(!none.text.includes('()'));
  const realFetch = global.fetch; let body;
  global.fetch = async (u, init) => { body = JSON.parse(init.body); return { ok: true, text: async () => '' }; };
  try { await sendMail(cfg, { to: 'g@x.dk', subject: 's', text: 't', html: 'h', fromName: 'Kobberbryllup' }); } finally { global.fetch = realFetch; }
  assert.deepEqual(body.sender, { name: 'Kobberbryllup', email: 'booth@example.test' });
});
