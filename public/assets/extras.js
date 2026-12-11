'use strict';

// Photo strip (JPEG) and animated GIF / boomerang, composed in the booth's browser from the session's photos.
// No libraries: a small GIF89a writer with a fixed 256-colour palette (3-3-2 bits) and ordered dithering.
window.Extras = (() => {
  const load = (src) => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });

  function cover(ctx, img, x, y, w, hgt) {
    const s = Math.max(w / img.naturalWidth, hgt / img.naturalHeight);
    const sw = w / s; const sh = hgt / s;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, hgt);
  }

  // Vertical strip: photos stacked on a white card with the event name and date at the bottom.
  async function makeStrip(urls, { title = '', date = '', logo = null } = {}) {
    const imgs = await Promise.all(urls.map(load));
    const W = 600; const pad = 28; const pw = W - 2 * pad; const ph = Math.round(pw * 3 / 4); const foot = 150;
    const c = document.createElement('canvas');
    c.width = W; c.height = pad + imgs.length * (ph + pad) + foot;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    imgs.forEach((im, i) => cover(ctx, im, pad, pad + i * (ph + pad), pw, ph));
    ctx.fillStyle = '#10264a'; ctx.textAlign = 'center';
    let y = c.height - foot + 40;
    if (logo) { try { const l = await load(logo); const lh = 56; const lw = Math.min(pw, l.naturalWidth * lh / l.naturalHeight); ctx.drawImage(l, (W - lw) / 2, y - 30, lw, lh); y += 70; } catch { /* no logo */ } }
    ctx.font = '600 30px system-ui, sans-serif'; ctx.fillText(title.slice(0, 40), W / 2, y);
    ctx.font = '22px system-ui, sans-serif'; ctx.fillStyle = '#5b6b86'; ctx.fillText(date, W / 2, y + 36);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
  }

  // ---- GIF
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  function quantize(rgba, w, hgt) {
    const out = new Uint8Array(w * hgt);
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4; const d = (BAYER[(y & 3) * 4 + (x & 3)] - 7.5) * 2.2;
      const r = Math.min(255, Math.max(0, rgba[i] + d)); const g = Math.min(255, Math.max(0, rgba[i + 1] + d)); const b = Math.min(255, Math.max(0, rgba[i + 2] + d * 2));
      out[y * w + x] = ((r >> 5) << 5) | ((g >> 5) << 2) | (b >> 6);
    }
    return out;
  }
  function lzw(indices) {
    const minCode = 8; const clear = 256; const eoi = 257;
    const out = []; let cur = 0; let bits = 0;
    const emit = (code, size) => { cur |= code << bits; bits += size; while (bits >= 8) { out.push(cur & 255); cur >>= 8; bits -= 8; } };
    let dict = new Map(); let next = 258; let size = 9;
    emit(clear, size);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]; const key = (prefix << 8) | k;
      if (dict.has(key)) { prefix = dict.get(key); continue; }
      emit(prefix, size);
      if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
      else { emit(clear, size); dict = new Map(); next = 258; size = 9; }
      prefix = k;
    }
    emit(prefix, size); emit(eoi, size);
    if (bits > 0) out.push(cur & 255);
    const bytes = [minCode];
    for (let i = 0; i < out.length; i += 255) { const n = Math.min(255, out.length - i); bytes.push(n); for (let j = 0; j < n; j++) bytes.push(out[i + j]); }
    bytes.push(0);
    return bytes;
  }
  function encodeGif(frames, w, hgt, delayCs) {
    const b = [];
    const w16 = (v) => b.push(v & 255, (v >> 8) & 255);
    b.push(...'GIF89a'.split('').map((ch) => ch.charCodeAt(0)));
    w16(w); w16(hgt); b.push(0xf7, 0, 0);
    for (let i = 0; i < 256; i++) b.push(Math.round(((i >> 5) & 7) * 255 / 7), Math.round(((i >> 2) & 7) * 255 / 7), Math.round((i & 3) * 255 / 3));
    b.push(0x21, 0xff, 11, ...'NETSCAPE2.0'.split('').map((ch) => ch.charCodeAt(0)), 3, 1, 0, 0, 0); // loop forever
    for (const f of frames) {
      b.push(0x21, 0xf9, 4, 0x04, delayCs & 255, (delayCs >> 8) & 255, 0, 0);
      b.push(0x2c); w16(0); w16(0); w16(w); w16(hgt); b.push(0);
      const data = lzw(f);
      for (let i = 0; i < data.length; i++) b.push(data[i]);
    }
    b.push(0x3b);
    return new Blob([new Uint8Array(b)], { type: 'image/gif' });
  }

  // boomerang: 1-2-3-2 so a short series loops back and forth; delay in 1/100 s
  async function makeGif(urls, { width = 480, delay = 45, boomerang = true } = {}) {
    const imgs = await Promise.all(urls.map(load));
    const hgt = Math.round(width * imgs[0].naturalHeight / imgs[0].naturalWidth);
    const c = document.createElement('canvas'); c.width = width; c.height = hgt;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const frames = imgs.map((im) => { ctx.drawImage(im, 0, 0, width, hgt); return quantize(ctx.getImageData(0, 0, width, hgt).data, width, hgt); });
    let seq = frames;
    if (boomerang && frames.length > 2) seq = frames.concat(frames.slice(1, -1).reverse());
    else if (boomerang && frames.length === 2) seq = frames.concat([frames[0]]);
    return encodeGif(seq, width, hgt, delay);
  }

  return { makeStrip, makeGif, _encodeGif: encodeGif, _quantize: quantize };
})();
