'use strict';

// Guest-facing gallery shown on the booth screen: touch friendly, web-sized photos only.
(async () => {
  const { api, h, errorText } = PB;
  const eventId = location.pathname.split('/')[2];
  const stage = document.getElementById('stage');
  document.getElementById('back').href = `/booth/${eventId}`;
  document.getElementById('shoot').href = `/booth/${eventId}`;
  let data;
  try {
    data = await api(`/api/events/${eventId}/booth-gallery`);
  } catch (ex) {
    await PB.initI18n();
    stage.replaceChildren(h('p', { class: 'big' }, errorText(ex)));
    return;
  }
  await PB.initI18n(data.event.lang);
  const { t } = PB;
  document.title = `${t('booth.gallery')} - ${data.event.name}`;
  if (data.event.logoUrl) document.body.classList.add('biglogo');
  Themes.apply(data.event.theme, { top: 'calc(var(--logoh) + 1.4rem)' });
  document.getElementById('logo').src = data.event.logoUrl || '/brand/SAEM_logo_reverse.svg';
  document.getElementById('status').textContent = data.event.name;

  const lb = document.getElementById('lb');
  const lbimg = document.getElementById('lbimg');
  let cur = 0;
  const src = (i) => `/api/photos/${data.photos[i].id}/web`;
  const show = (i) => { cur = (i + data.photos.length) % data.photos.length; lbimg.src = src(cur); lb.hidden = false; };
  const hide = () => { lb.hidden = true; lbimg.removeAttribute('src'); };
  document.getElementById('lbclose').addEventListener('click', hide);
  document.getElementById('lbprev').addEventListener('click', (e) => { e.stopPropagation(); show(cur - 1); });
  document.getElementById('lbnext').addEventListener('click', (e) => { e.stopPropagation(); show(cur + 1); });
  lb.addEventListener('click', hide);
  // swipe left/right in the viewer
  let x0 = null;
  lb.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 60) show(cur + (dx < 0 ? 1 : -1));
  });
  document.addEventListener('keydown', (e) => {
    if (lb.hidden) return;
    if (e.key === 'Escape') hide(); else if (e.key === 'ArrowLeft') show(cur - 1); else if (e.key === 'ArrowRight') show(cur + 1);
  });

  stage.replaceChildren(
    h('h1', {}, t('booth.gallery')),
    data.photos.length
      ? h('div', { class: 'ggrid' }, data.photos.map((p, i) => h('button', { type: 'button', class: 'gthumb', onclick: () => show(i), 'aria-label': String(i + 1) },
        h('img', { src: src(i), loading: 'lazy', alt: '' }))))
      : h('p', { class: 'muted' }, t('gallery.empty')),
  );
})();
