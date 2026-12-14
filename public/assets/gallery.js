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

  const filt = { q: '', fav: false, hidden: false, who: '' };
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

  // Browser upload: every picture becomes a JPEG web copy (max 1920 px) and an original (the file itself when it is a JPEG)
  async function uploadFiles(files, log) {
    const jpeg = (cv, q) => new Promise((res) => cv.toBlob(res, 'image/jpeg', q));
    const post = (url, blob) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }).then((r) => { if (!r.ok) throw new Error(String(r.status)); });
    let ok = 0; const failed = [];
    for (const f of files) {
      const line = h('p', { class: 'muted' }, `${f.name} …`);
      log.append(line);
      try {
        if (!f.type.startsWith('image/')) throw new Error(t('upload.not_image'));
        const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
        const draw = (max) => { const s = Math.min(1, max / Math.max(bmp.width, bmp.height)); const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s); cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height); return cv; };
        const web = await jpeg(draw(1920), 0.85);
        const orig = f.type === 'image/jpeg' && f.size <= 38 * 1024 * 1024 ? f : await jpeg(draw(8000), 0.92);
        const w = bmp.width; const hh = bmp.height; bmp.close();
        const slot = await api(`/api/events/${eventId}/uploads`, { method: 'POST', body: {} });
        await post(`/api/events/${eventId}/uploads/${slot.photoId}?variant=web`, web);
        await post(`/api/events/${eventId}/uploads/${slot.photoId}?variant=orig&w=${w}&h=${hh}`, orig);
        line.textContent = `✓ ${f.name}`; ok++;
      } catch (ex) { line.className = 'error'; line.textContent = `✗ ${f.name}: ${ex.message || ex}`; failed.push(line.textContent); }
    }
    return { ok, failed };
  }

  async function load() {
    let data;
    try { data = await api(`/api/events/${eventId}/gallery`); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    main.replaceChildren(
      h('div', { class: 'row between' }, h('span', {}), h('span', {}, h('a', { class: 'btn', href: `/api/events/${eventId}/album`, target: '_blank', rel: 'noopener' }, t('gallery.album')), ' ', h('a', { class: 'btn', href: `/api/events/${eventId}/photos.zip` }, t('gallery.zip')))),
      h('h1', {}, data.event.logoUrl ? h('img', { class: 'event-logo', src: data.event.logoUrl, alt: '' }) : '', `${t('gallery.title')}: ${data.event.name}`),
      h('p', { class: 'muted' }, t('gallery.retention', { days: data.event.retentionDays })),
      (() => {
        const log = h('div', {});
        const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
        const drop = h('div', { class: 'card dropzone', tabindex: 0 }, h('strong', {}, t('upload.title')), h('p', { class: 'muted' }, t('upload.hint')),
          h('button', { type: 'button', onclick: () => input.click() }, t('upload.choose')), input, log);
        const go = async (files) => { const r = await uploadFiles([...files], log); if (r.ok) await load(); if (r.failed.length) alert(r.failed.join('\n')); };
        input.addEventListener('change', () => { go(input.files); input.value = ''; });
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); go(e.dataTransfer.files); });
        return drop;
      })(),
      h('div', { class: 'row' },
        h('input', { type: 'search', placeholder: t('gallery.search'), value: filt.q, oninput: (e) => { filt.q = e.target.value; render(data); } }),
        h('label', {}, h('input', { type: 'checkbox', checked: filt.fav, onchange: (e) => { filt.fav = e.target.checked; render(data); } }), ' ★ ', t('gallery.only_fav')),
        h('label', {}, h('input', { type: 'checkbox', checked: filt.hidden, onchange: (e) => { filt.hidden = e.target.checked; render(data); } }), ' ', t('gallery.only_hidden'))),
      h('div', { id: 'uploaders' }),
      h('div', { id: 'videos' }),
      h('div', { id: 'sessions' }),
      h('div', { id: 'results' }),
    );
    render(data);
    results();
  }

  function render(data) {
    const who = filt.who.toLowerCase();
    document.getElementById('uploaders').replaceChildren(...(data.uploaders && data.uploaders.length ? [h('div', { class: 'card' }, h('h2', {}, t('share.uploaders_title')),
      h('div', { class: 'row' }, h('button', { type: 'button', class: filt.who ? '' : 'primary', onclick: () => { filt.who = ''; render(data); } }, t('share.everyone')), ' ', h('a', { class: 'btn', href: `/api/events/${eventId}/by-uploader.zip` }, t('share.zip_sorted'))),
      h('ul', { class: 'uploaders' }, data.uploaders.map((u) => h('li', {}, h('button', { type: 'button', class: who === u.name.toLowerCase() ? 'primary' : '', onclick: () => { filt.who = u.name; render(data); } }, u.name), ` ${t('share.count', { p: u.photos, v: u.videos })} `,
        h('a', { href: `/api/events/${eventId}/by-uploader.zip?name=${encodeURIComponent(u.name)}` }, t('share.zip_one'))))))] : []));
    const vids = (data.videos || []).filter((v) => !who || v.uploader.toLowerCase() === who);
    document.getElementById('videos').replaceChildren(...(vids.length ? [h('div', { class: 'card' }, h('h2', {}, t('share.videos_title')), h('div', { class: 'albumvideos' }, vids.map((v) => h('figure', { style: v.hidden ? 'opacity:.45' : '' },
        h('video', { src: `/api/videos/${v.id}/file`, controls: true, preload: 'metadata', playsinline: true }),
        h('figcaption', {}, `${v.uploader} · ${fmtBytes(v.bytes)} · ${fmtTime(v.createdAt)} `,
          h('button', { type: 'button', onclick: async () => { try { await api(`/api/videos/${v.id}/flags`, { method: 'PUT', body: { hidden: !v.hidden } }); load(); } catch (ex) { alert(errorText(ex)); } } }, v.hidden ? t('gallery.show') : t('gallery.hide')), ' ',
          h('button', { type: 'button', class: 'danger', onclick: async () => { if (!confirm(t('gallery.confirm_delete'))) return; try { await api(`/api/videos/${v.id}`, { method: 'DELETE' }); load(); } catch (ex) { alert(errorText(ex)); } } }, t('common.delete')))))))] : []));
    const q = filt.q.trim().toLowerCase();
    const sessions = data.sessions.map((s) => ({ ...s, photos: s.photos.filter((p) => (!filt.fav || p.favorite) && (!filt.hidden || p.hidden)) }))
      .filter((s) => s.photos.length && (!who || (s.guestName || '').toLowerCase() === who) && (!q || (s.message || '').toLowerCase().includes(q) || (s.guestName || '').toLowerCase().includes(q) || fmtTime(s.createdAt).toLowerCase().includes(q)));
    document.getElementById('sessions').replaceChildren(
      ...(sessions.length
        ? [h('div', {}, sessions.map((s) => h('div', { class: 'card session' },
          h('div', { class: 'row between' },
            h('span', { class: 'muted' }, `${fmtTime(s.createdAt)}${s.uploaded ? ` · ${t('upload.badge')}` : ''}${s.guestName ? ` · ${s.guestName}` : ''}${s.challenge ? ` · 🎯 ${s.challenge}` : ''}${s.message ? ` · “${s.message}”` : ''} · ${t('gallery.emails', { n: s.emailsSent })}`),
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
