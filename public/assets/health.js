'use strict';

(async () => {
  const { t, api, h, errorText, fmtTime, fmtBytes } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');

  const badge = (ok, text, warn) => h('span', { class: `pill ${ok ? 'ok' : (warn ? 'warn' : 'bad')}`, style: `padding:.1rem .6rem;border-radius:1rem;color:#fff;background:${ok ? '#2e7d32' : (warn ? '#e08a00' : '#c62828')}` }, text);
  const row = (label, ...val) => h('tr', {}, h('th', { style: 'text-align:left;padding-right:1rem' }, label), h('td', {}, ...val));
  const ago = (ms) => (ms ? fmtTime(ms) : t('health.never'));
  const dur = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} d ` : '') + `${Math.floor((s % 86400) / 3600)} h ${Math.floor((s % 3600) / 60)} min`;

  async function testCam(b, btn) {
    btn.disabled = true; btn.textContent = t('health.testing');
    try {
      const r = await api(`/api/booths/${b.code}/test`, { method: 'POST', body: {} });
      alert(r.ok ? t('health.test_ok', { ms: r.ms, size: fmtBytes(r.bytes) }) : t('health.test_fail'));
    } catch (ex) { alert(errorText(ex)); }
    load();
  }

  async function load() {
    let d;
    try { d = await api('/api/health'); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    const used = d.disk ? 1 - d.disk.free / d.disk.total : null;
    const online = d.booths.filter((b) => b.displayOnline || b.cameraOnline);
    main.replaceChildren(
      h('div', { class: 'row between' }, h('h1', {}, t('health.title')), h('button', { type: 'button', onclick: load }, t('health.refresh'))),
      h('div', { class: 'card' }, h('h2', {}, t('health.devices')),
        d.booths.length ? h('table', {}, h('tbody', {}, d.booths.map((b) => row(`${b.event} · ${b.code}`,
          badge(b.displayOnline, t(b.displayOnline ? 'health.display_on' : 'health.display_off'), true), ' ',
          badge(b.cameraOnline, t(b.cameraOnline ? 'health.camera_on' : 'health.camera_off'), true), ' ',
          b.battery ? badge(b.battery.level > 20 || b.battery.charging, `🔋 ${b.battery.level} %${b.battery.charging ? ' ⚡' : ''}`, b.battery.level > 10) : '', ' ',
          b.cameraOnline ? h('span', { class: 'muted' }, `${t('health.preview')}: ${b.fps} ${t('health.fps')}${b.previewAgeMs !== null ? `, ${Math.round(b.previewAgeMs / 1000)} s ${t('health.ago')}` : ''}`) : '', ' ',
          b.cameraOnline ? h('button', { type: 'button', onclick: (ev) => testCam(b, ev.target) }, t('health.test')) : '', ' ',
          h('span', { class: 'muted' }, `${t('health.last_seen')}: ${ago(b.lastSeen)}`))))) : h('p', { class: 'muted' }, t('health.no_booths')),
        online.length ? '' : h('p', { class: 'muted' }, t('health.none_online'))),
      h('div', { class: 'card' }, h('h2', {}, t('health.system')), h('table', {}, h('tbody', {},
        row(t('health.version'), `${d.version} · Node ${d.node} · ${t('health.uptime')} ${dur(d.uptime)}`),
        row(t('health.disk'), d.disk ? [badge(used < 0.85, `${Math.round(used * 100)} %`, used < 0.95), ` ${fmtBytes(d.disk.free)} ${t('health.free')} / ${fmtBytes(d.disk.total)}`] : t('health.unknown')),
        row(t('health.database'), badge(d.db.integrity === 'ok', d.db.integrity === 'ok' ? t('health.db_ok') : d.db.integrity), ` ${fmtBytes(d.db.size)}`),
        row(t('health.memory'), `${t('health.app')} ${fmtBytes(d.memory.rss)} · ${t('health.free')} ${fmtBytes(d.memory.free)} / ${fmtBytes(d.memory.total)} · ${t('health.load')} ${d.load.map((x) => x.toFixed(2)).join(' ')}`)))),
      h('div', { class: 'card' }, h('h2', {}, t('health.mail')), h('table', {}, h('tbody', {},
        row(t('health.mail_conf'), badge(d.mail.configured, d.mail.configured ? t('health.yes') : t('health.no'))),
        row(t('health.mail_24h'), `${t('health.sent')}: ${d.mail.sent24h} · `, badge(d.mail.failed24h === 0, `${t('health.failed')}: ${d.mail.failed24h}`, d.mail.failed24h < 3)),
        d.mail.lastError ? row(t('health.mail_last_error'), `${fmtTime(d.mail.lastError.created_at)} – ${d.mail.lastError.error || ''}`) : ''))),
      h('div', { class: 'card' }, h('h2', {}, t('health.backup')), h('table', {}, h('tbody', {},
        row(t('health.photo_backup'), d.backup.configured ? [badge(!!(d.backup.last && d.backup.last.ok), d.backup.last ? (d.backup.last.ok ? t('health.ok') : t('health.failed')) : t('health.never'), true), ` ${d.backup.last ? fmtTime(d.backup.last.at || d.backup.last.time) : ''}`] : t('health.off')),
        row(t('health.db_backup'), d.backup.configured ? [badge(!!(d.backup.dbLast && d.backup.dbLast.ok), d.backup.dbLast ? (d.backup.dbLast.ok ? t('health.ok') : t('health.failed')) : t('health.never'), true), ` ${d.backup.dbLast ? fmtTime(d.backup.dbLast.at || d.backup.dbLast.time) : ''}`] : t('health.off')),
        d.backup.weakPassword ? row(t('health.warning'), badge(false, t('backup.weak_password'))) : ''))),
      h('div', { class: 'card' }, h('h2', {}, t('health.activity')), h('table', {}, h('tbody', {},
        row(t('health.sessions_24h'), String(d.activity.sessionsToday)), row(t('health.photos_24h'), String(d.activity.photosToday)),
        row(t('health.pending'), String(d.activity.pendingSlots)), row(t('health.hidden'), String(d.activity.hidden))))),
      h('div', { class: 'card' }, h('h2', {}, t('health.errors')),
        d.errors.length ? h('table', {}, h('tbody', {}, d.errors.map((e) => h('tr', {}, h('td', { class: 'muted' }, fmtTime(e.at)), h('td', {}, e.action), h('td', { class: 'muted' }, e.detail || ''))))) : h('p', { class: 'muted' }, t('health.no_errors'))),
    );
  }
  load();
  setInterval(load, 30000);
})();
