'use strict';

(async () => {
  const { t, api, h, errorText, fmtTime } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  const eventId = location.pathname.split('/')[2];

  let r;
  try { r = await api(`/api/events/${eventId}/report`); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
  document.title = `${t('report.title')} - ${r.event.name}`;

  const s = r.summary;
  const pct = (a, b) => (b ? ` (${Math.round((a / b) * 100)}%)` : '');
  const card = (label, value, sub) => h('div', { class: 'stat' }, h('div', { class: 'num' }, String(value)), h('div', { class: 'lbl' }, label), sub ? h('div', { class: 'muted' }, sub) : '');
  const time = (ts) => (ts ? fmtTime(ts) : '–');
  const statusText = (st) => t(`report.status_${st}`);
  const table = (heads, rows) => h('table', { class: 'report' },
    h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))),
    h('tbody', {}, rows.map((row) => h('tr', {}, row.map((c) => h('td', {}, c))))));

  // photos per hour (browser time zone)
  const hours = new Map();
  for (const p of r.photos) {
    const d = new Date(p.at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:00`;
    hours.set(key, (hours.get(key) || 0) + 1);
  }
  const maxH = Math.max(1, ...hours.values());

  if (!s.sessions) {
    main.replaceChildren(h('h1', {}, `${t('report.title')}: ${r.event.name}`), h('p', { class: 'muted' }, t('report.retention_note', { days: r.event.retentionDays })), h('p', {}, t('report.empty')));
    return;
  }

  main.replaceChildren(
    h('div', { class: 'row between' },
      h('h1', {}, `${t('report.title')}: ${r.event.name}`),
      h('span', { class: 'row' },
        h('a', { class: 'btn', href: `/api/events/${eventId}/report.csv?type=emails` }, t('report.download_emails')),
        h('a', { class: 'btn', href: `/api/events/${eventId}/report.csv?type=photos` }, t('report.download_photos')),
        h('button', { type: 'button', onclick: () => window.print() }, t('report.print')))),
    h('p', { class: 'muted' }, t('report.generated', { time: fmtTime(r.generatedAt) })),
    h('p', { class: 'muted' }, t('report.retention_note', { days: r.event.retentionDays }), ' ', t('report.first_expiry', { time: time(r.window.firstExpiry) })),
    h('div', { class: 'stats' },
      card(t('report.presses'), r.event.pressCount),
      card(t('report.sessions'), s.sessions),
      card(t('report.photos'), s.photos),
      card(t('report.sessions_emailed'), s.sessionsEmailed, `${t('report.photos')}: ${s.photosEmailed}${pct(s.photosEmailed, s.photos)}`),
      card(t('report.sessions_no_email'), s.sessionsNoEmail, `${t('report.photos')}: ${s.photosNoEmail}${pct(s.photosNoEmail, s.photos)}`),
      card(t('report.sessions_failed'), s.sessionsFailed, `${t('report.photos')}: ${s.photosFailed}`),
      card(t('report.sessions_skipped'), s.sessionsSkipped, `${t('report.photos')}: ${s.photosSkipped}`),
      card(t('report.unique_emails'), s.uniqueEmails),
      card(t('report.repeat_emails'), s.repeatEmails)),
    h('p', { class: 'muted' }, `${t('report.first_photo')}: ${time(r.window.from)} · ${t('report.last_photo')}: ${time(r.window.to)}`),

    h('h2', {}, t('report.emails_title')),
    r.emails.length
      ? table([t('report.col_email'), t('report.col_mails'), t('report.col_failed'), t('report.col_sessions'), t('report.col_photos'), t('report.col_first'), t('report.col_last')],
        r.emails.map((e) => [e.email, e.mailsSent, e.failed, e.sessions, e.photos, time(e.firstSentAt), time(e.lastSentAt)]))
      : h('p', { class: 'muted' }, t('report.no_emails')),

    h('h2', {}, t('report.hours_title')),
    h('div', { class: 'hours' }, [...hours.entries()].map(([k, n]) => h('div', { class: 'hourrow' },
      h('span', { class: 'hlabel' }, k), h('span', { class: 'bar', style: `width:${Math.max(2, Math.round((n / maxH) * 100))}%` }), h('span', { class: 'hn' }, String(n))))),

    h('h2', {}, t('report.sessions_title')),
    table([t('report.col_time'), t('report.col_photos'), t('report.col_status'), t('report.col_recipient'), t('report.col_last')],
      r.sessions.map((x) => [time(x.firstPhotoAt), x.photos, statusText(x.status),
        x.recipients.length ? x.recipients.map((to) => h('div', {}, to, ' ', h('button', { type: 'button', class: 'small', onclick: async (ev) => {
          if (!confirm(t('report.resend_confirm', { email: to }))) return;
          const btn = ev.currentTarget; btn.disabled = true;
          try { await api(`/api/sessions/${x.id}/resend`, { method: 'POST', body: { to } }); btn.textContent = t('report.resend_ok'); } catch (ex) { btn.disabled = false; alert(ex.detail || errorText(ex)); }
        } }, t('report.resend')))) : '–', time(x.lastMailAt)])),
  );
})();
