'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'public', 'i18n');
const en = JSON.parse(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'));
const da = JSON.parse(fs.readFileSync(path.join(dir, 'da.json'), 'utf8'));

test('en and da have exactly the same keys', () => {
  assert.deepEqual(Object.keys(da).sort(), Object.keys(en).sort());
});

test('placeholders match between languages', () => {
  const ph = (s) => (s.match(/\{[a-z]+\}/g) || []).sort().join(',');
  for (const k of Object.keys(en)) assert.equal(ph(da[k]), ph(en[k]), `placeholder mismatch in ${k}`);
});

test('every data-i18n key used in the pages exists', () => {
  const used = new Set();
  const scan = (file) => {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/data-i18n(?:-placeholder)?="([^"]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/data-title="([^"]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/\bt\('([a-z_.]+)'/g)) used.add(m[1]);
  };
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public', 'pages'))) scan(path.join(__dirname, '..', 'public', 'pages', f));
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public', 'assets'))) if (f.endsWith('.js')) scan(path.join(__dirname, '..', 'public', 'assets', f));
  const missing = [...used].filter((k) => !(k in en));
  assert.deepEqual(missing, []);
});
