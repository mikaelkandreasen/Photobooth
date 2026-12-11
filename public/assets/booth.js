'use strict';

// Booth display: shows the pairing code, the live preview relayed from the phone, runs the
// countdown, asks the phone to take the photo, and offers to email the result.
(async () => {
  const { api, h, errorText } = PB;
  const eventId = location.pathname.split('/')[2];
  const stage = document.getElementById('stage');
  const statusEl = document.getElementById('status');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let event;
  try {
    event = await api(`/api/events/${eventId}`);
  } catch (ex) {
    await PB.initI18n();
    stage.replaceChildren(h('p', { class: 'big' }, errorText(ex)));
    return;
  }
  await PB.initI18n(event.lang);
  const { t } = PB;
  const galBtn = document.getElementById('gal');
  if (event.logoUrl) document.body.classList.add('biglogo');
  Themes.apply(event.theme, { top: 'calc(var(--logoh) + 1.4rem)' });
  document.getElementById('adm').href = `/login?next=%2Fadmin&back=${encodeURIComponent(`/booth/${eventId}`)}`; // lets a mistaken tap return to the booth
  galBtn.href = `/booth/${eventId}/gallery`; // fallback; a normal click opens the in-page overlay instead
  galBtn.hidden = !event.boothGallery;
  document.getElementById('logo').src = event.logoUrl || '/brand/SAEM_logo_reverse.svg';

  let code = null;
  let es = null;
  let cameraOn = false;
  let mode = 'pair'; // pair | ready | run | result
  const homeBtn = document.getElementById('home');
  let idleTimer = null;
  const IDLE_MS = 120000;
  function armIdle() {
    clearTimeout(idleTimer);
    if (mode === 'result') idleTimer = setTimeout(() => { if (mode === 'result') showReady(); }, IDLE_MS);
  }
  const shoot = document.getElementById('shoot');
  function setMode(m) {
    mode = m;
    shoot.disabled = m === 'pair' || m === 'run';
    homeBtn.hidden = m !== 'result'; // always a way back to the start from the result screen
    clearTimeout(idleTimer);
    if (m === 'result') armIdle();
  }
  homeBtn.addEventListener('click', () => { if (mode === 'result') showReady(); });
  // The round camera button is always on screen: from the ready or result screen it starts a new photo.
  shoot.addEventListener('click', () => {
    if (typeof closeGallery === 'function') closeGallery();
    if (mode === 'result') showReady();
    if (mode === 'ready') runSession();
  });
  ['pointerdown', 'keydown', 'input'].forEach((ev) => stage.addEventListener(ev, armIdle));
  let session = null;
  const waiters = new Map();
  const previewImg = h('img', { class: 'preview', alt: '', hidden: true });
  const overlay = h('div', { class: 'overlay' });
  if (event.look && Looks.FILTERS[event.look.filter]) previewImg.style.filter = Looks.FILTERS[event.look.filter]; // the preview already shows the colour look

  // Fullscreen stays on until it is switched off here (or with Esc): the gallery opens on top of the booth in this
  // same page, because opening another page would end fullscreen. The Admin button is hidden while fullscreen.
  const fsBtn = document.getElementById('fs');
  fsBtn.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  });
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    document.body.classList.toggle('isfs', on);
    fsBtn.textContent = on ? t('booth.fullscreen_exit') : t('booth.fullscreen');
  });

  // --- gallery overlay (same page, so fullscreen is kept)
  let galleryLayer = null;
  let lightbox = null;
  const closeGallery = () => {
    if (galleryLayer) { galleryLayer.remove(); galleryLayer = null; }
    if (lightbox) { lightbox.remove(); lightbox = null; }
    galBtn.textContent = t('booth.gallery');
    galBtn.classList.remove('primary');
  };
  async function openGallery() {
    if (galleryLayer) { closeGallery(); return; }
    let data;
    try { data = await api(`/api/events/${eventId}/booth-gallery`); } catch (ex) { alert(errorText(ex)); return; }
    galBtn.textContent = t('booth.back_to_booth');
    galBtn.classList.add('primary');
    const photos = data.photos;
    let cur = 0;
    const lbimg = h('img', { alt: '' });
    lightbox = h('div', { class: 'lightbox' }, lbimg);
    const src = (i) => `/api/photos/${photos[i].id}/web`;
    const show = (i) => { cur = (i + photos.length) % photos.length; lbimg.src = src(cur); lightbox.hidden = false; };
    const hide = () => { lightbox.hidden = true; lbimg.removeAttribute('src'); };
    lightbox.hidden = true;
    lightbox.append(
      h('button', { type: 'button', class: 'lbclose', 'aria-label': 'Close', onclick: hide }, '×'),
      h('button', { type: 'button', class: 'lbnav prev', 'aria-label': 'Previous', onclick: (e) => { e.stopPropagation(); show(cur - 1); } }, '‹'),
      h('button', { type: 'button', class: 'lbnav next', 'aria-label': 'Next', onclick: (e) => { e.stopPropagation(); show(cur + 1); } }, '›'));
    lightbox.addEventListener('click', hide);
    let x0 = null;
    lightbox.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    lightbox.addEventListener('touchend', (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 60) show(cur + (dx < 0 ? 1 : -1));
    });
    galleryLayer = h('div', { class: 'galleryov' }, h('div', { class: 'gstage' },
      h('h1', {}, t('booth.gallery')),
      photos.length
        ? h('div', { class: 'ggrid' }, photos.map((p, i) => h('button', { type: 'button', class: 'gthumb', onclick: () => show(i), 'aria-label': String(i + 1) }, h('img', { src: src(i), loading: 'lazy', alt: '' }))))
        : h('p', { class: 'muted' }, t('gallery.empty'))));
    document.body.append(galleryLayer, lightbox);
  }
  galBtn.addEventListener('click', (e) => { e.preventDefault(); openGallery(); });

  // --- pause screen: after 3 minutes without touch the booth shows the event's photos (if the gallery is on for this
  // event), the time and the date. The photo changes every 45 s; a tap on the photo goes back to taking pictures.
  const qs = new URLSearchParams(location.search);
  const SAVER_IDLE_MS = (Number(qs.get('saveridle')) || (event.saver && event.saver.idleSec) || 180) * 1000; // global setting; the URL values are for testing
  const SAVER_SLIDE_MS = (Number(qs.get('saverslide')) || (event.saver && event.saver.slideSec) || 45) * 1000;
  let saver = null;
  let saverTimer = null;
  function armSaver() {
    clearTimeout(saverTimer);
    if (!saver) saverTimer = setTimeout(startSaver, SAVER_IDLE_MS);
  }
  ['pointerdown', 'keydown', 'wheel', 'input'].forEach((ev) => document.addEventListener(ev, () => { if (!saver) armSaver(); }, true));
  async function startSaver() {
    if (saver) return;
    if (mode === 'run') { armSaver(); return; } // never during a photo session
    let photos = [];
    if (event.boothGallery) { try { photos = (await api(`/api/events/${eventId}/booth-gallery`)).photos; } catch { /* clock only */ } }
    if (saver || mode === 'run') return;
    closeGallery();
    const lang = PB.getLang() === 'da' ? 'da-DK' : 'en-GB';
    const clock = h('div', { class: 'sv-time' });
    const date = h('div', { class: 'sv-date' });
    const tick = () => {
      const d = new Date();
      clock.textContent = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
      date.textContent = d.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    };
    tick();
    const clockTimer = setInterval(tick, 5000);
    let cur = photos.length ? Math.floor(Math.random() * photos.length) : 0;
    let rot = 0;
    let slideTimer = null;
    const img = h('img', { class: 'sv-img', alt: '' });
    const frame = h('div', { class: 'sv-frame' }, img);
    const setRot = (r) => { rot = ((r % 360) + 360) % 360; img.className = `sv-img r${rot}`; };
    const show = (i) => {
      if (!photos.length) return;
      cur = (i + photos.length) % photos.length;
      setRot(0);
      img.style.opacity = '0';
      img.onload = () => { img.style.opacity = '1'; };
      img.src = `/api/photos/${photos[cur].id}/web`;
    };
    const restart = () => { clearTimeout(slideTimer); if (photos.length > 1) slideTimer = setTimeout(() => { show(cur + 1); restart(); }, SAVER_SLIDE_MS); };
    const stop = (fn) => (e) => { e.stopPropagation(); fn(); restart(); };
    const exit = () => {
      clearTimeout(slideTimer); clearInterval(clockTimer);
      document.removeEventListener('keydown', onKey, true);
      saver.remove(); saver = null; armSaver();
    };
    const onKey = (e) => {
      if (e.key === 'ArrowLeft') show(cur - 1); else if (e.key === 'ArrowRight') show(cur + 1); else { exit(); return; }
      restart(); e.preventDefault(); e.stopPropagation();
    };
    const nav = (cls, label, txt, fn) => h('button', { type: 'button', class: cls, 'aria-label': label, onclick: stop(fn) }, txt);
    saver = h('div', { class: 'saver', onclick: exit },
      h('div', { class: 'sv-head' }, clock, date),
      event.logoUrl && photos.length ? h('img', { class: 'sv-corner', src: event.logoUrl, alt: '' }) : '',
      photos.length ? frame : h('img', { class: 'sv-logo', src: event.logoUrl || '/brand/SAEM_logo_reverse.svg', alt: '' }),
      photos.length > 1 ? nav('sv-nav prev', t('booth.saver_prev'), '‹', () => show(cur - 1)) : '',
      photos.length > 1 ? nav('sv-nav next', t('booth.saver_next'), '›', () => show(cur + 1)) : '',
      photos.length ? h('div', { class: 'sv-rot' },
        nav('', t('booth.saver_rotate_left'), '↶', () => setRot(rot - 90)),
        nav('', t('booth.saver_rotate_right'), '↷', () => setRot(rot + 90))) : '',
      h('div', { class: 'sv-hint' }, t('booth.saver_hint')));
    document.body.append(saver);
    document.addEventListener('keydown', onKey, true);
    show(cur); restart();
  }
  armSaver();
  // A USB/Bluetooth "big button" that sends Enter or Space works like the round camera button. Registered before the
  // pause screen's own key handler, so the press that wakes the pause screen only wakes it.
  document.addEventListener('keydown', (e) => {
    if (e.repeat || (e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.altKey || e.metaKey) return;
    if (saver || (galleryLayer && !galleryLayer.hidden) || (lightbox && !lightbox.hidden)) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    e.preventDefault();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // a focused button must not also fire
    if (mode === 'ready') runSession();
    else if (mode === 'result') showReady();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!lightbox || lightbox.hidden) return;
    if (e.key === 'Escape') lightbox.click();
    else if (e.key === 'ArrowLeft') lightbox.querySelector('.prev').click();
    else if (e.key === 'ArrowRight') lightbox.querySelector('.next').click();
  });
  try { navigator.wakeLock?.request('screen'); } catch { /* optional */ }

  let presses = event.pressCount || 0;
  const countEl = document.getElementById('count');
  function updateCount() {
    countEl.hidden = false;
    countEl.textContent = t('booth.count', { n: presses });
  }
  updateCount();

  const batteryEl = document.getElementById('battery');
  function updateBattery(b) {
    batteryEl.hidden = false;
    const low = b.level <= 20 && !b.charging;
    batteryEl.textContent = low ? t('booth.battery_low', { n: b.level }) : `${t('booth.battery', { n: b.level })}${b.charging ? ' ⚡' : ''}`;
    batteryEl.classList.toggle('warn', low);
  }
  let share = null;

  function updateStatus() {
    statusEl.textContent = `${event.name} · ${cameraOn ? t('booth.camera.connected') : t('booth.camera.disconnected')}`;
    statusEl.classList.toggle('on', cameraOn);
  }

  function showPairing() {
    setMode('pair');
    let qr = '';
    if (code) { try { qr = h('div', { class: 'qrbox' }, h('img', { src: QR.svgUri(`${location.origin}/c/${code}`), alt: '' }), h('p', {}, t('booth.pair.scan'))); } catch { /* skip */ } }
    stage.replaceChildren(
      h('h1', { class: 'big' }, t('booth.pair.title')),
      h('div', { class: 'pairwrap' },
        h('div', {},
          h('p', {}, t('booth.pair.step1')),
          h('p', { class: 'url' }, `${location.host}/c`),
          h('p', {}, t('booth.pair.step2')),
          h('div', { class: 'code' }, code || '······')),
        qr),
      h('p', { class: 'muted' }, t('booth.pair.waiting')),
    );
  }

  function setOverlay(...nodes) { overlay.replaceChildren(...nodes); }

  function showReady() {
    setMode('ready');
    session = null;
    setOverlay(h('p', { class: 'hint' }, t('booth.ready_hint')));
    stage.replaceChildren(previewImg, overlay);
  }

  function waitForPhoto(idx, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(idx);
        const e = new Error('timeout');
        e.code = 'timeout';
        reject(e);
      }, ms);
      waiters.set(idx, { resolve: (v) => { clearTimeout(timer); waiters.delete(idx); resolve(v); } });
    });
  }

  async function countdown(seconds, n) {
    const label = event.shots > 1 ? h('div', { class: 'sub' }, t('booth.shot_of', { n, total: event.shots })) : '';
    setOverlay(label, h('div', { class: 'big' }, t('booth.get_ready')));
    await sleep(900);
    for (let s = seconds; s >= 1; s--) {
      setOverlay(label, h('div', { class: 'count' }, String(s)));
      await sleep(1000);
    }
  }

  // Optional "who is this?" step before the countdown; resolves with the name, '' for skip, null for cancel
  function askName() {
    return new Promise((resolve) => {
      const input = h('input', { type: 'text', maxlength: 60, class: 'nameinput', placeholder: t('booth.name_placeholder'), autocomplete: 'off' });
      const done = (v) => { clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => done(null), 60000);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim()); });
      setOverlay(h('div', { class: 'namebox' },
        h('p', { class: 'hint' }, t('booth.name_prompt')), input,
        h('p', {}, h('button', { type: 'button', class: 'big', onclick: () => done(input.value.trim()) }, t('booth.name_go')), ' ',
          h('button', { type: 'button', onclick: () => done('') }, t('booth.name_skip')), ' ',
          h('button', { type: 'button', onclick: () => done(null) }, t('common.cancel')))));
      stage.replaceChildren(previewImg, overlay);
      setTimeout(() => input.focus(), 50);
    });
  }

  // "Pick a challenge" step: one big button per task, or just a photo; resolves with the challenge id, '' for none, null for cancel
  function pickChallenge() {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 60000);
      const done = (v) => { clearTimeout(timer); resolve(v); };
      setOverlay(h('div', { class: 'namebox' }, h('p', { class: 'hint' }, t('booth.challenge_pick')),
        ...event.challenges.map((c) => h('p', {}, h('button', { type: 'button', class: 'big', onclick: () => done(c.id) }, c.title))),
        h('p', {}, h('button', { type: 'button', onclick: () => done('') }, t('booth.challenge_none')), ' ', h('button', { type: 'button', onclick: () => done(null) }, t('common.cancel')))));
      stage.replaceChildren(previewImg, overlay);
    });
  }

  async function runSession() {
    if (mode !== 'ready') return;
    setMode('run');
    const photos = [];
    try {
      let guestName = '';
      if (event.askName) {
        guestName = await askName();
        if (guestName === null) { showReady(); return; }
      }
      let challengeId = '';
      if (event.challenges && event.challenges.length) {
        challengeId = await pickChallenge();
        if (challengeId === null) { showReady(); return; }
      }
      const chosen = (event.challenges || []).find((c) => c.id === challengeId);
      const s = await api(`/api/booth/${code}/sessions`, { method: 'POST', body: { guestName, challengeId } });
      session = s.sessionId;
      share = s.shareToken ? (s.shareUrl || `${location.origin}/s/${s.shareToken}`) : null;
      if (Number.isInteger(s.pressCount)) { presses = s.pressCount; updateCount(); }
      // the settings of the event as they are right now, so a change in the admin works without reloading the booth
      if (Number.isInteger(s.shots)) event.shots = s.shots;
      if (Number.isInteger(s.countdown)) event.countdown = s.countdown;
      for (let i = 1; i <= event.shots; i++) {
        await countdown(event.countdown, i);
        setOverlay(h('div', { class: 'big' }, t('booth.smile')), chosen ? h('p', { class: 'hint' }, chosen.title) : '');
        const wait = waitForPhoto(i, 90000);
        wait.catch(() => {});
        try {
          await api(`/api/booth/${code}/trigger`, { method: 'POST', body: { sessionId: session, idx: i } });
        } catch (ex) { waiters.delete(i); throw ex; }
        photos.push(await wait);
        setOverlay(h('div', { class: 'big' }, t('booth.processing')));
        if (i < event.shots) await sleep(1000);
      }
      showResult(photos);
      makeExtras(photos, session);
    } catch (err) {
      showError(err);
    }
  }

  function showError(err) {
    setMode('ready');
    const msg = err && err.code === 'timeout' ? t('error.timeout') : errorText(err);
    setOverlay(
      h('p', { class: 'big' }, msg),
      h('button', { class: 'primary startbtn', onclick: showReady }, t('common.back')),
    );
    if (!stage.contains(overlay)) stage.replaceChildren(previewImg, overlay);
  }

  function showResult(photos) {
    setMode('result');
    const msg = h('p', { class: 'msg', role: 'status' });
    const email = h('input', { type: 'email', inputmode: 'email', required: true, autocomplete: 'email', maxlength: 254, 'aria-label': t('booth.email.label'), placeholder: t('booth.email.label') });
    email.addEventListener('focus', () => setTimeout(() => email.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300));
    const consent = h('input', { type: 'checkbox', required: true });
    const send = h('button', { class: 'primary', type: 'submit' }, t('booth.email.send'));
    const form = h('form', { class: 'mail' },
      email,
      h('label', { class: 'check' }, consent, h('span', {}, t('booth.email.consent', { days: event.retentionDays }))),
      send, msg);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      msg.className = 'msg';
      msg.textContent = t('booth.email.sending');
      send.disabled = true;
      try {
        const r = await api(`/api/booth/${code}/email`, { method: 'POST', body: { sessionId: session, email: email.value, consent: consent.checked, lang: PB.getLang() } });
        msg.className = 'msg ok';
        msg.textContent = r.status === 'skipped' ? t('booth.email.skipped') : t('booth.email.sent');
      } catch (ex) {
        msg.className = 'msg error';
        msg.textContent = errorText(ex);
      } finally { send.disabled = false; }
    });
    let greeting = '';
    if (event.guestbook) {
      const ta = h('textarea', { maxlength: 300, rows: 2, class: 'greeting', placeholder: t('booth.greeting_placeholder'), 'aria-label': t('booth.greeting') });
      const gm = h('span', { class: 'msg' });
      const saveBtn = h('button', { type: 'button', onclick: async () => {
        try { await api(`/api/booth/${code}/sessions/${session}/message`, { method: 'POST', body: { message: ta.value } }); gm.className = 'msg ok'; gm.textContent = t('booth.greeting_saved'); } catch (ex) { gm.className = 'msg error'; gm.textContent = errorText(ex); }
      } }, t('booth.greeting_save'));
      ta.addEventListener('focus', () => setTimeout(() => ta.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300));
      greeting = h('div', { class: 'greetbox' }, h('label', {}, t('booth.greeting')), ta, h('p', {}, saveBtn, ' ', gm));
    }
    let qrBox = '';
    if (share) {
      try { qrBox = h('div', { class: 'qrbox' }, h('img', { src: QR.svgUri(share), alt: '' }), h('p', {}, t('booth.qr_title'))); } catch { /* link too long for the QR encoder: skip */ }
    }
    stage.replaceChildren(
      h('h1', {}, t('booth.result.title')),
      h('div', { class: 'results' }, photos.map((p) => h('img', { src: `/p/${p.token}`, alt: '' }))),
      greeting,
      h('div', { class: 'resultrow' }, form, qrBox),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: retake }, t('booth.retake')),
        h('button', { type: 'button', onclick: showReady }, t('booth.done'))),
    );
  }

  // Strip and GIF are composed here from the web photos and uploaded; they appear on the result screen when ready.
  async function makeExtras(photos, sid) {
    if (!(event.makeStrip && photos.length >= 2) && !(event.makeGif && photos.length >= 2)) return;
    const urls = photos.map((p) => `/p/${p.token}`);
    const slot = h('div', { class: 'extras' });
    const host = stage.querySelector('.results');
    if (host) host.after(slot);
    const date = new Date().toLocaleDateString(PB.getLang() === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const put = async (kind, blob, imgClass) => {
      if (sid !== session || mode !== 'result') return; // the guest has already moved on
      try { await fetch(`/api/booth/${code}/sessions/${sid}/extra?kind=${kind}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob }); } catch { /* the photos themselves are safe */ }
      const img = h('img', { src: URL.createObjectURL(blob), alt: '', class: imgClass });
      slot.append(img);
    };
    try {
      if (event.makeStrip) await put('strip', await Extras.makeStrip(urls, { title: event.name, date, logo: event.logoUrl }), 'extra-strip');
      if (event.makeGif) await put('gif', await Extras.makeGif(urls), 'extra-gif');
    } catch { /* composing is best effort */ }
  }

  async function retake() {
    const old = session;
    showReady();
    if (old) { try { await api(`/api/booth/${code}/sessions/${old}/discard`, { method: 'POST' }); } catch { /* best effort */ } }
    runSession();
  }

  function onCamera(connected) {
    cameraOn = connected;
    updateStatus();
    if (mode === 'pair' && connected) showReady();
    else if (mode === 'ready' && !connected) showPairing();
  }

  function connect() {
    es = new EventSource(`/api/booth/${code}/stream`);
    es.addEventListener('camera', (e) => onCamera(JSON.parse(e.data).connected));
    es.addEventListener('preview', (e) => { const d = JSON.parse(e.data); previewImg.src = `data:image/jpeg;base64,${d.img}`; previewImg.hidden = false; if (d.battery) updateBattery(d.battery); });
    es.addEventListener('photo', (e) => { const d = JSON.parse(e.data); waiters.get(d.idx)?.resolve(d); });
    es.onerror = () => {
      // CLOSED means the server refused the stream (e.g. restart or expired login): start over.
      if (es.readyState === EventSource.CLOSED) setTimeout(start, 3000);
    };
  }

  async function start() {
    try {
      es?.close();
      let saved = null;
      try { saved = localStorage.getItem(`pb_code_${eventId}`); } catch { /* optional */ }
      code = (await api(`/api/events/${eventId}/booth`, { method: 'POST', body: { code: saved } })).code;
      try { localStorage.setItem(`pb_code_${eventId}`, code); } catch { /* optional */ }
      cameraOn = false;
      updateStatus();
      if (mode !== 'run') showPairing();
      connect();
    } catch (ex) {
      stage.replaceChildren(h('p', { class: 'big' }, errorText(ex)));
      setTimeout(start, 5000);
    }
  }

  updateStatus();
  start();
})();
