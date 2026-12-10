'use strict';

(async () => {
  const { t, api, h, errorText } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  main.classList.add('wide');
  const day = (ms) => (ms ? new Date(ms).toLocaleDateString(PB.getLang() === 'da' ? 'da-DK' : 'en-GB') : '–');

  async function load() {
    let data;
    try { data = await api('/api/archive'); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    main.replaceChildren(
      h('div', { class: 'row between' }, h('h1', {}, t('archive.title')), h('a', { class: 'btn', href: '/admin' }, '← ' + t('archive.back'))),
      h('p', { class: 'muted' }, t('archive.intro')),
      data.events.length
        ? h('div', { class: 'card' }, h('table', {},
          h('thead', {}, h('tr', {}, ['archive.name', 'archive.closed', 'archive.archived', 'archive.photos', 'archive.emails', 'archive.owner', ''].map((k) => h('th', {}, k ? t(k) : '')))),
          h('tbody', {}, data.events.map((e) => h('tr', {},
            h('td', {}, e.logoUrl ? h('img', { class: 'event-logo', src: e.logoUrl, alt: '' }) : '', h('strong', {}, e.name)),
            h('td', {}, day(e.closedAt)), h('td', {}, day(e.archivedAt)), h('td', {}, String(e.photoCount)), h('td', {}, String(e.emailCount)), h('td', {}, e.ownerEmail || '–'),
            h('td', {}, h('button', { class: 'danger small', onclick: async () => {
              if (!confirm(t('archive.confirm_remove', { name: e.name }))) return;
              try { await api(`/api/archive/${e.id}`, { method: 'DELETE' }); load(); } catch (ex) { alert(errorText(ex)); }
            } }, t('archive.remove'))))))))
        : h('p', { class: 'muted' }, t('archive.empty')),
    );
  }
  load();
})();
