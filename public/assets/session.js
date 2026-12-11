'use strict';

// Public page behind the QR code: the guest's photos from one session.
(async () => {
  const { t, h, fmtTime } = PB;
  const main = document.getElementById('main');
  const token = location.pathname.split('/')[2];
  let data;
  try {
    const res = await fetch(`/api/s/${encodeURIComponent(token)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('nf');
    data = await res.json();
  } catch {
    await PB.initI18n();
    main.replaceChildren(h('img', { class: 'logo', src: '/brand/SAEM_logo_reverse.svg', alt: 'SAEM' }), h('p', {}, t('session.not_found')));
    return;
  }
  await PB.initI18n(data.event.lang);
  Themes.apply(data.event.theme, { top: '0px' });
  document.title = `${t('session.title')} - ${data.event.name}`;
  main.replaceChildren(
    h('img', { class: 'logo', src: data.event.logoUrl || '/brand/SAEM_logo_reverse.svg', alt: '' }),
    h('h1', {}, t('session.title')),
    h('p', { class: 'muted' }, data.event.name),
    data.extras && (data.extras.strip || data.extras.gif) ? h('div', { class: 'sharegrid' },
      data.extras.strip ? h('figure', {}, h('img', { src: `/x/${token}/strip`, alt: '' }), h('a', { class: 'btn primary', href: `/x/${token}/strip` }, t('session.download_strip'))) : '',
      data.extras.gif ? h('figure', {}, h('img', { src: `/x/${token}/gif`, alt: '' }), h('a', { class: 'btn primary', href: `/x/${token}/gif` }, t('session.download_gif'))) : '') : '',
    h('div', { class: 'sharegrid' }, data.photos.map((p) => h('figure', {},
      h('img', { src: `/p/${p.token}`, alt: '', loading: 'lazy' }),
      h('a', { class: 'btn primary', href: `/p/${p.token}`, download: `photo-${p.idx}.jpg` }, t('session.download')),
      p.hasOriginal ? h('a', { class: 'btn', href: `/o/${p.token}` }, t('session.download_original')) : ''))),
    data.photos.length > 1 ? h('p', {}, h('a', { class: 'btn primary', href: `/api/s/${token}/photos.zip` }, t('session.download_all'))) : '',
    h('p', { class: 'muted' }, t('session.expires', { time: fmtTime(data.expiresAt) })),
  );
})();
