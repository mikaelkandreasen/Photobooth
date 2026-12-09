'use strict';

// Minimal streaming ZIP writer (STORE, no compression: JPEGs do not compress). No dependencies.
// Entries are streamed from disk with a data descriptor, so memory use stays flat for large events.
const fs = require('node:fs');
const zlib = require('node:zlib');
const { once } = require('node:events');

const LIMIT = 0xfffffffe; // no ZIP64: refuse archives that would not fit
const MAX_ENTRIES = 65534;

function dos(ms) {
  const d = new Date(ms || Date.now());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function sizeOf(entries) {
  let total = 0;
  for (const e of entries) {
    e.size = fs.statSync(e.abs).size;
    total += e.size + 30 + 16 + 46 + 2 * Buffer.byteLength(e.name);
  }
  return total + 22;
}

function fits(entries) {
  return entries.length <= MAX_ENTRIES && sizeOf(entries) < LIMIT;
}

async function write(res, chunk) {
  if (!res.write(chunk)) await once(res, 'drain');
}

async function streamZip(res, entries) {
  let offset = 0;
  const central = [];
  const put = async (buf) => { await write(res, buf); offset += buf.length; };
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const { time, date } = dos(e.mtime);
    const start = offset;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); // data descriptor + UTF-8
    lh.writeUInt16LE(0, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
    lh.writeUInt16LE(name.length, 26);
    await put(Buffer.concat([lh, name]));
    let crc = 0; let size = 0;
    for await (const chunk of fs.createReadStream(e.abs)) {
      crc = zlib.crc32(chunk, crc); size += chunk.length;
      await put(chunk);
    }
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(size, 8); dd.writeUInt32LE(size, 12);
    await put(dd);
    central.push({ name, time, date, crc: crc >>> 0, size, start });
  }
  const cdStart = offset;
  for (const c of central) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0808, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14);
    h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.size, 20); h.writeUInt32LE(c.size, 24);
    h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE(c.start, 42);
    await put(Buffer.concat([h, c.name]));
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(central.length, 8); eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(offset - cdStart, 12); eocd.writeUInt32LE(cdStart, 16);
  await put(eocd);
  res.end();
}

module.exports = { streamZip, fits };
