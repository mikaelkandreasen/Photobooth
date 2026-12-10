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
  Themes.apply(event.theme, { top: '4.4rem' });
  document.getElementById('adm').href = `/login?next=%2Fadmin&back=${encodeURIComponent(`/booth/${eventId}`)}`; // lets a mistaken tap return to the booth
  galBtn.href = `/booth/${eventId}/gallery`;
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
    if (mode === 'result') showReady();
    if (mode === 'ready') runSession();
  });
  ['pointerdown', 'keydown', 'input'].forEach((ev) => stage.addEventListener(ev, armIdle));
  let session = null;
  const waiters = new Map();
  const previewImg = h('img', { class: 'preview', alt: '', hidden: true });
  const overlay = h('div', { class: 'overlay' });

  document.getElementById('fs').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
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

  async function runSession() {
    if (mode !== 'ready') return;
    setMode('run');
    const photos = [];
    try {
      const s = await api(`/api/booth/${code}/sessions`, { method: 'POST' });
      session = s.sessionId;
      share = s.shareToken ? (s.shareUrl || `${location.origin}/s/${s.shareToken}`) : null;
      if (Number.isInteger(s.pressCount)) { presses = s.pressCount; updateCount(); }
      for (let i = 1; i <= event.shots; i++) {
        await countdown(event.countdown, i);
        setOverlay(h('div', { class: 'big' }, t('booth.smile')));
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
    let qrBox = '';
    if (share) {
      try { qrBox = h('div', { class: 'qrbox' }, h('img', { src: QR.svgUri(share), alt: '' }), h('p', {}, t('booth.qr_title'))); } catch { /* link too long for the QR encoder: skip */ }
    }
    stage.replaceChildren(
      h('h1', {}, t('booth.result.title')),
      h('div', { class: 'results' }, photos.map((p) => h('img', { src: `/p/${p.token}`, alt: '' }))),
      h('div', { class: 'resultrow' }, form, qrBox),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: retake }, t('booth.retake')),
        h('button', { type: 'button', onclick: showReady }, t('booth.done'))),
    );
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
