'use strict';

(async () => {
  const { t, h } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  const v = await (await fetch('/api/version')).json();
  let log = '';
  try { log = await (await fetch('/api/changelog')).text(); } catch { /* optional */ }
  main.replaceChildren(
    h('h1', {}, t('about.title')),
    h('div', { class: 'card' },
      h('p', {}, h('strong', {}, `${t('about.version')}: `), `v${v.version}`),
      h('p', {}, h('strong', {}, `${t('about.build')}: `), v.build)),
    h('h2', {}, t('about.changelog')),
    h('pre', {}, log),
  );
})();
