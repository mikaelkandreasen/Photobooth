'use strict';

// TV display for an event: ?mode=slides (default) or ?mode=mosaic, ?secs=8 seconds per slide.
// Secret address = the event's display feed token. Reads only the visible (not hidden) web photos.
(async () => {
  const { h, t } = PB;
  const token = location.pathname.split('/')[2];
  const q = new URLSearchParams(location.search);
  const mosaic = q.get('mode') === 'mosaic';
  const secs = Math.min(60, Math.max(3, Number(q.get('secs')) || 8));
  const stage = document.getElementById('stage');
  const feed = `/api/display/${encodeURIComponent(token)}`;
  let first = true;
  let known = new Set();
  let photos = [];
  let cur = 0; let timer = null;

  async function poll() {
    let d;
    try { const r = await fetch(`${feed}/photos?limit=${mosaic ? 120 : 60}`, { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); d = await r.json(); } catch { return false; }
    if (first) {
      await PB.initI18n(d.event.lang);
      Themes.apply(d.event.theme, { top: '0px' });
      document.title = `${d.event.name} – live`;
      if (d.event.logoUrl) stage.parentNode.append(h('img', { class: 'livelogo', src: d.event.logoUrl, alt: '' }));
    }
    if (d.event.voting && !document.getElementById('voteqr')) { try { stage.parentNode.append(h('div', { id: 'voteqr', class: 'voteqr' }, h('img', { src: QR.svgUri(`${location.origin}/vote/${token}`), alt: '' }), h('p', {}, t('vote.scan')))); } catch { /* link too long */ } }
    const fresh = d.photos.filter((p) => !known.has(p.id));
    d.photos.forEach((p) => known.add(p.id));
    photos = d.photos;
    if (mosaic) drawMosaic(fresh.map((p) => p.id)); else slides(fresh.length && !first ? fresh[0].id : null);
    first = false;
    return true;
  }

  function drawMosaic(freshIds) {
    if (!photos.length) { stage.replaceChildren(h('p', { class: 'livewait' }, '📷')); return; }
    const W = innerWidth; const H = innerHeight; const n = photos.length;
    const cols = Math.max(1, Math.ceil(Math.sqrt(n * (W / H) / 0.75)));
    const rows = Math.ceil(n / cols);
    stage.style.cssText = `display:grid;grid-template-columns:repeat(${cols},1fr);grid-template-rows:repeat(${rows},1fr);gap:4px;padding:4px`;
    stage.replaceChildren(...photos.map((p) => h('img', { class: `tile${freshIds.includes(p.id) && !first ? ' pop' : ''}`, src: `${feed}/photo/${p.id}`, alt: '' })));
  }

  function slides(jumpTo) {
    stage.style.cssText = '';
    if (!photos.length) { stage.replaceChildren(h('p', { class: 'livewait' }, '📷')); return; }
    if (jumpTo) cur = photos.findIndex((p) => p.id === jumpTo);
    if (cur < 0 || cur >= photos.length) cur = 0;
    show();
  }
  function show() {
    clearTimeout(timer);
    const p = photos[cur];
    const img = h('img', { class: 'slide', src: `${feed}/photo/${p.id}`, alt: '' });
    img.onload = () => { stage.replaceChildren(img); requestAnimationFrame(() => img.classList.add('in')); };
    timer = setTimeout(() => { cur = (cur + 1) % photos.length; show(); }, secs * 1000);
  }

  await poll();
  setInterval(poll, 6000);
  addEventListener('resize', () => { if (mosaic) drawMosaic([]); });
})();
