'use strict';

// Guest voting page: /vote/<display feed token>. One vote per challenge per phone (a random id kept in the browser).
(async () => {
  const { t, api, h, errorText } = PB;
  const token = location.pathname.split('/')[2];
  const main = document.getElementById('main');
  let voter = null;
  try { voter = localStorage.getItem('pb_voter'); } catch { /* private mode */ }
  if (!voter) {
    voter = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 32);
    try { localStorage.setItem('pb_voter', voter); } catch { /* still works for this visit */ }
  }
  let inited = false;

  async function load() {
    let d;
    try { d = await api(`/api/vote/${encodeURIComponent(token)}?v=${encodeURIComponent(voter)}`); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    if (!inited) { await PB.initI18n(d.event.lang); Themes.apply(d.event.theme, { top: '0px' }); document.title = `${t('vote.title')} – ${d.event.name}`; inited = true; }
    main.replaceChildren(
      d.event.logoUrl ? h('img', { class: 'logo', src: d.event.logoUrl, alt: '', style: 'max-height:120px' }) : '',
      h('h1', {}, t('vote.title')), h('p', { class: 'muted' }, d.event.name),
      d.event.voting ? h('p', {}, t('vote.how')) : h('p', { class: 'error' }, t('vote.closed')),
      ...(d.challenges.length ? d.challenges.map((c) => h('section', { class: 'card' },
        h('h2', {}, c.title),
        c.entries.length ? h('div', { class: 'sharegrid' }, c.entries.map((e) => h('figure', {},
          h('img', { src: `/api/display/${encodeURIComponent(token)}/photo/${e.photoId}`, alt: '', loading: 'lazy' }),
          e.name ? h('figcaption', {}, e.name) : '',
          d.event.voting ? h('button', { type: 'button', class: d.mine[c.id] === e.sessionId ? 'primary' : '', onclick: async () => {
            try { await api(`/api/vote/${encodeURIComponent(token)}`, { method: 'POST', body: { voter, sessionId: e.sessionId } }); load(); } catch (ex) { alert(errorText(ex)); }
          } }, d.mine[c.id] === e.sessionId ? `✓ ${t('vote.voted')}` : t('vote.vote')) : ''))) : h('p', { class: 'muted' }, t('vote.no_entries')))) : [h('p', { class: 'muted' }, t('vote.none'))]),
    );
  }
  await PB.initI18n();
  load();
})();
