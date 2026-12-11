'use strict';

// Removes the GPS block from a JPEG's EXIF data (position of the event, phone owner's home, ...), in place on a copy:
// the GPS values are zeroed and the GPS directory is emptied, nothing else (image data, orientation, camera settings)
// changes, and the file keeps its size. Anything unexpected returns the input untouched.
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

function stripGps(input) {
  try {
    if (!Buffer.isBuffer(input) || input.length < 12 || input[0] !== 0xff || input[1] !== 0xd8) return input;
    const buf = Buffer.from(input);
    let pos = 2;
    while (pos + 4 <= buf.length && buf[pos] === 0xff) {
      const marker = buf[pos + 1];
      if (marker === 0xda || marker === 0xd9) break; // image data starts
      const len = buf.readUInt16BE(pos + 2);
      if (len < 2 || pos + 2 + len > buf.length) break;
      if (marker === 0xe1 && buf.toString('latin1', pos + 4, pos + 10) === 'Exif\0\0') clearGps(buf, pos + 10, pos + 2 + len);
      pos += 2 + len;
    }
    return buf;
  } catch {
    return input;
  }
}

function clearGps(buf, tiff, end) {
  const order = buf.toString('latin1', tiff, tiff + 2);
  if (order !== 'II' && order !== 'MM') return;
  const le = order === 'II';
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const inside = (o, n) => o >= tiff && o + n <= end;
  const ifd0 = tiff + u32(tiff + 4);
  if (!inside(ifd0, 2)) return;
  const n0 = u16(ifd0);
  if (!inside(ifd0, 2 + n0 * 12)) return;
  for (let i = 0; i < n0; i++) {
    const e = ifd0 + 2 + i * 12;
    if (u16(e) !== 0x8825) continue; // GPSInfo pointer
    const gps = tiff + u32(e + 8);
    if (!inside(gps, 2)) return;
    const n = u16(gps);
    if (!inside(gps, 2 + n * 12)) return;
    for (let k = 0; k < n; k++) {
      const g = gps + 2 + k * 12;
      const size = (TYPE_SIZE[u16(g + 2)] || 1) * u32(g + 4);
      if (size > 4) { const off = tiff + u32(g + 8); if (inside(off, size)) buf.fill(0, off, off + size); }
    }
    buf.fill(0, gps + 2, gps + 2 + n * 12); // the entries (inline values included)
    buf.fill(0, gps, gps + 2);              // entry count 0
  }
}

module.exports = { stripGps };
