'use strict';

(async () => {
  const { t, api, h, errorText } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  const email = h('input', { type: 'email', required: true, maxlength: 254, autocomplete: 'off', 'aria-label': t('privacy.email') });
  const out = h('div', {});
  const form = h('form', { class: 'card' }, h('label', {}, t('privacy.email')), email, h('p', {}, h('button', { class: 'primary', type: 'submit' }, t('privacy.search'))));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    out.replaceChildren();
    try {
      const r = await api('/api/privacy/search', { method: 'POST', body: { email: email.value } });
      if (!r.sessions && !r.mails) { out.replaceChildren(h('p', { class: 'muted' }, t('privacy.none'))); return; }
      const msg = h('p', { class: 'msg', role: 'status' });
      out.replaceChildren(
        h('div', { class: 'card' },
          h('p', {}, t('privacy.found', { sessions: r.sessions, photos: r.photos, mails: r.mails })),
          r.events.length ? h('p', { class: 'muted' }, t('privacy.events', { names: r.events.join(', ') })) : '',
          h('button', { class: 'danger', type: 'button', onclick: async () => {
            if (!confirm(t('privacy.confirm', { sessions: r.sessions, photos: r.photos }))) return;
            try {
              const d = await api('/api/privacy/delete', { method: 'POST', body: { email: email.value } });
              msg.className = 'msg ok'; msg.textContent = t('privacy.deleted', { sessions: d.sessions, photos: d.photos });
            } catch (ex) { msg.className = 'msg error'; msg.textContent = errorText(ex); }
          } }, t('privacy.delete')),
          msg));
    } catch (ex) { out.replaceChildren(h('p', { class: 'error' }, errorText(ex))); }
  });
  main.replaceChildren(h('h1', {}, t('privacy.title')), h('p', { class: 'muted' }, t('privacy.intro')), form, out,
    h('div', { class: 'card' }, h('h2', {}, t('privacy.backup_title')), h('ul', {}, ['privacy.b1', 'privacy.b2', 'privacy.b3', 'privacy.b4'].map((k) => h('li', {}, t(k))))));
})();
