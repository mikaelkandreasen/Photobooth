'use strict';

// Guest upload page: /u/<secret token>. Name first, then photos and videos from the phone or computer.
(async () => {
  const { t, api, h, errorText, fmtBytes } = PB;
  const token = location.pathname.split('/')[2];
  const base = `/api/upload/${encodeURIComponent(token)}`;
  const main = document.getElementById('main');
  let d;
  try { d = await api(base); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
  await PB.initI18n(d.event.lang);
  Themes.apply(d.event.theme, { top: '0px' });
  document.title = d.event.name;

  let cid = ''; try { cid = localStorage.getItem('pb_cid') || ''; } catch { /* private mode */ }
  if (!/^[0-9a-f]{32}$/.test(cid)) { cid = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); try { localStorage.setItem('pb_cid', cid); } catch { /* ignore */ } }
  let saved = ''; try { saved = localStorage.getItem('pb_uploader') || ''; } catch { /* private mode */ }
  const nameIn = h('input', { type: 'text', maxlength: 60, autocomplete: 'name', placeholder: t('upload.your_name'), value: saved, required: true, style: 'font-size:1.2rem;width:100%;max-width:24rem' });
  const fileIn = h('input', { type: 'file', accept: 'image/*,video/*', multiple: true, hidden: true });
  const log = h('div', {});
  const err = h('p', { class: 'error', role: 'alert' });
  const choose = h('button', { type: 'button', class: 'primary big' }, t('upload.guest_choose'));

  const jpeg = (cv, q) => new Promise((res) => cv.toBlob(res, 'image/jpeg', q));
  const json = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; });
  const raw = (url, blob, type, onProgress) => new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('Content-Type', type);
    if (onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error((() => { try { return JSON.parse(x.responseText).error; } catch { return x.status; } })())));
    x.onerror = () => reject(new Error('network'));
    x.send(blob);
  });

  async function sendOne(f, name, line) {
    if (f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name)) {
      if (f.size > d.maxVideoBytes) throw new Error(t('upload.too_big', { mb: Math.round(d.maxVideoBytes / 1048576) }));
      await raw(`${base}/video?cid=${cid}&name=${encodeURIComponent(name)}&filename=${encodeURIComponent(f.name)}`, f, f.type || 'video/mp4', (p) => { line.textContent = `${f.name} … ${Math.round(p * 100)} %`; });
      return;
    }
    if (!f.type.startsWith('image/')) throw new Error(t('upload.not_image'));
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
    const draw = (max) => { const s = Math.min(1, max / Math.max(bmp.width, bmp.height)); const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s); cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height); return cv; };
    const web = await jpeg(draw(1920), 0.85);
    const orig = f.type === 'image/jpeg' && f.size <= 38 * 1048576 ? f : await jpeg(draw(8000), 0.92);
    const w = bmp.width; const hh = bmp.height; bmp.close();
    const slot = await json(`${base}/slot`, { name, cid });
    await raw(`${base}/photo/${slot.photoId}?variant=web`, web, 'image/jpeg');
    await raw(`${base}/photo/${slot.photoId}?variant=orig&w=${w}&h=${hh}`, orig, 'image/jpeg');
  }

  async function go(files) {
    err.textContent = '';
    const name = nameIn.value.replace(/\s+/g, ' ').trim();
    if (!name) { err.textContent = t('upload.name_needed'); nameIn.focus(); return; }
    try { localStorage.setItem('pb_uploader', name); } catch { /* ignore */ }
    choose.disabled = true;
    let ok = 0;
    for (const f of files) {
      const line = h('p', { class: 'muted' }, `${f.name} …`);
      log.prepend(line);
      try { await sendOne(f, name, line); line.className = 'ok'; line.textContent = `✓ ${f.name} (${fmtBytes(f.size)})`; ok++; } catch (ex) { line.className = 'error'; line.textContent = `✗ ${f.name}: ${ex.message || ex}`; }
    }
    choose.disabled = false;
    if (ok) err.className = 'ok', err.textContent = t('upload.thanks', { n: ok });
  }
  choose.addEventListener('click', () => { err.className = 'error'; if (!nameIn.value.trim()) { err.textContent = t('upload.name_needed'); nameIn.focus(); return; } fileIn.click(); });
  fileIn.addEventListener('change', () => { const fl = [...fileIn.files]; fileIn.value = ''; go(fl); });

  main.replaceChildren(
    d.event.logoUrl ? h('img', { class: 'logo', src: d.event.logoUrl, alt: '', style: 'max-height:140px' }) : '',
    h('h1', {}, d.event.name), h('p', {}, t('upload.guest_intro')),
    h('label', { for: 'nm' }, t('upload.your_name')), h('p', {}, Object.assign(nameIn, { id: 'nm' })),
    h('p', {}, choose, fileIn), h('p', { class: 'muted' }, t('upload.guest_hint', { mb: Math.round(d.maxVideoBytes / 1048576) })),
    err, log,
    d.albumUrl ? h('p', {}, h('a', { class: 'btn', href: d.albumUrl }, t('upload.see_album'))) : '');
})();
