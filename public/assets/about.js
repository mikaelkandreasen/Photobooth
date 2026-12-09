'use strict';

(async () => {
  const { t, h, api, errorText } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  const v = await (await fetch('/api/version')).json();
  let log = '';
  try { log = await (await fetch('/api/changelog')).text(); } catch { /* optional */ }

  const mail = await api('/api/mail/status').catch(() => ({ configured: false }));
  const result = h('p', { class: 'msg', role: 'status' });
  const to = h('input', { type: 'email', required: true, maxlength: 254, autocomplete: 'email' });
  const send = h('button', { class: 'primary', type: 'submit' }, t('about.mail_test_send'));
  const form = h('form', {}, h('label', {}, t('about.mail_test_label')), to, h('p', {}, send), result);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    send.disabled = true;
    result.className = 'msg muted';
    result.textContent = t('common.loading');
    try {
      const r = await api('/api/mail/test', { method: 'POST', body: { to: to.value } });
      result.className = r.status === 'skipped' ? 'msg muted' : 'msg ok';
      result.textContent = r.status === 'skipped' ? t('about.mail_test_skipped') : t('about.mail_test_ok');
    } catch (ex) {
      result.className = 'msg error';
      let detail = '';
      try { detail = ex.detail || ''; } catch { /* none */ }
      result.textContent = `${t('about.mail_test_failed')} ${detail || errorText(ex)}`;
    } finally { send.disabled = false; }
  });

  main.replaceChildren(
    h('h1', {}, t('about.title')),
    h('div', { class: 'card' },
      h('p', {}, h('strong', {}, `${t('about.version')}: `), `v${v.version}`),
      h('p', {}, h('strong', {}, `${t('about.build')}: `), v.build)),
    h('h2', {}, t('about.mail')),
    h('div', { class: 'card' },
      h('p', { class: mail.configured ? 'ok' : 'error' }, mail.configured ? t('about.mail_ok', { from: mail.from }) : t('about.mail_missing')),
      form),
    h('h2', {}, t('about.changelog')),
    h('pre', {}, log),
  );
})();
