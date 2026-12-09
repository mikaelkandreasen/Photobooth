'use strict';

// In-memory Server-Sent Events hub. The booth page and the phone camera page each hold
// one open SSE connection to the server; the server relays commands and photos between
// them. SSE is plain HTTP, so it passes through Cloudflare without extra configuration.
class Hub {
  constructor() {
    this.channels = new Map();
    // Cloudflare closes idle connections after ~100 s; a comment every 15 s keeps them open.
    this.timer = setInterval(() => this.ping(), 15000);
    this.timer.unref();
  }

  open(key, res, onClose) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    let set = this.channels.get(key);
    if (!set) { set = new Set(); this.channels.set(key, set); }
    set.add(res);
    res.on('close', () => {
      set.delete(res);
      if (!set.size && this.channels.get(key) === set) this.channels.delete(key);
      if (onClose) onClose();
    });
    return res;
  }

  static send(res, event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  publish(key, event, data) {
    const set = this.channels.get(key);
    if (!set) return 0;
    for (const res of set) Hub.send(res, event, data);
    return set.size;
  }

  count(key) {
    return this.channels.get(key)?.size || 0;
  }

  closeAll(key, event, data) {
    const set = this.channels.get(key);
    if (!set) return;
    for (const res of [...set]) {
      if (event) Hub.send(res, event, data || {});
      res.end();
    }
  }

  ping() {
    for (const set of this.channels.values()) for (const res of set) res.write(': ping\n\n');
  }

  shutdown() {
    clearInterval(this.timer);
    for (const set of this.channels.values()) for (const res of [...set]) res.end();
  }
}

module.exports = { Hub };
