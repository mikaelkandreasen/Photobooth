'use strict';

(async () => {
  const { t, api, h, errorText } = PB;
  await PB.initI18n();
  await PB.renderHeader();
  const main = document.getElementById('main');
  let defaults = { retentionDays: 100, lang: 'en' };

  function field(labelKey, input, id) {
    return [h('label', { for: id }, t(labelKey)), input];
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const toLocal = (ms) => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const fromLocal = (v) => (v ? new Date(v).getTime() : null);

  // share links: the album (view and download) and the guest upload page (name + photos + videos), each a secret address with a QR code
  function shareLinkBlock(ev, kind) {
    const api0 = `/api/events/${ev.id}/${kind}-link`;
    const label = kind === 'album' ? 'share.album' : 'share.upload';
    const state = h('code', { style: 'word-break:break-all' });
    const qr = h('img', { alt: '', style: 'width:140px;height:140px;background:#fff;padding:6px', hidden: true });
    const copy = h('button', { type: 'button' }, t('share.copy'));
    const msg = h('p', { class: 'muted' });
    const on = h('button', { type: 'button' });
    const off = h('button', { type: 'button', class: 'danger' }, t('share.off'));
    let cur = null;
    const show = (path) => {
      cur = path ? location.origin + path : null;
      state.textContent = cur || t('share.not_active');
      qr.hidden = !cur; if (cur) { try { qr.src = QR.svgUri(cur); } catch { qr.hidden = true; } }
      copy.hidden = !cur; off.hidden = !cur;
      on.textContent = t(cur ? 'share.renew' : 'share.on');
    };
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(cur); msg.textContent = t('share.copied'); } catch { msg.textContent = cur; } });
    on.addEventListener('click', async () => {
      if (cur && !confirm(t('share.renew_confirm'))) return;
      try { show((await api(api0, { method: 'POST', body: {} })).path); msg.textContent = t('share.made'); } catch (e) { msg.textContent = errorText(e); }
    });
    off.addEventListener('click', async () => { try { show((await api(api0, { method: 'DELETE' })).path); msg.textContent = t('share.closed'); } catch (e) { msg.textContent = errorText(e); } });
    api(api0).then((r) => show(r.path)).catch(() => show(null));
    return [h('label', {}, t(label)), h('p', { class: 'muted' }, t(`${label}_hint`)), h('div', { class: 'row' }, qr, h('div', {}, state)), h('div', { class: 'row' }, on, copy, off), msg];
  }

  // the display feed: a secret address that PartyHub (or any screen) can read the event's photos from
  function displayFeedBlock(ev) {
    const out = h('p', {});
    const state = h('code', { style: 'word-break:break-all' });
    const msg = h('p', { class: 'muted' });
    const on = h('button', { type: 'button' });
    const off = h('button', { type: 'button', class: 'danger' }, t('events.feed_off'));
    let show = (path) => {
      state.textContent = path ? location.origin + path : '';
      out.hidden = !path; off.hidden = !path;
      on.textContent = t(path ? 'events.feed_renew' : 'events.feed_on');
    };
    out.append(state);
    on.addEventListener('click', async () => { try { show((await api(`/api/events/${ev.id}/display`, { method: 'POST', body: {} })).path); msg.textContent = t('events.feed_made'); } catch (e) { msg.textContent = errorText(e); } });
    off.addEventListener('click', async () => { try { show((await api(`/api/events/${ev.id}/display`, { method: 'DELETE' })).path); msg.textContent = t('events.feed_closed'); } catch (e) { msg.textContent = errorText(e); } });
    api(`/api/events/${ev.id}/display`).then((r) => show(r.path)).catch(() => show(null));
    const links = h('p', { hidden: true }, h('a', { class: 'btn', target: '_blank', rel: 'noopener' }, t('events.live_slides')), ' ', h('a', { class: 'btn', target: '_blank', rel: 'noopener' }, t('events.live_mosaic')), ' ', h('a', { class: 'btn', target: '_blank', rel: 'noopener' }, t('events.vote_page')));
    const show0 = show;
    show = (path) => { show0(path); links.hidden = !path; if (path) { const tok = path.split('/')[3]; links.children[0].href = `/live/${tok}`; links.children[1].href = `/live/${tok}?mode=mosaic`; links.children[2].href = `/vote/${tok}`; } };
    return [h('label', {}, t('events.feed')), h('p', { class: 'muted' }, t('events.feed_hint')), out, links, h('p', { class: 'muted' }, t('events.live_hint')), h('div', { class: 'row' }, on, off), msg];
  }

  // the photo-session counter shown on the booth screen: it can be set back to 0 (the photos and sessions stay)
  function counterBlock(ev) {
    const now = h('p', { class: 'muted' }, t('events.counter_now', { n: ev.pressCount || 0 }));
    const msg = h('span', { class: 'muted' });
    const btn = h('button', { type: 'button', class: 'danger', onclick: async () => {
      if (!confirm(t('events.counter_confirm'))) return;
      try { await api(`/api/events/${ev.id}/reset-counter`, { method: 'POST', body: {} }); ev.pressCount = 0; now.textContent = t('events.counter_now', { n: 0 }); msg.textContent = ' ' + t('events.counter_done'); } catch (e) { msg.textContent = ' ' + errorText(e); }
    } }, t('events.counter_reset'));
    return [h('label', {}, t('events.counter')), now, h('p', {}, btn, msg)];
  }

  function openDialog(ev) {
    const editing = !!ev;
    const f = {
      name: h('input', { id: 'f-name', maxlength: 100, required: true, value: ev?.name || '' }),
      shots: h('input', { id: 'f-shots', type: 'number', min: 1, max: 4, value: ev?.shots ?? 1 }),
      countdown: h('input', { id: 'f-cd', type: 'number', min: 0, max: 30, value: ev?.countdown ?? 3 }),
      retention: h('input', { id: 'f-ret', type: 'number', min: 1, max: 365, value: ev?.retentionDays ?? defaults.retentionDays }),
      lang: h('select', { id: 'f-lang' },
        ['en', 'da'].map((l) => h('option', { value: l, selected: (ev?.lang || defaults.lang) === l }, l === 'da' ? 'Dansk' : 'English'))),
      subject: h('input', { id: 'f-sub', maxlength: 200, value: ev?.emailSubject || '' }),
      body: h('textarea', { id: 'f-body', maxlength: 2000 }, ev?.emailBody || ''),
      gal: h('input', { id: 'f-gal', type: 'checkbox', checked: ev ? ev.boothGallery : true }),
      theme: (() => {
        const cur = ev?.theme || 'default';
        return h('div', { class: 'themes', role: 'radiogroup', 'aria-label': t('events.theme') }, Themes.ids.map((id) => {
          const sw = Themes.swatch(id);
          return h('label', { class: 'themeopt' },
            h('input', { type: 'radio', name: 'theme', value: id, checked: id === cur }),
            h('span', { class: 'tsw', style: `background:${sw.bg}` }, sw.uris.map((u) => h('img', { src: u, alt: '' }))),
            h('span', { class: 'n' }, t(`theme.${id}`)));
        }));
      })(),
      owner: h('input', { id: 'f-owner', type: 'email', maxlength: 254, autocomplete: 'off', value: ev?.ownerEmail || '' }),
      bk: h('input', { id: 'f-bk', type: 'checkbox', checked: ev ? ev.backup : true }),
      qr: h('input', { id: 'f-qr', type: 'checkbox', checked: ev ? ev.qrShare : false }),
      torch: h('select', { id: 'f-torch' }, ['off', 'shot', 'on'].map((m) => h('option', { value: m, selected: (ev?.torchMode || 'off') === m }, t(`events.torch_${m}`)))),
      zoom: h('input', { id: 'f-zoom', type: 'number', min: 1, max: 10, step: 0.1, value: ev?.zoom ?? 1 }),
      lookF: h('select', { id: 'f-lookf' }, Object.keys(Looks.FILTERS).map((k) => h('option', { value: k, selected: (ev?.look?.filter || 'none') === k }, t(`look.filter_${k}`)))),
      lookR: h('select', { id: 'f-lookr' }, Looks.FRAMES.map((k) => h('option', { value: k, selected: (ev?.look?.frame || 'none') === k }, t(`look.frame_${k}`)))),
      lookS: h('select', { id: 'f-looks' }, Object.keys(Looks.STAMPS).map((k) => h('option', { value: k, selected: (ev?.look?.stamp || 'none') === k }, k === 'none' ? t('look.stamp_none') : Looks.STAMPS[k]))),
      chal: h('textarea', { id: 'f-chal', rows: 4, maxlength: 1500, placeholder: t('events.challenges_example') }, (ev?.challenges || []).map((c) => c.title).join('\n')),
      voting: h('input', { id: 'f-voting', type: 'checkbox', checked: ev ? ev.voting : false }),
      gb: h('input', { id: 'f-gb', type: 'checkbox', checked: ev ? ev.guestbook : false }),
      strip: h('input', { id: 'f-strip', type: 'checkbox', checked: ev ? ev.makeStrip : false }),
      gif: h('input', { id: 'f-gif', type: 'checkbox', checked: ev ? ev.makeGif : false }),
      ownOnly: h('input', { id: 'f-ownonly', type: 'checkbox', checked: ev ? ev.albumOwnOnly : false }),
      mod: h('input', { id: 'f-mod', type: 'checkbox', checked: ev ? ev.moderate : false }),
      askname: h('input', { id: 'f-askname', type: 'checkbox', checked: ev ? ev.askName : false }),
      starts: h('input', { id: 'f-start', type: 'datetime-local', value: toLocal(ev?.startsAt) }),
      ends: h('input', { id: 'f-end', type: 'datetime-local', value: toLocal(ev?.endsAt) }),
    };
    // Presets only fill in a new event's form; every value stays editable
    const PRESETS = {
      wedding: { shots: 3, countdown: 4, retention: 60, theme: 'wedding', qr: true, gal: true, askname: true, mod: false, strip: true, gb: true },
      birthday: { shots: 3, countdown: 3, retention: 30, theme: 'birthday', qr: true, gal: true, askname: false, mod: false },
      confirmation: { shots: 3, countdown: 3, retention: 30, theme: 'confirmation', qr: true, gal: true, askname: true, mod: false },
      corporate: { shots: 1, countdown: 3, retention: 14, theme: 'default', qr: true, gal: false, askname: false, mod: true },
      xmas: { shots: 4, countdown: 3, retention: 14, theme: 'christmas', qr: true, gal: true, askname: false, mod: false, gif: true },
      family: { shots: 3, countdown: 3, retention: 30, theme: 'default', qr: true, gal: true, askname: false, mod: false },
    };
    const presetSel = h('select', { id: 'f-preset' }, h('option', { value: '' }, t('events.preset_none')),
      Object.keys(PRESETS).map((k) => h('option', { value: k }, t(`events.preset_${k}`))));
    presetSel.addEventListener('change', () => {
      const p = PRESETS[presetSel.value];
      if (!p) return;
      f.shots.value = p.shots; f.countdown.value = p.countdown; f.retention.value = p.retention;
      f.qr.checked = p.qr; f.gal.checked = p.gal; f.askname.checked = p.askname; f.mod.checked = p.mod; f.gb.checked = !!p.gb; f.strip.checked = !!p.strip; f.gif.checked = !!p.gif;
      const r = document.querySelector(`input[name=theme][value="${p.theme}"]`); if (r) r.checked = true;
    });
    const err = h('p', { class: 'error', role: 'alert' });
    const dlg = h('dialog', {});
    let pendingFile = null;
    let removeLogo = false;
    const logoImg = h('img', { alt: '', src: ev?.logoUrl || false, hidden: !ev?.logoUrl });
    const logoNone = h('span', { class: 'none', hidden: !!ev?.logoUrl }, t('events.logo_none'));
    const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
    const rm = h('button', { type: 'button', hidden: !ev?.logoUrl }, t('events.logo_remove'));
    rm.addEventListener('click', () => {
      removeLogo = true; pendingFile = null;
      logoImg.hidden = true; logoNone.hidden = false; rm.hidden = true;
    });
    fileIn.addEventListener('change', () => {
      const file = fileIn.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) { err.textContent = t('error.too_large'); return; }
      err.textContent = '';
      pendingFile = file; removeLogo = false;
      logoImg.src = URL.createObjectURL(file); logoImg.hidden = false; logoNone.hidden = true; rm.hidden = false;
    });
    const logoRow = h('div', { class: 'logo-edit' }, logoImg, logoNone,
      h('button', { type: 'button', onclick: () => fileIn.click() }, t('events.logo_choose')), rm, fileIn);
    const form = h('form', { method: 'dialog' },
      h('h2', {}, t(editing ? 'events.edit' : 'events.new')),
      ...(editing ? [] : [h('label', { for: 'f-preset' }, t('events.preset')), presetSel, h('p', { class: 'muted' }, t('events.preset_hint'))]),
      ...field('events.name', f.name, 'f-name'),
      h('div', { class: 'grid2' },
        h('div', {}, ...field('events.shots', f.shots, 'f-shots')),
        h('div', {}, ...field('events.countdown', f.countdown, 'f-cd'))),
      h('div', { class: 'grid2' },
        h('div', {}, ...field('events.retention', f.retention, 'f-ret')),
        h('div', {}, ...field('events.lang', f.lang, 'f-lang'))),
      ...field('events.owner', f.owner, 'f-owner'),
      h('p', { class: 'muted' }, t('events.owner_hint')),
      h('label', { class: 'check', for: 'f-bk' }, f.bk, h('span', {}, t('events.backup'))),
      h('label', {}, t('events.theme')), f.theme,
      h('p', { class: 'muted' }, t('events.theme_hint')),
      h('div', { class: 'grid2' },
        h('div', {}, ...field('events.torch', f.torch, 'f-torch')),
        h('div', {}, ...field('events.zoom', f.zoom, 'f-zoom'))),
      h('p', { class: 'muted' }, t('events.camera_hint')),
      h('div', { class: 'grid2' },
        h('div', {}, ...field('events.starts', f.starts, 'f-start')),
        h('div', {}, ...field('events.ends', f.ends, 'f-end'))),
      h('p', { class: 'muted' }, t('events.hours_hint')),
      h('label', { class: 'check', for: 'f-qr' }, f.qr, h('span', {}, t('events.qr'))),
      h('p', { class: 'muted' }, t('events.qr_hint')),
      h('label', {}, t('look.title')),
      h('div', { class: 'grid3' }, f.lookF, f.lookR, f.lookS),
      h('p', { class: 'muted' }, t('look.hint')),
      h('label', { class: 'check', for: 'f-strip' }, f.strip, h('span', {}, t('events.make_strip'))),
      h('label', { class: 'check', for: 'f-gif' }, f.gif, h('span', {}, t('events.make_gif'))),
      h('p', { class: 'muted' }, t('events.extras_hint')),
      h('label', { for: 'f-chal' }, t('events.challenges')), f.chal,
      h('label', { class: 'check', for: 'f-voting' }, f.voting, h('span', {}, t('events.voting'))),
      h('p', { class: 'muted' }, t('events.challenges_hint')),
      h('label', { class: 'check', for: 'f-gb' }, f.gb, h('span', {}, t('events.guestbook'))),
      h('p', { class: 'muted' }, t('events.guestbook_hint')),
      h('label', { class: 'check', for: 'f-askname' }, f.askname, h('span', {}, t('events.ask_name'))),
      h('label', { class: 'check', for: 'f-ownonly' }, f.ownOnly, h('span', {}, t('events.album_own_only'))),
      h('p', { class: 'muted' }, t('events.album_own_only_hint')),
      h('label', { class: 'check', for: 'f-mod' }, f.mod, h('span', {}, t('events.moderate'))),
      h('p', { class: 'muted' }, t('events.moderate_hint')),
      h('label', { class: 'check', for: 'f-gal' }, f.gal, h('span', {}, t('events.booth_gallery'))),
      h('p', { class: 'muted' }, t('events.booth_gallery_hint')),
      ...(editing ? counterBlock(ev) : []),
      ...(editing ? [...shareLinkBlock(ev, 'album'), ...shareLinkBlock(ev, 'upload'), ...displayFeedBlock(ev)] : []),
      h('label', {}, t('events.logo')),
      logoRow,
      h('p', { class: 'muted' }, t('events.logo_hint')),
      ...field('events.email_subject', f.subject, 'f-sub'),
      ...field('events.email_body', f.body, 'f-body'),
      h('p', { class: 'muted' }, t('events.email_hint')),
      err,
      h('div', { class: 'row between' },
        h('button', { type: 'button', onclick: () => dlg.close() }, t('common.cancel')),
        h('button', { class: 'primary', type: 'submit' }, t('common.save'))),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const body = {
        name: f.name.value, shots: Number(f.shots.value), countdown: Number(f.countdown.value),
        retentionDays: Number(f.retention.value), lang: f.lang.value, emailSubject: f.subject.value, emailBody: f.body.value, boothGallery: f.gal.checked, qrShare: f.qr.checked, moderate: f.mod.checked, albumOwnOnly: f.ownOnly.checked, guestbook: f.gb.checked, voting: f.voting.checked, challenges: f.chal.value.split('\n'), look: { filter: f.lookF.value, frame: f.lookR.value, stamp: f.lookS.value }, makeStrip: f.strip.checked, makeGif: f.gif.checked, askName: f.askname.checked, ownerEmail: f.owner.value.trim(), backup: f.bk.checked, theme: (document.querySelector('input[name=theme]:checked') || {}).value || 'default', torchMode: f.torch.value, zoom: Number(f.zoom.value), startsAt: fromLocal(f.starts.value), endsAt: fromLocal(f.ends.value),
      };
      try {
        const saved = await api(editing ? `/api/events/${ev.id}` : '/api/events', { method: editing ? 'PUT' : 'POST', body });
        if (pendingFile) {
          const res = await fetch(`/api/events/${saved.id}/logo`, { method: 'POST', headers: { 'Content-Type': pendingFile.type }, body: pendingFile });
          if (!res.ok) { const j = await res.json().catch(() => ({})); throw Object.assign(new Error('logo'), { code: j.error }); }
        } else if (removeLogo) {
          await api(`/api/events/${saved.id}/logo`, { method: 'DELETE' });
        }
        dlg.close();
        load();
      } catch (ex) { err.textContent = errorText(ex); }
    });
    dlg.append(form);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  async function archive(ev) {
    if (!confirm(t('events.confirm_archive', { name: ev.name }))) return;
    try { await api(`/api/events/${ev.id}/archive`, { method: 'POST', body: {} }); load(); } catch (ex) { alert(errorText(ex)); }
  }

  async function load() {
    let data;
    try { data = await api('/api/events'); } catch (ex) { main.replaceChildren(h('p', { class: 'error' }, errorText(ex))); return; }
    defaults = data.defaults;
    const list = data.events;
    main.replaceChildren(
      h('div', { class: 'row between' },
        h('h1', {}, t('events.title')),
        h('span', {}, h('a', { class: 'btn', href: '/archive' }, t('nav.archive')), ' ',
        h('button', { class: 'primary', onclick: () => openDialog(null) }, t('events.new')))),
      list.length
        ? h('div', { class: 'card' }, h('table', {},
          h('tbody', {}, list.map((ev) => h('tr', {},
            h('td', {}, ev.logoUrl ? h('img', { class: 'event-logo', src: ev.logoUrl, alt: '' }) : '', h('strong', {}, ev.name), h('div', { class: 'muted' },
              `${t('events.photos', { n: ev.photoCount })} · ${t('events.sessions', { n: ev.sessionCount })} · ${ev.retentionDays} d`)),
            h('td', { class: 'actions' },
              h('a', { class: 'btn primary', href: `/booth/${ev.id}`, target: '_blank', rel: 'noopener' }, t('events.open_booth')), ' ',
              h('a', { class: 'btn', href: `/gallery/${ev.id}` }, t('events.gallery')), ' ',
              h('a', { class: 'btn', href: `/report/${ev.id}` }, t('events.report')), ' ',
              h('button', { onclick: () => openDialog(ev) }, t('common.edit')), ' ',
              h('button', { class: 'danger', onclick: () => archive(ev) }, t('events.archive'))))))))
        : h('p', { class: 'muted' }, t('events.empty')),
    );
  }

  load();
})();
