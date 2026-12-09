'use strict';

(async () => {
  const { t, api, h, errorText, fmtTime, fmtBytes } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  const eventId = location.pathname.split('/')[2];

  async function removeSession(id) {
    if (!confirm(t('gallery.confirm_delete'))) return;
    try { await api(`/api/sessions/${id}`, { method: 'DELETE' }); load(); } catch (ex) { alert(errorText(ex)); }
  }

  async function load() {
    let data;
    try { data = await api(`/api/events/${eventId}/gallery`); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    main.replaceChildren(
      h('div', { class: 'row between' }, h('span', {}), h('a', { class: 'btn', href: `/api/events/${eventId}/photos.zip` }, t('gallery.zip'))),
      h('h1', {}, data.event.logoUrl ? h('img', { class: 'event-logo', src: data.event.logoUrl, alt: '' }) : '', `${t('gallery.title')}: ${data.event.name}`),
      h('p', { class: 'muted' }, t('gallery.retention', { days: data.event.retentionDays })),
      data.sessions.length
        ? h('div', {}, data.sessions.map((s) => h('div', { class: 'card session' },
          h('div', { class: 'row between' },
            h('span', { class: 'muted' }, `${fmtTime(s.createdAt)} · ${t('gallery.emails', { n: s.emailsSent })}`),
            h('button', { class: 'danger', onclick: () => removeSession(s.id) }, t('common.delete'))),
          h('div', { class: 'thumbs' }, s.photos.map((p) => h('figure', {},
            h('a', { href: `/api/photos/${p.id}/web`, target: '_blank', rel: 'noopener' },
              h('img', { src: `/api/photos/${p.id}/web`, loading: 'lazy', alt: '' })),
            h('figcaption', {},
              p.hasOriginal
                ? h('a', { href: `/api/photos/${p.id}/original` }, `${t('gallery.original')} (${p.w && p.h ? `${p.w}×${p.h}, ` : ''}${fmtBytes(p.origBytes)})`)
                : fmtBytes(p.webBytes))))))))
        : h('p', { class: 'muted' }, t('gallery.empty')),
    );
  }
  load();
})();
