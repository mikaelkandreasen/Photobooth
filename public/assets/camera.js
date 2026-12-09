'use strict';

// Phone camera page. Opens the rear camera, streams a small preview to the booth through the
// server, and when the booth says "capture" it takes a full-resolution photo (ImageCapture on
// Android Chrome), uploads a web-sized copy first for a fast result and then the original.
(async () => {
  const { t, h } = PB;
  await PB.initI18n();

  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const entry = $('entry');
  const stateEl = $('state');
  const subEl = $('sub');
  const resEl = $('res');
  const thumb = $('thumb');
  const flash = $('flash');
  const errEl = $('err');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* optional */ } },
  };
  // Random id that identifies this phone to the server, so it can always reconnect to its own booth
  // while another phone cannot take it over.
  let cid = store.get('pb_cid');
  if (!cid || !/^[A-Za-z0-9_-]{8,64}$/.test(cid)) {
    cid = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    store.set('pb_cid', cid);
  }
  const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // The code comes from the URL, else from the last successful pairing: reopening the page reconnects by itself.
  let code = cleanCode(location.pathname.split('/')[2]) || cleanCode(store.get('pb_code'));
  let facing = 'environment';
  let stream = null;
  let track = null;
  let es = null;
  let capturing = false;
  let watching = true;
  let running = false;
  let uploads = Promise.resolve();

  const setState = (text) => { stateEl.textContent = text; };
  const setSub = (text) => { subEl.textContent = text; };

  async function startCamera() {
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    track = stream.getVideoTracks()[0];
    video.srcObject = stream;
    await video.play().catch(() => {});
  }

  async function keepAwake() {
    try { await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
  setInterval(() => { if (running && document.visibilityState === 'visible') keepAwake(); }, 60000);

  // Once paired the phone is a fixed camera: the screen goes black (saves power, nothing to operate).
  // Tapping it shows the status for a few seconds.
  const dark = $('dark');
  let darkTimer = null;
  function darkenSoon(ms = 6000) {
    clearTimeout(darkTimer);
    darkTimer = setTimeout(() => { if (running) dark.hidden = false; }, ms);
  }
  dark.addEventListener('click', () => { dark.hidden = true; darkenSoon(10000); });

  async function takeFull() {
    if (track && 'ImageCapture' in window) {
      try {
        const ic = new ImageCapture(track);
        const caps = await ic.getPhotoCapabilities();
        const opts = {};
        if (caps.imageWidth && caps.imageHeight) {
          opts.imageWidth = caps.imageWidth.max;
          opts.imageHeight = caps.imageHeight.max;
        }
        const blob = await ic.takePhoto(opts);
        if (blob && blob.size && blob.type === 'image/jpeg') return blob;
      } catch { /* fall back to a video frame */ }
    }
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.95));
  }

  // Re-encoding through a canvas applies the EXIF rotation and strips metadata (e.g. GPS).
  async function makeWeb(blob) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const w = bmp.width;
    const hgt = bmp.height;
    const scale = Math.min(1, 1920 / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(hgt * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const web = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.85));
    return { web, w, h: hgt };
  }

  async function upload(photoId, variant, blob, extra = '') {
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const res = await fetch(`/api/camera/${code}/photo?photo=${photoId}&variant=${variant}${extra}`, {
          method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob,
        });
        if (res.ok || res.status === 409) return true; // 409 = already stored (retry after a lost response)
        if (res.status === 400 || res.status === 404 || res.status === 413) return false;
      } catch { /* network hiccup: retry */ }
      setSub(t('camera.upload_retry'));
      await sleep(1000 * 2 ** attempt);
    }
    return false;
  }

  async function onCapture(msg) {
    if (capturing) return;
    capturing = true;
    setState(t('camera.shooting'));
    try {
      flash.classList.add('on');
      setTimeout(() => flash.classList.remove('on'), 80);
      const orig = await takeFull();
      const { web, w, h: hgt } = await makeWeb(orig);
      thumb.src = URL.createObjectURL(web);
      thumb.style.display = 'block';
      resEl.textContent = t('camera.resolution', { w, h: hgt });
      setState(t('camera.uploading'));
      const ok = await upload(msg.photoId, 'web', web);
      setSub(ok ? t('camera.uploaded') : t('camera.upload_retry'));
      // The original follows in the background so the next shot is not delayed.
      uploads = uploads.then(() => upload(msg.photoId, 'orig', orig, `&w=${w}&h=${hgt}`));
    } catch (err) {
      console.error(err);
      setSub(t('common.error'));
    } finally {
      capturing = false;
      setState(t('camera.ready'));
      darkenSoon();
    }
  }

  async function previewLoop() {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    while (running) {
      if (!capturing && video.videoWidth) {
        c.width = 640;
        c.height = Math.round((640 * video.videoHeight) / video.videoWidth);
        ctx.drawImage(video, 0, 0, c.width, c.height);
        const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.55));
        try {
          const res = await fetch(`/api/camera/${code}/preview`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Client': cid }, body: blob });
          watching = !!(await res.json()).watching;
        } catch { /* ignore */ }
      }
      await sleep(watching ? 400 : 3000); // slow down when the booth is not looking
    }
  }

  function stop() {
    running = false;
    streamGen++;
    clearTimeout(darkTimer);
    dark.hidden = true;
    es?.close();
  }

  function showEntry(message) {
    stop();
    entry.style.display = 'flex';
    errEl.textContent = message || '';
  }

  async function connect() {
    errEl.textContent = '';
    entry.style.display = 'none';
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { showEntry(t('camera.insecure')); return; }
    try {
      await startCamera();
    } catch {
      showEntry(t('camera.permission'));
      return;
    }
    keepAwake();
    setState(t('camera.connecting'));
    openStream();
  }

  // EventSource gives up for good on any non-200 answer (e.g. a 502 from the proxy while the connection
  // is re-established), which must not look like a wrong code. So on a fatal error ask the server whether the
  // code really is unknown, and otherwise keep retrying with a growing delay.
  let streamGen = 0;
  function openStream() {
    const gen = ++streamGen;
    es?.close();
    es = new EventSource(`/api/camera/${code}/stream?cid=${cid}`);
    es.addEventListener('hello', (e) => {
      const d = JSON.parse(e.data);
      entry.style.display = 'none';
      setState(t('camera.ready'));
      setSub(t('camera.connected', { event: d.event.name }));
      store.set('pb_code', code);
      if (!running) { running = true; previewLoop(); }
      darkenSoon();
    });
    es.addEventListener('capture', (e) => onCapture(JSON.parse(e.data)));
    es.addEventListener('replaced', () => { /* same phone reconnecting: nothing to do */ });
    es.addEventListener('locked', () => {
      streamGen++;
      es.close();
      store.set('pb_code', null);
      showEntry(t('camera.locked'));
    });
    es.onerror = () => {
      if (gen !== streamGen) return;
      if (es.readyState !== EventSource.CLOSED) { setSub(t('camera.reconnecting')); return; }
      es.close();
      recover(gen, 0);
    };
  }

  async function recover(gen, n) {
    setSub(t('camera.reconnecting'));
    await sleep(Math.min(15000, 1500 * 2 ** n));
    if (gen !== streamGen || !code) return;
    try {
      const r = await fetch(`/api/camera/${code}/check`, { cache: 'no-store' });
      if (r.status === 404) { streamGen++; store.set('pb_code', null); showEntry(t('error.unknown_code')); return; }
      if (r.ok) { openStream(); return; }
    } catch { /* offline: try again */ }
    recover(gen, n + 1);
  }

  $('switch').addEventListener('click', async () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    try { await startCamera(); } catch { /* keep the previous state */ }
  });

  entry.addEventListener('submit', (e) => {
    e.preventDefault();
    code = cleanCode($('code').value);
    history.replaceState(null, '', `/c/${code}${location.search}`);
    connect();
  });

  $('unpair').addEventListener('click', () => {
    store.set('pb_code', null);
    history.replaceState(null, '', '/c');
    code = '';
    showEntry('');
  });

  window.addEventListener('pagehide', stop);

  if (code) connect();
  else entry.style.display = 'flex';
})();
