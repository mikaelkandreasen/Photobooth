'use strict';

// Public album: /a/<secret token>. Everyone with the link sees the event's visible photos and videos and can download them.
(async () => {
  const { t, api, h, errorText, fmtBytes } = PB;
  const token = location.pathname.split('/')[2];
  let cid = ''; try { cid = localStorage.getItem('pb_cid') || ''; } catch { /* private mode */ }
  const q = cid ? `cid=${cid}` : '';
  const base = `/api/album/${encodeURIComponent(token)}`;
  const withQ = (u, first = '?') => (q ? `${u}${first}${q}` : u);
  const main = document.getElementById('main');
  let photos = []; let videos = []; let more = false; let offset = 0; let ev = null;
  let box = null; let at = 0;

  const grid = h('div', { class: 'albumgrid' });
  const moreBtn = h('button', { type: 'button', hidden: true, onclick: () => loadMore() }, t('album.more'));
  async function loadMore() {
    moreBtn.disabled = true;
    try { const d = await api(`${base}?offset=${offset}${q ? `&${q}` : ''}`); add(d.photos); more = d.more; moreBtn.hidden = !more; } catch (ex) { alert(errorText(ex)); }
    moreBtn.disabled = false;
  }
  function add(list) {
    for (const p of list) {
      const i = photos.length; photos.push(p); offset++;
      grid.append(h('button', { type: 'button', class: 'albumtile', onclick: () => open(i) }, h('img', { src: withQ(`${base}/photo/${p.id}`), alt: '', loading: 'lazy' }), p.who ? h('span', {}, p.who) : ''));
    }
  }

  function open(i) {
    at = i;
    close();
    const img = h('img', { alt: '' });
    const who = h('p', { class: 'who' });
    const dl = h('a', { class: 'btn primary', download: '' }, t('album.download_photo'));
    const show = () => { const p = photos[at]; img.src = withQ(`${base}/photo/${p.id}`); dl.href = withQ(`${base}/original/${p.id}`); who.textContent = p.who || ''; };
    const step = (d) => { at = (at + d + photos.length) % photos.length; show(); };
    box = h('div', { class: 'albumbox', role: 'dialog', onclick: (e) => { if (e.target === box) close(); } },
      h('button', { type: 'button', class: 'nav prev', 'aria-label': t('album.prev'), onclick: () => step(-1) }, '‹'), img,
      h('button', { type: 'button', class: 'nav next', 'aria-label': t('album.next'), onclick: () => step(1) }, '›'),
      h('div', { class: 'bar' }, who, dl, h('button', { type: 'button', onclick: close }, t('common.close'))));
    box.onkeydown = null;
    document.body.append(box); show();
  }
  function close() { if (box) { box.remove(); box = null; } }
  addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') box.querySelector('.prev').click();
    else if (e.key === 'ArrowRight') box.querySelector('.next').click();
  });

  let d;
  try { d = await api(withQ(base)); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
  await PB.initI18n(d.event.lang);
  Themes.apply(d.event.theme, { top: '0px' });
  document.title = d.event.name;
  ev = d.event; videos = d.videos; more = d.more;
  add(d.photos); moreBtn.hidden = !more;
  main.replaceChildren(
    ev.logoUrl ? h('img', { class: 'logo', src: ev.logoUrl, alt: '', style: 'max-height:140px' }) : '',
    h('h1', {}, ev.name),
    h('p', { class: 'row' },
      photos.length ? h('a', { class: 'btn primary', href: withQ(`${base}/photos.zip`) }, t('album.download_all')) : '',
      ev.uploadUrl ? h('a', { class: 'btn', href: ev.uploadUrl }, t('album.add_yours')) : ''),
    photos.length || videos.length ? '' : h('p', { class: 'muted' }, t(ev.ownOnly ? 'album.empty_own' : 'album.empty')),
    ev.ownOnly ? h('p', { class: 'muted' }, t('album.own_note')) : '',
    videos.length ? h('section', {}, h('h2', {}, t('album.videos')), h('div', { class: 'albumvideos' }, videos.map((v) => h('figure', {},
      h('video', { src: withQ(`${base}/video/${v.id}`), controls: true, preload: 'metadata', playsinline: true }),
      h('figcaption', {}, `${v.who} · ${fmtBytes(v.bytes)} · `, h('a', { href: `${base}/video/${v.id}?dl=1${q ? `&${q}` : ''}` }, t('album.download_video')))))), photos.length ? h('h2', {}, t('album.photos')) : '') : '',
    grid, h('p', {}, moreBtn));
})();
