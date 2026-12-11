'use strict';

(async () => {
  const { t, h, api, errorText } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  const v = await (await fetch('/api/version')).json();
  let log = '';
  try { log = await (await fetch('/api/changelog')).text(); } catch { /* optional */ }

  const mail = await api('/api/mail/status').catch(() => ({ configured: false }));
  const result = h('p', { class: 'msg', role: 'status' });
  const to = h('input', { type: 'email', required: true, maxlength: 254, autocomplete: 'email' });
  const send = h('button', { class: 'primary', type: 'submit' }, t('about.mail_test_send'));
  const form = h('form', {}, h('label', {}, t('about.mail_test_label')), to, h('p', {}, send), result);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    send.disabled = true;
    result.className = 'msg muted';
    result.textContent = t('common.loading');
    try {
      const r = await api('/api/mail/test', { method: 'POST', body: { to: to.value } });
      result.className = r.status === 'skipped' ? 'msg muted' : 'msg ok';
      result.textContent = r.status === 'skipped' ? t('about.mail_test_skipped') : t('about.mail_test_ok');
    } catch (ex) {
      result.className = 'msg error';
      let detail = '';
      try { detail = ex.detail || ''; } catch { /* none */ }
      result.textContent = `${t('about.mail_test_failed')} ${detail || errorText(ex)}`;
    } finally { send.disabled = false; }
  });

  const sys = await api('/api/system').catch(() => null);
  const dns = await api('/api/mail/dns').catch(() => null);
  const line = (ok, text) => h('p', { class: ok ? 'ok' : 'error' }, (ok ? '✓ ' : '✗ ') + text);
  const storage = sys && h('div', { class: 'card' },
    sys.disk ? line(sys.disk.free > 2e9 && sys.disk.free / sys.disk.total > 0.1, t('about.disk', { free: PB.fmtBytes(sys.disk.free), total: PB.fmtBytes(sys.disk.total) })) : '',
    sys.disk && (sys.disk.free <= 2e9 || sys.disk.free / sys.disk.total <= 0.1) ? h('p', { class: 'error' }, t('about.disk_low')) : '',
    h('p', {}, t('about.stored', { n: sys.photos, size: PB.fmtBytes(sys.photoBytes), db: PB.fmtBytes(sys.dbBytes) })),
    h('p', {}, h('a', { class: 'btn', href: '/api/backup/db' }, t('about.backup'))),
    h('p', { class: 'muted' }, t('about.backup_hint')));
  const deliver = dns && h('div', { class: 'card' },
    dns.domain ? [
      h('p', {}, t('about.dns_domain', { domain: dns.domain })),
      line(dns.spf.found && dns.spf.brevo, dns.spf.found ? (dns.spf.brevo ? t('about.dns_spf_ok') : t('about.dns_spf_partial')) : t('about.dns_spf_missing')),
      line(dns.dkim.found, dns.dkim.found ? t('about.dns_dkim_ok', { selector: dns.dkim.selector }) : t('about.dns_dkim_missing')),
      line(dns.dmarc.found, dns.dmarc.found ? t('about.dns_dmarc_ok') : t('about.dns_dmarc_missing')),
      h('p', { class: 'muted' }, t('about.dns_note'))] : h('p', { class: 'muted' }, t('about.dns_none')));

  // ---- Jottacloud backup
  const bk = h('div', { class: 'card' });
  async function renderBackup() {
    const st = await api('/api/backup/status').catch(() => null);
    if (!st) { bk.replaceChildren(); return; }
    const when = (ms) => new Date(ms).toLocaleString(PB.getLang() === 'da' ? 'da-DK' : 'en-GB');
    const nodes = [];
    if (!st.configured) nodes.push(h('p', { class: 'error' }, '✗ ' + t('backup.off')), h('p', { class: 'muted' }, t('backup.off_hint')));
    else {
      nodes.push(h('p', { class: 'ok' }, '✓ ' + t('backup.on', { remote: st.remote, time: st.time })));
      if (st.running) nodes.push(h('p', {}, t('backup.running')));
      else if (st.last) {
        nodes.push(h('p', { class: st.last.ok ? 'ok' : 'error' }, (st.last.ok ? '✓ ' : '✗ ') + (st.last.ok ? t('backup.last_ok', { time: when(st.last.at), n: st.last.files }) : t('backup.last_fail', { time: when(st.last.at), error: st.last.error }))));
        for (const e of st.last.events || []) nodes.push(h('p', { class: 'muted' }, t('backup.event_line', { name: e.name, fresh: e.newPhotos, total: e.total })));
      } else nodes.push(h('p', { class: 'muted' }, t('backup.never')));
      nodes.push(h('p', {}, h('button', { type: 'button', disabled: st.running, onclick: async () => {
        try { await api('/api/backup/run', { method: 'POST', body: {} }); } catch (ex) { alert(errorText(ex)); }
        await renderBackup();
      } }, t('backup.run'))), h('p', { class: 'muted' }, t('backup.note')));
    }
    if (st.configured && st.weakPassword) nodes.unshift(h('p', { class: 'error' }, '⚠ ' + t('backup.weak_password')));
    if (st.configured && st.db && st.db.remote) {
      const d = st.db;
      nodes.push(h('h3', {}, t('dbbackup.title')), h('p', { class: 'ok' }, '✓ ' + t('dbbackup.on', { remote: d.remote, keep: d.keep })));
      if (d.running) nodes.push(h('p', {}, t('backup.running')));
      else if (d.last) nodes.push(h('p', { class: d.last.ok ? 'ok' : 'error' }, (d.last.ok ? '✓ ' : '✗ ') + (d.last.ok ? t('dbbackup.last_ok', { time: when(d.last.at), file: d.last.file, n: d.last.remoteCount }) : t('dbbackup.last_fail', { time: when(d.last.at), error: d.last.error }))));
      else nodes.push(h('p', { class: 'muted' }, t('dbbackup.never')));
      nodes.push(h('p', {}, h('button', { type: 'button', disabled: d.running, onclick: async () => {
        try { await api('/api/backup/db/run', { method: 'POST', body: {} }); } catch (ex) { alert(errorText(ex)); }
        await renderBackup();
      } }, t('dbbackup.run')), ' ', h('button', { type: 'button', onclick: async (ev) => {
        ev.target.disabled = true; ev.target.textContent = t('restore.running');
        try { await api('/api/backup/restore-test', { method: 'POST', body: {} }); } catch (ex) { alert(errorText(ex)); }
        await renderBackup();
      } }, t('restore.run'))));
      const rt = d.restore;
      nodes.push(rt ? h('p', { class: rt.ok ? 'ok' : 'error' }, (rt.ok ? '✓ ' : '✗ ') + (rt.ok ? t('restore.ok', { time: when(rt.at), file: rt.file, events: rt.events, photos: rt.photos }) : t('restore.fail', { time: when(rt.at), error: rt.error }))) : h('p', { class: 'muted' }, t('restore.never')), h('p', { class: 'muted' }, t('restore.hint')));
    }
    bk.replaceChildren(...nodes);
    if (st.running || (st.db && st.db.running)) setTimeout(renderBackup, 3000);
  }
  await renderBackup();

  // ---- two-factor login (authenticator app)
  // Login history: when, from where, which method, how long the session was in use
  const lg = h('div', { class: 'card wide-card' });
  {
    const data = await api('/api/logins').catch(() => null);
    const lang = PB.getLang();
    const place = (l) => {
      let country = l.country || '';
      if (country === 'LAN') country = t('logins.lan');
      else if (/^[A-Z]{2}$/.test(country)) { try { country = new Intl.DisplayNames([lang], { type: 'region' }).of(country) || country; } catch { /* keep the code */ } }
      return [l.city, country].filter(Boolean).join(', ') || '–';
    };
    const device = (ua) => {
      const s = String(ua || '');
      const br = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
      const os = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /Mac OS X/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
      return [br, os].filter(Boolean).join(' / ') || '–';
    };
    const dur = (ms) => {
      const m = Math.max(0, Math.round(ms / 60000));
      if (m < 1) return '< 1 min';
      return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
    };
    const status = (l) => (l.current ? t('logins.active_now') : l.endedAt ? t(`logins.end_${l.endReason === 'booth' ? 'booth' : 'logout'}`) : (Date.now() - l.lastSeenAt < 5 * 60000 ? t('logins.active_now') : t('logins.end_timeout')));
    const logTab = h('div', {});
    if (!data) logTab.append(h('p', { class: 'error' }, t('common.error')));
    else if (!data.logins.length) logTab.append(h('p', { class: 'muted' }, t('logins.empty')));
    else {
      logTab.append(h('p', { class: 'muted' }, t('logins.intro')), h('div', { style: 'overflow-x:auto' }, h('table', {},
        h('thead', {}, h('tr', {}, ['logins.time', 'logins.location', 'logins.ip', 'logins.method', 'logins.device', 'logins.duration', 'logins.status'].map((k) => h('th', {}, t(k))))),
        h('tbody', {}, data.logins.map((l) => h('tr', {},
          h('td', {}, PB.fmtTime(l.startedAt)), h('td', {}, place(l)), h('td', {}, h('code', {}, l.ip || '–')),
          h('td', {}, t(`logins.m_${l.method.replace('+', '_')}`)), h('td', {}, device(l.userAgent)),
          h('td', {}, dur((l.endedAt || l.lastSeenAt) - l.startedAt)), h('td', {}, status(l))))))));
    }

    // Tab 2: overview per IP address, sortable
    const ipTab = h('div', { hidden: true });
    let ipLoaded = false;
    async function loadIps() {
      ipLoaded = true;
      const st = await api('/api/logins/stats').catch(() => null);
      if (!st) { ipTab.append(h('p', { class: 'error' }, t('common.error'))); return; }
      const S = st.summary;
      const stat = (label, value) => h('div', { class: 'stat' }, h('div', { class: 'statv' }, String(value)), h('div', { class: 'muted' }, label));
      const topMethod = Object.entries(S.methods).sort((a, b) => b[1] - a[1])[0];
      const cols = [
        ['ip', 'logins.ip', (r) => r.ip], ['place', 'logins.location', (r) => place(r)], ['logins', 'logins.count', (r) => r.logins], ['share', 'logins.share', (r) => r.logins],
        ['last30', 'logins.last30', (r) => r.last30], ['first', 'logins.first', (r) => r.firstAt || 0], ['last', 'logins.last', (r) => r.lastAt || 0],
        ['total', 'logins.total_time', (r) => r.totalMs], ['avg', 'logins.avg_time', (r) => r.avgMs], ['devices', 'logins.devices', (r) => r.devices], ['failed', 'logins.failed', (r) => r.failed],
      ];
      let sortKey = 'logins'; let dir = -1;
      const tbody = h('tbody');
      const head = h('tr');
      const draw = () => {
        const c = cols.find((x) => x[0] === sortKey)[2];
        const sorted = [...st.ips].sort((a, b) => { const x = c(a); const y = c(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir || b.logins - a.logins; });
        head.replaceChildren(...cols.map(([k, label]) => h('th', { class: 'sortable', onclick: () => { dir = sortKey === k ? -dir : (k === 'ip' || k === 'place' ? 1 : -1); sortKey = k; draw(); } }, t(label) + (sortKey === k ? (dir > 0 ? ' ▲' : ' ▼') : ''))));
        tbody.replaceChildren(...sorted.map((r) => h('tr', {},
          h('td', { style: 'white-space:nowrap' }, h('code', {}, r.ip || '–'), (r.firstAt && Date.now() - r.firstAt < 7 * 86400000) ? h('span', { class: 'pill' }, t('logins.new')) : ''),
          h('td', {}, place(r)), h('td', {}, String(r.logins)), h('td', {}, S.logins ? `${Math.round((r.logins / S.logins) * 100)} %` : '–'), h('td', {}, String(r.last30)),
          h('td', {}, r.firstAt ? PB.fmtTime(r.firstAt) : '–'), h('td', {}, r.lastAt ? PB.fmtTime(r.lastAt) : '–'),
          h('td', {}, r.logins ? dur(r.totalMs) : '–'), h('td', {}, r.logins ? dur(r.avgMs) : '–'), h('td', {}, String(r.devices)),
          h('td', { class: r.failed && !r.logins ? 'error' : '' }, r.failed ? `${r.failed}${r.lastFailedAt ? ` (${PB.fmtTime(r.lastFailedAt)})` : ''}` : '0'))));
      };
      draw();
      ipTab.append(
        h('div', { class: 'statrow' },
          stat(t('logins.s_logins'), S.logins), stat(t('logins.s_ips'), S.ips), stat(t('logins.s_places'), S.places), stat(t('logins.s_last7'), S.last7),
          stat(t('logins.s_avg'), dur(S.avgMs)), stat(t('logins.s_longest'), dur(S.longestMs)), stat(t('logins.s_failed'), S.failed),
          stat(t('logins.s_method'), topMethod ? t(`logins.m_${topMethod[0].replace('+', '_')}`) : '–')),
        h('p', { class: 'muted' }, t('logins.ip_intro')),
        h('div', { style: 'overflow-x:auto' }, h('table', {}, h('thead', {}, head), tbody)));
    }

    const tabLog = h('button', { type: 'button', class: 'tab active' }, t('logins.tab_log'));
    const tabIp = h('button', { type: 'button', class: 'tab' }, t('logins.tab_ips'));
    const pick = (ip) => { tabLog.classList.toggle('active', !ip); tabIp.classList.toggle('active', ip); logTab.hidden = ip; ipTab.hidden = !ip; if (ip && !ipLoaded) loadIps(); };
    tabLog.onclick = () => pick(false); tabIp.onclick = () => pick(true);
    lg.append(h('div', { class: 'tabs' }, tabLog, tabIp), logTab, ipTab);
  }

  // Settings that apply to the whole photobooth
  const st = h('div', { class: 'card' });
  {
    const cfgd = await api('/api/settings').catch(() => null);
    if (!cfgd) st.append(h('p', { class: 'error' }, t('common.error')));
    else {
      const L = cfgd.limits;
      const field = (key, label, hint) => {
        const inp = h('input', { type: 'number', min: L[key][0], max: L[key][1], step: 1, value: String(cfgd.saver[key]), style: 'max-width:8rem' });
        return [inp, h('label', {}, label, inp, h('small', { class: 'muted' }, ` ${hint} (${L[key][0]}–${L[key][1]} ${t('settings.seconds')}, ${t('settings.default')} ${L[key][2]})`))];
      };
      const [idle, idleRow] = field('idleSec', t('settings.saver_idle'), t('settings.saver_idle_hint'));
      const [slide, slideRow] = field('slideSec', t('settings.saver_slide'), t('settings.saver_slide_hint'));
      const devMsg = h('p', { class: 'muted' });
      st.append(h('h3', {}, t('settings.devices')), h('p', { class: 'muted' }, t('settings.devices_hint')),
        h('p', {}, h('button', { type: 'button', class: 'danger', onclick: async () => {
          if (!confirm(t('settings.devices_confirm'))) return;
          try { await api('/api/devices/revoke', { method: 'POST', body: {} }); devMsg.textContent = t('settings.devices_done'); } catch (ex) { devMsg.textContent = errorText(ex); }
        } }, t('settings.devices_btn'))), devMsg);
      const msg = h('p', { class: 'muted' });
      st.append(h('p', { class: 'muted' }, t('settings.intro')), h('h3', {}, t('settings.saver')), idleRow, slideRow,
        h('p', {}, h('button', { class: 'primary', type: 'button', onclick: async () => {
          try { await api('/api/settings', { method: 'PUT', body: { saver: { idleSec: Number(idle.value), slideSec: Number(slide.value) } } }); msg.className = 'msg ok'; msg.textContent = t('settings.saved'); } catch (ex) { msg.className = 'msg error'; msg.textContent = errorText(ex); }
        } }, t('common.save'))), msg);
    }
  }

  const tf = h('div', { class: 'card' });
  async function renderTwofa() {
    const st = await api('/api/2fa').catch(() => null);
    if (!st) { tf.replaceChildren(); return; }
    const msg = h('p', { class: 'msg', role: 'status' });
    if (st.enabled) {
      const pw = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': t('login.password') });
      const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: 12, 'aria-label': t('login.code') });
      tf.replaceChildren(
        h('p', { class: 'ok' }, '✓ ' + t('twofa.on', { n: st.recoveryLeft })),
        h('p', { class: 'muted' }, t('twofa.disable_hint')),
        h('label', {}, t('login.password')), pw, h('label', {}, t('login.code')), code,
        h('p', {}, h('button', { type: 'button', class: 'danger', onclick: async () => {
          try { await api('/api/2fa/disable', { method: 'POST', body: { password: pw.value, code: code.value } }); await renderTwofa(); } catch (ex) { msg.className = 'msg error'; msg.textContent = ex.code === 'wrong_code' ? t('twofa.wrong') : errorText(ex); }
        } }, t('twofa.disable'))), msg);
      return;
    }
    tf.replaceChildren(
      h('p', { class: 'error' }, '✗ ' + t('twofa.off')),
      h('p', { class: 'muted' }, t('twofa.intro')),
      h('p', {}, h('button', { type: 'button', class: 'primary', onclick: async () => {
        try {
          const s = await api('/api/2fa/setup', { method: 'POST', body: {} });
          const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: 7, 'aria-label': t('login.code') });
          tf.replaceChildren(
            h('p', {}, t('twofa.scan')),
            h('img', { src: QR.svgUri(s.otpauth), alt: '', style: 'width:200px;height:200px;background:#fff;padding:6px;border:1px solid var(--line)' }),
            h('p', { class: 'muted' }, t('twofa.manual')), h('p', {}, h('code', {}, s.secret.match(/.{1,4}/g).join(' '))),
            h('label', {}, t('twofa.confirm')), code,
            h('p', {}, h('button', { type: 'button', class: 'primary', onclick: async () => {
              try {
                const r = await api('/api/2fa/enable', { method: 'POST', body: { code: code.value } });
                tf.replaceChildren(h('p', { class: 'ok' }, '✓ ' + t('twofa.enabled')), h('p', {}, t('twofa.recovery')),
                  h('pre', {}, r.recoveryCodes.join('\n')), h('p', { class: 'muted' }, t('twofa.recovery_hint')));
              } catch (ex) { msg.className = 'msg error'; msg.textContent = ex.code === 'wrong_code' ? t('twofa.wrong') : errorText(ex); }
            } }, t('twofa.enable'))), msg);
        } catch (ex) { msg.className = 'msg error'; msg.textContent = errorText(ex); }
      } }, t('twofa.start'))), msg);
  }
  await renderTwofa();

  // A short overview first; everything else sits behind headings in a collapsible side menu.
  main.classList.add('wide');
  const sections = [
    ['overview', t('about.overview'), [
      h('p', {}, t('about.description')),
      h('div', { class: 'card' },
        h('p', {}, h('strong', {}, `${t('about.latest')}: `), `v${v.version}`),
        h('p', {}, h('strong', {}, `${t('about.build')}: `), v.build)),
      h('p', { class: 'muted' }, h('a', { href: '#changelog' }, t('about.changelog')))]],
    ['mail', t('about.mail'), [h('div', { class: 'card' },
      h('p', { class: mail.configured ? 'ok' : 'error' }, mail.configured ? t('about.mail_ok', { from: mail.from }) : t('about.mail_missing')),
      form)]],
    ['dns', t('about.dns'), [deliver || h('p', { class: 'muted' }, t('about.dns_none'))]],
    ['backup', t('backup.title'), [bk]],
    ['system', t('about.system'), [storage || h('p', { class: 'muted' }, '–')]],
    ['settings', t('settings.title'), [st]],
    ['logins', t('logins.title'), [lg]],
    ['twofa', t('twofa.title'), [tf]],
    ['changelog', t('about.changelog'), [h('pre', {}, log)]],
  ];
  const content = h('div', { class: 'aboutcontent' });
  const side = h('nav', { class: 'sidenav', 'aria-label': t('about.sections') }, sections.map(([id, title]) => h('a', { href: `#${id}`, 'data-id': id }, title)));
  const wrap = h('div', { class: 'aboutwrap' }, side, content);
  const setCollapsed = (c) => { wrap.classList.toggle('collapsed', c); toggle.setAttribute('aria-expanded', String(!c)); PB.store.set('pb_about_menu', c ? '0' : '1'); };
  const toggle = h('button', { type: 'button', class: 'sidetoggle', onclick: () => setCollapsed(!wrap.classList.contains('collapsed')) }, '☰ ' + t('about.sections'));
  function show() {
    const cur = sections.find(([id]) => id === location.hash.slice(1)) || sections[0];
    content.classList.toggle('widecontent', cur[0] === 'logins');
    content.replaceChildren(h('h2', {}, cur[1]), ...cur[2]);
    for (const el of side.children) el.classList.toggle('active', el.dataset.id === cur[0]);
  }
  window.addEventListener('hashchange', show);
  main.replaceChildren(h('h1', {}, t('about.title')), toggle, wrap);
  setCollapsed(PB.store.get('pb_about_menu') === '0');
  show();
})();
