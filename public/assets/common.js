'use strict';

const ASSET_V = (() => { try { return new URL(document.currentScript.src).searchParams.get('v') || ''; } catch { return ''; } })();

// Shared helpers for all pages: i18n (English by default, Danish available),
// a small fetch wrapper, DOM helpers and the admin header.
(() => {
  const LANGS = ['en', 'da'];
  const qs = new URLSearchParams(location.search);
  let dict = {};
  let lang = 'en';

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  };

  async function initI18n(explicit) {
    // Priority: ?lang= in the URL, explicit choice by the page (e.g. event language),
    // the user's saved choice, then English.
    let l = qs.get('lang') || explicit || store.get('pb_lang') || 'en';
    if (!LANGS.includes(l)) l = 'en';
    const res = await fetch(`/i18n/${l}.json?v=${ASSET_V}`);
    dict = await res.json();
    lang = l;
    document.documentElement.lang = l;
    applyI18n();
    return l;
  }

  function t(key, vars) {
    let s = dict[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
    return s;
  }

  function applyI18n(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); el.title = t(el.dataset.i18nAria); });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    const titleKey = document.documentElement.dataset.title;
    if (titleKey) document.title = `${t(titleKey)} · ${t('app.name')}`;
  }

  class ApiError extends Error {
    constructor(status, code, detail) { super(code); this.status = status; this.code = code; this.detail = detail; }
  }

  async function api(path, { method = 'GET', body, redirectOn401 = true } = {}) {
    const res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (res.status === 401 && redirectOn401) {
      location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
      throw new ApiError(401, 'unauthorized');
    }
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || 'error', data && data.detail);
    return data;
  }

  function errorText(err) {
    const key = `error.${err && err.code}`;
    const msg = t(key);
    return msg === key ? t('common.error') : msg;
  }

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }

  const fmtTime = (ts) => new Date(ts).toLocaleString(lang === 'da' ? 'da-DK' : 'en-GB');
  const fmtBytes = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

  async function renderHeader() {
    const header = document.getElementById('top');
    if (!header) return;
    const sel = h('select', { 'aria-label': t('common.language'), onchange: (e) => { store.set('pb_lang', e.target.value); const u = new URL(location.href); u.searchParams.delete('lang'); location.href = u.toString(); } },
      LANGS.map((l) => h('option', { value: l, selected: l === lang }, l === 'da' ? 'Dansk' : 'English')));
    header.append(
      h('a', { class: 'brand', href: '/admin' }, h('img', { src: '/brand/SAEM_logo_reverse.svg', alt: 'SAEM' }), h('span', { class: 'product' }, t('app.name'))),
      h('nav', {}, h('a', { href: '/admin' }, t('nav.events')), h('a', { href: '/health' }, t('nav.health')), h('a', { href: '/archive' }, t('nav.archive')), h('a', { href: '/audit' }, t('nav.audit')), h('a', { href: '/privacy' }, t('nav.privacy')), h('a', { href: '/about' }, t('nav.about'))),
      sel,
      h('button', { onclick: async () => { await api('/api/logout', { method: 'POST', redirectOn401: false }); location.href = '/login'; } }, t('nav.logout')),
    );
    try {
      const v = await (await fetch('/api/version')).json();
      const f = document.getElementById('ver');
      if (f) f.textContent = `Photobooth v${v.version}`;
    } catch { /* footer is optional */ }
  }

  window.PB = { initI18n, t, applyI18n, api, errorText, h, fmtTime, fmtBytes, renderHeader, store, getLang: () => lang };
})();
