'use strict';

// Photo "look" per event: colour filter, frame and a corner stamp. The phone applies it to the web copy and
// the original when it takes the photo; the booth shows the filter on the live preview.
window.Looks = (() => {
  const FILTERS = {
    none: '',
    bw: 'grayscale(1) contrast(1.1)',
    vintage: 'sepia(.55) contrast(1.1) saturate(1.2) brightness(.95)',
    warm: 'sepia(.25) saturate(1.3) hue-rotate(-10deg)',
    cool: 'saturate(1.1) hue-rotate(12deg) brightness(1.03)',
    vivid: 'saturate(1.55) contrast(1.1)',
  };
  const FRAMES = ['none', 'white', 'black', 'polaroid', 'gold'];
  const STAMPS = { none: '', heart: '❤️', party: '🎉', star: '⭐', tree: '🎄', cake: '🎂', toast: '🥂' };
  const isNone = (l) => !l || ((!l.filter || l.filter === 'none') && (!l.frame || l.frame === 'none') && (!l.stamp || l.stamp === 'none'));

  // blob -> JPEG blob with the look applied (EXIF rotation applied, metadata dropped)
  async function render(blob, look, { maxDim = 0, quality = 0.9, title = '' } = {}) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const scale = maxDim ? Math.min(1, maxDim / Math.max(bmp.width, bmp.height)) : 1;
    const w = Math.round(bmp.width * scale); const hh = Math.round(bmp.height * scale);
    const m = Math.min(w, hh);
    const frame = look && look.frame ? look.frame : 'none';
    const side = frame === 'none' ? 0 : Math.round(m * (frame === 'polaroid' ? 0.04 : 0.035));
    const bottom = frame === 'polaroid' ? Math.round(m * 0.16) : side;
    const c = document.createElement('canvas'); c.width = w + 2 * side; c.height = hh + side + bottom;
    const ctx = c.getContext('2d');
    if (frame !== 'none') { ctx.fillStyle = frame === 'black' ? '#111' : frame === 'gold' ? '#c9a227' : '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.filter = FILTERS[look && look.filter] || 'none';
    ctx.drawImage(bmp, side, side, w, hh);
    ctx.filter = 'none';
    bmp.close();
    if (frame === 'gold') { ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = Math.max(2, side / 6); ctx.strokeRect(side - ctx.lineWidth, side - ctx.lineWidth, w + 2 * ctx.lineWidth, hh + 2 * ctx.lineWidth); }
    if (frame === 'polaroid' && title) {
      ctx.fillStyle = '#222'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `${Math.round(bottom * 0.4)}px "Segoe Print", "Comic Sans MS", cursive, sans-serif`;
      ctx.fillText(title.slice(0, 40), c.width / 2, side + hh + bottom / 2, c.width * 0.9);
    }
    const stamp = STAMPS[look && look.stamp] || '';
    if (stamp) {
      const s = Math.round(m * 0.14);
      ctx.font = `${s}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
      ctx.fillText(stamp, side + w - s * 0.2, side + hh - (frame === 'polaroid' ? 0 : s * 0.1));
    }
    return new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
  }

  return { FILTERS, FRAMES, STAMPS, isNone, render };
})();
