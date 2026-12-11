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

  const filt = { q: '', fav: false, hidden: false };
  async function flag(p, patch) {
    try { await api(`/api/photos/${p.id}/flags`, { method: 'PUT', body: patch }); load(); } catch (ex) { alert(errorText(ex)); }
  }

  async function results() {
    const box = document.getElementById('results');
    if (!box) return;
    let r; try { r = await api(`/api/events/${eventId}/challenge-results`); } catch { return; }
    box.replaceChildren(...(r.challenges.some((c) => c.entries.length) ? [h('h2', {}, t('gallery.results')), ...r.challenges.map((c) => h('div', { class: 'card' }, h('h3', {}, c.title),
      c.entries.length ? h('div', { class: 'thumbs' }, c.entries.map((e, i) => h('figure', {}, h('img', { src: `/api/photos/${e.photoId}/web`, alt: '', loading: 'lazy' }),
        h('figcaption', {}, `${i === 0 && e.votes ? '🏆 ' : ''}${e.name || t('gallery.guest')} · ${t('gallery.votes', { n: e.votes })}`)))) : h('p', { class: 'muted' }, t('vote.no_entries'))))] : []));
  }

  async function load() {
    let data;
    try { data = await api(`/api/events/${eventId}/gallery`); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    main.replaceChildren(
      h('div', { class: 'row between' }, h('span', {}), h('span', {}, h('a', { class: 'btn', href: `/api/events/${eventId}/album`, target: '_blank', rel: 'noopener' }, t('gallery.album')), ' ', h('a', { class: 'btn', href: `/api/events/${eventId}/photos.zip` }, t('gallery.zip')))),
      h('h1', {}, data.event.logoUrl ? h('img', { class: 'event-logo', src: data.event.logoUrl, alt: '' }) : '', `${t('gallery.title')}: ${data.event.name}`),
      h('p', { class: 'muted' }, t('gallery.retention', { days: data.event.retentionDays })),
      h('div', { class: 'row' },
        h('input', { type: 'search', placeholder: t('gallery.search'), value: filt.q, oninput: (e) => { filt.q = e.target.value; render(data); } }),
        h('label', {}, h('input', { type: 'checkbox', checked: filt.fav, onchange: (e) => { filt.fav = e.target.checked; render(data); } }), ' ★ ', t('gallery.only_fav')),
        h('label', {}, h('input', { type: 'checkbox', checked: filt.hidden, onchange: (e) => { filt.hidden = e.target.checked; render(data); } }), ' ', t('gallery.only_hidden'))),
      h('div', { id: 'sessions' }),
      h('div', { id: 'results' }),
    );
    render(data);
    results();
  }

  function render(data) {
    const q = filt.q.trim().toLowerCase();
    const sessions = data.sessions.map((s) => ({ ...s, photos: s.photos.filter((p) => (!filt.fav || p.favorite) && (!filt.hidden || p.hidden)) }))
      .filter((s) => s.photos.length && (!q || (s.message || '').toLowerCase().includes(q) || (s.guestName || '').toLowerCase().includes(q) || fmtTime(s.createdAt).toLowerCase().includes(q)));
    document.getElementById('sessions').replaceChildren(
      ...(sessions.length
        ? [h('div', {}, sessions.map((s) => h('div', { class: 'card session' },
          h('div', { class: 'row between' },
            h('span', { class: 'muted' }, `${fmtTime(s.createdAt)}${s.guestName ? ` · ${s.guestName}` : ''}${s.challenge ? ` · 🎯 ${s.challenge}` : ''}${s.message ? ` · “${s.message}”` : ''} · ${t('gallery.emails', { n: s.emailsSent })}`),
            h('span', {}, s.strip ? [h('a', { class: 'btn', href: `/api/sessions/${s.id}/extra/strip` }, t('gallery.strip')), ' '] : '', s.gif ? [h('a', { class: 'btn', href: `/api/sessions/${s.id}/extra/gif` }, 'GIF'), ' '] : '', h('a', { class: 'btn', href: `/api/sessions/${s.id}/photos.zip` }, t('gallery.session_zip')), ' ',
              h('button', { class: 'danger', onclick: () => removeSession(s.id) }, t('common.delete')))),
          h('div', { class: 'thumbs' }, s.photos.map((p) => h('figure', { style: p.hidden ? 'opacity:.45' : '' },
            h('a', { href: `/api/photos/${p.id}/web`, target: '_blank', rel: 'noopener' },
              h('img', { src: `/api/photos/${p.id}/web`, loading: 'lazy', alt: '' })),
            h('figcaption', {},
              p.hasOriginal
                ? h('a', { href: `/api/photos/${p.id}/original` }, `${t('gallery.original')} (${p.w && p.h ? `${p.w}×${p.h}, ` : ''}${fmtBytes(p.origBytes)})`)
                : fmtBytes(p.webBytes),
              ' ',
              h('button', { type: 'button', title: t('gallery.favorite'), onclick: () => flag(p, { favorite: !p.favorite }) }, p.favorite ? '★' : '☆'),
              h('button', { type: 'button', onclick: () => flag(p, { hidden: !p.hidden }) }, p.hidden ? t('gallery.show') : t('gallery.hide')))))))))]
        : [h('p', { class: 'muted' }, t('gallery.empty'))]));
  }
  load();
})();
