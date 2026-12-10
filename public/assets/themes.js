'use strict';

// Booth themes: a colour palette plus small graphic motifs (inline SVG, no external files).
// Themes.build(id) is pure data (also used by the server to validate ids and by the tests);
// Themes.apply(id) paints it onto the page (colours via CSS variables + a decorative layer).
const Themes = (() => {
  // ---- tiny SVG helpers (all motifs are drawn in a 64x64 box)
  const P = (d, fill, x = '') => `<path d="${d}" fill="${fill}" ${x}/>`;
  const C = (cx, cy, r, fill, x = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" ${x}/>`;
  const E = (cx, cy, rx, ry, fill, x = '') => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" ${x}/>`;
  const L = (d, stroke, w, x = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${x}/>`;
  const R = (x0, y0, w, h, fill, rx = 0) => `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
  const G = (x0, inner) => `<g ${x0}>${inner}</g>`;
  const poly = (pts, fill) => `<polygon points="${pts}" fill="${fill}"/>`;
  const spin = (n, fn) => Array.from({ length: n }, (_, i) => `<g transform="rotate(${(i * 360) / n} 32 32)">${fn(i)}</g>`).join('');

  const M = {
    star: (a) => poly('32,4 39.5,23.5 60,25 44,38.5 49,59 32,48 15,59 20,38.5 4,25 24.5,23.5', a),
    sparkle: (a) => P('M32 2C34 22 42 30 62 32C42 34 34 42 32 62C30 42 22 34 2 32C22 30 30 22 32 2Z', a),
    heart: (a) => P('M32 57C9 41 4 26 12 16C19 8 29 12 32 20C35 12 45 8 52 16C60 26 55 41 32 57Z', a),
    dot: (a) => C(32, 32, 14, a),
    rings: (a, b, c) => `<circle cx="24" cy="40" r="15" fill="none" stroke="${a}" stroke-width="5"/><circle cx="41" cy="40" r="15" fill="none" stroke="${b}" stroke-width="5"/>${P('M24 16L30 23L24 31L18 23Z', c)}`,
    snowflake: (a) => spin(6, () => L('M32 32V6M32 15L26 9M32 15L38 9', a, 3.5)),
    bauble: (a, b, c) => R(27, 3, 10, 9, b, 1.5) + C(32, 39, 23, a) + L('M12 34Q32 24 52 34', c, 3) + L('M10 45Q32 35 54 45', c, 3) + E(23, 29, 4.5, 8, '#fff', 'opacity=".3" transform="rotate(25 23 29)"'),
    tree: (a, b, c) => poly('32,4 46,23 18,23', a) + poly('32,16 50,41 14,41', a) + poly('32,30 57,58 7,58', a) + R(28, 58, 8, 6, b) + C(32, 6, 4, b) + C(25, 36, 3, c) + C(40, 48, 3, c) + C(22, 52, 3, c) + C(34, 26, 2.5, c),
    bell: (a, b) => P('M32 6C22 6 18 16 18 28C18 40 10 42 10 48H54C54 42 46 40 46 28C46 16 42 6 32 6Z', a) + C(32, 55, 5, b) + C(32, 6, 3.5, b),
    holly: (a, b) => E(21, 28, 17, 8, a, 'transform="rotate(-28 21 28)"') + E(43, 28, 17, 8, a, 'transform="rotate(28 43 28)"') + C(28, 40, 5.5, b) + C(37, 40, 5.5, b) + C(32.5, 47, 5.5, b),
    ball_soccer: (a, b) => C(32, 32, 28, a, `stroke="${b}" stroke-width="3"`) + poly('32,21 42,28.5 38,40.5 26,40.5 22,28.5', b) + L('M32 21V6M42 28.5L57 23M38 40.5L47 53M26 40.5L17 53M22 28.5L7 23', b, 3),
    ball_handball: (a, b) => C(32, 32, 28, a, `stroke="${b}" stroke-width="3"`) + L('M5 26Q32 40 59 26', b, 3) + L('M5 40Q32 26 59 40', b, 3) + L('M32 4Q18 32 32 60', b, 3),
    ball_floorball: (a, b) => C(32, 32, 27, a) + [[32, 12], [32, 52], [12, 32], [52, 32], [18, 18], [46, 18], [18, 46], [46, 46], [32, 32]].map(([x, y]) => C(x, y, 4.2, b)).join(''),
    stick: (a) => L('M54 6L28 50', a, 5) + L('M28 50Q20 58 8 57', a, 8),
    ribbon: (a, b) => L('M8 56L22 42', b, 4) + L('M22 42C26 8 40 52 44 20S58 36 56 8', a, 4.5),
    jumper: (a, b) => C(32, 11, 6.5, a) + L('M32 19V38M32 25L17 13M32 25L47 13M32 38L20 52M32 38L44 52', a, 5) + L('M6 60H58', b, 4) + L('M12 60V63M52 60V63', b, 3),
    flower: (a, b) => spin(8, () => E(32, 15, 6.5, 11, a)) + C(32, 32, 8, b),
    tulip: (a, b, c) => L('M32 36V62', c, 4) + P('M32 58Q16 54 15 40Q29 44 32 58Z', c) + P('M17 14Q17 39 32 39Q47 39 47 14L39.5 23L32 10L24.5 23Z', a) + P('M32 10L24.5 23L32 39L39.5 23Z', b, 'opacity=".25"'),
    egg: (a, b, c) => E(32, 34, 20, 26, a) + L('M13 30Q32 41 51 30', b, 5) + L('M15 46L22 40L29 46L36 40L43 46L49 41', c, 3) + C(26, 19, 3, c) + C(38, 19, 3, c),
    chick: (a, b, c) => C(32, 31, 22, a) + C(24, 26, 3.2, c) + C(40, 26, 3.2, c) + poly('27,33 37,33 32,41', b) + P('M8 45L16 38L23 46L32 38L41 46L48 38L56 45V58Q32 68 8 58Z', '#fff') + L('M24 6Q28 12 24 16M32 4Q34 10 32 14', a, 3),
    bunny: (a, b, c) => E(22, 16, 7, 16, a) + E(42, 16, 7, 16, a) + E(22, 16, 3, 11, b) + E(42, 16, 3, 11, b) + E(32, 43, 17, 16, a) + C(25, 40, 2.8, c) + C(39, 40, 2.8, c) + E(32, 46, 3.5, 2.8, b) + L('M32 49V52M28 53Q32 56 36 53', c, 1.8),
    sun: (a) => C(32, 32, 13, a) + spin(12, () => L('M32 5V13', a, 4.5)),
    cloud: (a) => P('M16 47C5 47 5 30 18 30C21 17 41 15 45 28C59 27 61 47 48 47Z', a),
    drop: (a, b) => P('M32 4C32 4 12 28 12 40A20 20 0 0 0 52 40C52 28 32 4 32 4Z', a) + L('M22 40A10 10 0 0 0 30 50', b, 3.5, 'opacity=".75"'),
    dove: (a, b) => poly('20,42 3,33 6,48', a) + E(34, 41, 19, 10, a, 'transform="rotate(-8 34 41)" stroke="' + b + '" stroke-width="1.6"') + C(51, 30, 8, a, 'stroke="' + b + '" stroke-width="1.6"') + poly('57,29 63,32 57,35', b) + C(53, 28, 1.8, b) + P('M24 40C18 20 32 6 54 6C47 14 45 26 44 38Z', a, 'stroke="' + b + '" stroke-width="1.6" stroke-linejoin="round"'),
    balloon: (a, b) => E(32, 26, 17, 21, a) + poly('28,46 36,46 32,52', a) + L('M32 52C26 57 38 60 32 63', b, 2.2) + E(25, 17, 3.8, 7, '#fff', 'opacity=".35" transform="rotate(20 25 17)"'),
    cake: (a, b, c) => R(9, 34, 46, 24, a, 3) + P('M9 34Q15 43 21 34Q27 43 33 34Q39 43 45 34Q51 43 55 34V31H9Z', b) + R(21, 18, 4, 14, c) + R(30, 18, 4, 14, c) + R(39, 18, 4, 14, c) + [23, 32, 41].map((x) => P(`M${x} 9Q${x + 4} 14 ${x} 17Q${x - 4} 14 ${x} 9Z`, '#ffd23f')).join(''),
    present: (a, b, c) => R(10, 27, 44, 31, a, 2) + R(8, 20, 48, 10, b, 2) + R(29, 20, 6, 38, c) + L('M32 20C22 8 14 14 22 20M32 20C42 8 50 14 42 20', c, 3.5),
    cap: (a, b, c) => P('M16 44H48Q44 57 32 57Q20 57 16 44Z', c) + P('M11 38Q12 9 32 9Q52 9 53 38Z', a) + R(10, 34, 44, 9, b, 3) + C(32, 8, 3, b),
    pumpkin: (a, b, c) => R(29, 8, 7, 12, c, 2) + E(32, 39, 25, 20, a) + L('M32 19Q19 39 32 59', b, 2.5) + L('M32 19Q45 39 32 59', b, 2.5) + poly('19,34 27,34 23,27', c) + poly('37,34 45,34 41,27', c) + P('M21 44L26 49L31 44L36 49L41 44L43 47Q32 56 21 47Z', c),
    bat: (a) => P('M32 24C29 15 19 12 3 18C10 22 10 31 8 38C14 33 19 35 21 42C25 37 29 38 32 44C35 38 39 37 43 42C45 35 50 33 56 38C54 31 54 22 61 18C45 12 35 15 32 24Z', a) + poly('28,22 29,12 32,20', a) + poly('36,22 35,12 32,20', a),
    ghost: (a, b) => P('M12 58V30C12 15 22 6 32 6C42 6 52 15 52 30V58L45.5 52L39 58L32 52L25 58L18.5 52Z', a) + C(25, 28, 4, b) + C(39, 28, 4, b) + E(32, 41, 4.5, 6, b),
    firework: (a, b, c) => spin(12, (i) => L(i % 2 ? 'M32 14V22' : 'M32 6V22', i % 2 ? b : a, 3.4)) + C(32, 32, 4, c),
    champagne: (a, b, c) => G('transform="rotate(-14 32 60)"', P('M24 4H40V30Q40 42 32 44Q24 42 24 30Z', a, 'opacity=".9"') + R(30, 44, 4, 14, b) + E(32, 60, 10, 3, b) + C(30, 16, 2, c) + C(35, 24, 2, c)) + G('transform="rotate(14 32 60)"', P('M24 4H40V30Q40 42 32 44Q24 42 24 30Z', a, 'opacity=".9"') + R(30, 44, 4, 14, b) + E(32, 60, 10, 3, b) + C(34, 14, 2, c) + C(30, 24, 2, c)),
    flame: (a, b) => P('M32 4C34 18 48 26 48 42C48 54 40 60 32 60C24 60 16 54 16 42C16 34 22 30 24 22C28 28 30 30 32 30C34 22 30 12 32 4Z', a) + P('M32 28C34 38 42 42 42 50C42 56 38 60 32 60C26 60 22 56 22 50C22 42 30 38 32 28Z', b),
    partyhat: (a, b, c) => poly('32,6 52,57 12,57', a) + poly('26,21 38,21 41,29 23,29', b) + poly('19,40 45,40 48,49 16,49', b) + C(32, 6, 5.5, c),
    wreath: (a, b) => spin(14, (i) => E(32, 9, 4.2, 8, i % 2 ? b : a, 'transform="rotate(35 32 9)"')) + C(32, 58, 3, b),
    cat: (a, b, c) => poly('13,32 15,5 31,19', a) + poly('51,32 49,5 33,19', a) + C(32, 38, 21, a) + C(24, 35, 3.2, c) + C(40, 35, 3.2, c) + poly('29,42 35,42 32,46', b) + L('M4 40L18 42M4 48L18 46M60 40L46 42M60 48L46 46', c, 1.8),
    barrel: (a, b, c) => R(13, 12, 38, 42, a, 9) + R(13, 21, 38, 5, b) + R(13, 40, 38, 5, b) + L('M26 12V54M38 12V54', c, 1.5, 'opacity=".4"') + E(32, 12, 19, 5, c, 'opacity=".5"'),
    streamer: (a) => L('M8 44C16 8 26 8 29 30S42 58 50 24S58 12 58 12', a, 5),
    shell: (a, b) => P('M32 58L6 34C6 12 58 12 58 34Z', a) + L('M32 58L15 22M32 58V17M32 58L49 22M32 58L8 38M32 58L56 38', b, 2.4),
    trophy: (a, b) => P('M18 6H46V26Q46 41 32 41Q18 41 18 26Z', a) + L('M18 13H9Q9 29 20 31M46 13H55Q55 29 44 31', a, 4) + R(29, 41, 6, 10, a) + R(19, 51, 26, 8, b, 2),
    pencil: (a, b, c) => G('transform="rotate(35 32 32)"', R(25, 6, 14, 6, c, 2) + R(25, 12, 14, 4, '#d9d9d9') + R(25, 16, 14, 28, a) + poly('25,44 39,44 32,58', b) + poly('29.5,53 34.5,53 32,58', '#333')),
    book: (a, b, c) => R(4, 10, 56, 46, b, 3) + P('M8 14H30V52H8Z', a) + P('M34 14H56V52H34Z', a) + L('M12 22H26M12 30H26M12 38H26M38 22H52M38 30H52M38 38H52', c, 2.2),
    apple: (a, b, c) => P('M32 20C22 10 8 20 10 38C12 52 22 60 32 56C42 60 52 52 54 38C56 20 42 10 32 20Z', a) + L('M32 20Q32 10 36 5', b, 4) + P('M37 10Q47 3 54 10Q45 19 37 10Z', c),
    backpack: (a, b, c) => L('M24 16V9Q24 4 32 4Q40 4 40 9V16', a, 4) + R(13, 14, 38, 46, a, 11) + R(19, 38, 26, 16, b, 4) + R(19, 22, 26, 6, c, 2),
    moon: (a) => P('M44 7A26 26 0 1 0 57 44A22 22 0 0 1 44 7Z', a),
    leaf: (a, b) => P('M9 55C5 28 24 8 57 7C57 40 40 59 9 55Z', a) + L('M9 55C24 40 36 28 48 15', b, 3),
    shoe: (a, b, c) => P('M5 44V28L16 26L22 35H33L43 27C53 29 59 37 59 46V50H5Z', a) + R(5, 50, 54, 7, b, 3.5) + L('M22 35L26 44M30 35L34 44', c, 2.5) + L('M44 38H53', c, 2.5),
    stopwatch: (a, b, c) => R(27, 4, 10, 7, a, 2) + L('M47 14L52 9', a, 4.5) + C(32, 37, 23, a) + C(32, 37, 17.5, c) + L('M32 37V24M32 37L42 43', b, 3.6),
    medal: (a, b, c) => poly('19,3 31,3 36,28 26,28', b) + poly('45,3 33,3 28,28 38,28', c) + C(32, 43, 17, a) + C(32, 43, 11, b, 'opacity=".3"'),
    flag: (a, b, c) => R(9, 5, 4, 58, b, 2) + [0, 1, 2].map((r) => [0, 1, 2, 3].map((k) => R(13 + k * 10, 7 + r * 10, 10, 10, (r + k) % 2 ? a : c)).join('')).join(''),
    bolt: (a) => poly('37,3 13,36 28,36 22,61 51,25 34,25', a),
    confetti: (a, b, c) => G('transform="rotate(25 20 20)"', R(12, 14, 14, 8, a)) + G('transform="rotate(-30 44 22)"', R(36, 18, 14, 8, b)) + G('transform="rotate(60 30 46)"', R(22, 42, 14, 8, c)),
  };

  // ---- palettes and motifs per theme. cols = colour pool; 'name:0,1,2' picks colours by index (or #hex).
  const THEMES = {
    default: { light: false },
    football: {
      pal: { bg: '#0d4a28', bg2: '#17803f', text: '#ffffff', accent: '#ffffff', on: '#0d4a28', panel: 'rgba(8,52,28,.75)', line: '#6fbf8c' },
      cols: ['#ffffff', '#15321f', '#ffd54a', '#e53935'], fall: null,
      motifs: ['ball_soccer:0,1', 'trophy:2,0', 'star:2', 'ball_soccer:0,1', 'sparkle:0', 'star:0'],
    },
    handball: {
      pal: { bg: '#0a2757', bg2: '#16438c', text: '#ffffff', accent: '#ff8a1f', on: '#0a2757', panel: 'rgba(8,32,72,.75)', line: '#6f9be0' },
      cols: ['#ff8a1f', '#ffffff', '#7fb5ff', '#ffd54a'],
      motifs: ['ball_handball:0,1', 'trophy:3,0', 'star:1', 'ball_handball:0,1', 'sparkle:2', 'star:3'],
    },
    gymnastics: {
      pal: { bg: '#3a1862', bg2: '#6c2a92', text: '#ffffff', accent: '#ff7ab8', on: '#3a1862', panel: 'rgba(48,18,80,.75)', line: '#c58bf0' },
      cols: ['#ff7ab8', '#ffd166', '#7ee0ff', '#ffffff'],
      motifs: ['ribbon:0,1', 'star:1', 'ribbon:2,3', 'sparkle:3', 'heart:0', 'ribbon:1,0', 'star:2'],
    },
    springgym: {
      pal: { bg: '#05545f', bg2: '#0b94a5', text: '#ffffff', accent: '#ffc02e', on: '#05545f', panel: 'rgba(4,66,76,.75)', line: '#74d3de' },
      cols: ['#ffc02e', '#ffffff', '#fb8500', '#bff1f7'],
      motifs: ['jumper:0,1', 'star:2', 'cloud:3', 'jumper:1,2', 'sparkle:0', 'star:1'],
    },
    floorball: {
      pal: { bg: '#141414', bg2: '#2c2c2c', text: '#ffffff', accent: '#ffd400', on: '#141414', panel: 'rgba(0,0,0,.65)', line: '#888888' },
      cols: ['#ffd400', '#ffffff', '#4fc3f7', '#ff5252'],
      motifs: ['ball_floorball:0,1', 'stick:1', 'ball_floorball:1,2', 'trophy:0,1', 'stick:0', 'star:0'],
    },
    christmas: {
      big: true,
      pal: { bg: '#0b3b2b', bg2: '#15603f', text: '#fff6e5', accent: '#f4c95d', on: '#0b3b2b', panel: 'rgba(6,38,27,.78)', line: '#7dbf9c' },
      cols: ['#d62839', '#f4c95d', '#ffffff', '#2e9460', '#8ec5ff'],
      motifs: ['bauble:0,1,2', 'tree:3,1,0', 'bell:1,0', 'holly:3,0', 'bauble:1,0,2', 'star:1', 'bauble:4,2,1', 'snowflake:2'],
      fall: ['snowflake:2', 'snowflake:4', 'dot:2'],
      hero: ['tree:3,1,0', 'bauble:0,1,2', 'holly:3,0', 'bauble:1,0,2', 'bell:1,0'],
      top: { kind: 'lights', cols: [0, 1, 4, 3] },
      bottom: { kind: 'row', motifs: ['tree:3,1,0', 'holly:3,0', 'bauble:0,1,2', 'holly:3,0'] },
    },
    easter: {
      big: true, light: true,
      pal: { bg: '#fff5c6', bg2: '#d6f0c2', text: '#3b4a27', accent: '#e07a1f', on: '#ffffff', panel: 'rgba(255,255,255,.78)', line: '#a9c27a' },
      cols: ['#f48fb1', '#ffd54a', '#7fc784', '#8fc9f2', '#c79be0'],
      motifs: ['egg:0,1,3', 'chick:1,2,4', 'tulip:0,1,2', 'egg:4,2,0', 'bunny:#ffffff,0,#555555', 'flower:1,0', 'egg:3,1,2', 'tulip:4,0,2'],
      hero: ['bunny:#ffffff,0,#555555', 'egg:0,1,3', 'tulip:0,1,2', 'chick:1,2,4', 'egg:4,2,0'],
      top: { kind: 'bunting', cols: [0, 1, 2, 3, 4] },
      bottom: { kind: 'row', motifs: ['tulip:0,1,2', 'egg:3,1,2', 'tulip:1,0,2', 'egg:4,2,0', 'tulip:4,0,2', 'egg:0,1,3'] },
    },
    midsummer: {
      pal: { bg: '#1f6fb5', bg2: '#5db8ea', text: '#ffffff', accent: '#ffe066', on: '#1d4c78', panel: 'rgba(20,80,130,.7)', line: '#bde3f7' },
      cols: ['#ffffff', '#ffe066', '#ff6b6b', '#7bd389'],
      motifs: ['sun:1', 'flower:0,1', 'cloud:0', 'flower:2,1', 'tulip:2,1,3', 'flower:1,2', 'flame:#ff9f1c,#ffe066', 'sparkle:1'],
    },
    copper: {
      big: true,
      pal: { bg: '#28150c', bg2: '#4d2815', text: '#ffeedd', accent: '#e8a068', on: '#28150c', panel: 'rgba(36,18,10,.78)', line: '#a9693a' },
      cols: ['#e8a068', '#b87333', '#f6c9a0', '#8a4a22'],
      motifs: ['rings:0,1,2', 'heart:0', 'star:2', 'sparkle:0', 'heart:1', 'rings:2,0,1', 'sparkle:2', 'star:0'],
      fall: ['sparkle:0', 'sparkle:2', 'dot:1'],
      hero: ['rings:0,1,2', 'heart:0', 'heart:1', 'star:2', 'sparkle:0'],
      medallion: { text: '12½', a: '#e8a068', b: '#8a4a22', on: '#28150c' },
      top: { kind: 'lights', cols: [0, 2, 1] },
      bottom: { kind: 'row', motifs: ['heart:0', 'sparkle:2', 'heart:1', 'sparkle:0'] },
    },
    wedding: {
      big: true, light: true,
      pal: { bg: '#fbf3ea', bg2: '#f1dccd', text: '#4a3426', accent: '#a8803f', on: '#ffffff', panel: 'rgba(255,251,246,.85)', line: '#d3b894' },
      cols: ['#c9a66b', '#e8b4b8', '#ffffff', '#8aa67a', '#f6d7a8'],
      motifs: ['rings:0,0,1', 'heart:1', 'flower:2,0', 'wreath:3,1', 'sparkle:0', 'flower:1,4', 'dove:0,2', 'heart:4'],
      fall: ['heart:1', 'sparkle:0', 'dot:4'],
      hero: ['flower:2,0', 'flower:1,4', 'wreath:3,1', 'rings:0,0,1', 'heart:1'],
      top: { kind: 'row', motifs: ['flower:2,0', 'wreath:3,1', 'flower:1,4', 'wreath:3,1'] },
      bottom: { kind: 'row', motifs: ['wreath:3,1', 'flower:1,4', 'heart:1', 'flower:2,0'] },
    },
    silver: {
      big: true,
      pal: { bg: '#1b2130', bg2: '#35425a', text: '#f3f6fa', accent: '#dfe5ee', on: '#1b2130', panel: 'rgba(20,26,40,.78)', line: '#8a97ad' },
      cols: ['#dfe5ee', '#9aa6ba', '#ffffff', '#5f7090'],
      motifs: ['rings:0,1,2', 'bell:0,1', 'heart:0', 'champagne:0,1,2', 'sparkle:2', 'star:0', 'sparkle:0', 'heart:1'],
      fall: ['sparkle:2', 'sparkle:0', 'dot:1'],
      hero: ['rings:0,1,2', 'champagne:0,1,2', 'bell:0,1', 'heart:0', 'sparkle:2'],
      medallion: { text: '25', a: '#dfe5ee', b: '#6c7a94', on: '#1b2130' },
      top: { kind: 'lights', cols: [0, 2, 1] },
      bottom: { kind: 'row', motifs: ['sparkle:2', 'heart:0', 'sparkle:0', 'heart:1'] },
    },
    birthday: {
      big: true,
      pal: { bg: '#231a69', bg2: '#4b2a9c', text: '#ffffff', accent: '#ffcf33', on: '#231a69', panel: 'rgba(28,20,86,.78)', line: '#9d8cf0' },
      cols: ['#ff5d8f', '#ffcf33', '#4dd0e1', '#7be495', '#ffffff'],
      motifs: ['balloon:0,4', 'cake:2,0,1', 'partyhat:3,1,0', 'balloon:1,4', 'present:4,0,1', 'balloon:2,4', 'star:1', 'balloon:3,4', 'sparkle:4'],
      fall: ['confetti:0,1,2', 'confetti:3,4,1', 'dot:0', 'dot:2'],
      hero: ['cake:2,0,1', 'balloon:0,4', 'balloon:1,4', 'present:4,0,1', 'partyhat:3,1,0'],
      top: { kind: 'bunting', cols: [0, 1, 2, 3] },
      bottom: { kind: 'row', motifs: ['balloon:0,4', 'present:4,0,1', 'balloon:2,4', 'partyhat:3,1,0', 'balloon:1,4'] },
    },
    baptism: {
      big: true, light: true,
      pal: { bg: '#e9f4fd', bg2: '#c6e0f4', text: '#2a496a', accent: '#3f86bf', on: '#ffffff', panel: 'rgba(255,255,255,.82)', line: '#9fc6e4' },
      cols: ['#7fb2de', '#ffffff', '#f2cf80', '#bcd9ef', '#eab4be'],
      motifs: ['drop:0,1', 'dove:1,0', 'shell:4,1', 'star:2', 'cloud:1', 'sparkle:2', 'drop:3,1', 'heart:4', 'dove:1,0'],
      fall: ['dot:1', 'sparkle:2', 'drop:3,1'],
      hero: ['dove:1,0', 'cloud:1', 'drop:0,1', 'shell:4,1', 'star:2'],
      top: { kind: 'row', motifs: ['cloud:1', 'star:2', 'cloud:1', 'sparkle:2'] },
      bottom: { kind: 'row', motifs: ['drop:0,1', 'shell:4,1', 'drop:3,1', 'shell:2,1'] },
    },
    newyear: {
      big: true,
      pal: { bg: '#080a1c', bg2: '#1b2152', text: '#ffffff', accent: '#f6d365', on: '#080a1c', panel: 'rgba(8,10,28,.78)', line: '#6f78c8' },
      cols: ['#f6d365', '#ffffff', '#ff7eb3', '#7afcff'],
      motifs: ['firework:0,2,1', 'champagne:0,1,3', 'star:0', 'firework:3,1,0', 'sparkle:1', 'firework:2,0,1', 'sparkle:0', 'star:1'],
      fall: ['sparkle:0', 'sparkle:1', 'dot:2', 'sparkle:3'],
      hero: ['champagne:0,1,3', 'firework:0,2,1', 'firework:3,1,0', 'star:0', 'sparkle:1'],
      top: { kind: 'row', motifs: ['star:0', 'sparkle:1', 'star:2', 'sparkle:3'] },
      bottom: { kind: 'row', motifs: ['sparkle:0', 'star:1', 'sparkle:2', 'star:3'] },
    },
    halloween: {
      big: true,
      pal: { bg: '#130820', bg2: '#32154a', text: '#fff0e0', accent: '#ff8c1a', on: '#130820', panel: 'rgba(19,8,32,.78)', line: '#8f55c4' },
      cols: ['#ff8c1a', '#8a3fd1', '#ffffff', '#6bd16b', '#1d1028'],
      motifs: ['pumpkin:0,1,3', 'bat:1', 'ghost:2,4', 'pumpkin:0,1,3', 'bat:4', 'star:0', 'ghost:2,4', 'sparkle:3'],
      fall: ['bat:4', 'dot:0', 'bat:1'],
      hero: ['pumpkin:0,1,3', 'ghost:2,4', 'bat:1', 'pumpkin:0,1,3', 'bat:4'],
      top: { kind: 'bunting', cols: [0, 1, 3] },
      bottom: { kind: 'row', motifs: ['pumpkin:0,1,3', 'ghost:2,4', 'pumpkin:0,1,3', 'bat:1'] },
    },
    graduation: {
      big: true,
      pal: { bg: '#8a1226', bg2: '#bb1d38', text: '#ffffff', accent: '#ffffff', on: '#8a1226', panel: 'rgba(100,10,26,.75)', line: '#f0a0ae' },
      cols: ['#ffffff', '#ffd166', '#1c1c1c', '#e63946'],
      motifs: ['cap:0,3,2', 'star:1', 'wreath:1,0', 'cap:0,3,2', 'sparkle:0', 'balloon:0,1', 'star:0', 'balloon:1,0'],
      fall: ['confetti:0,1,3', 'dot:0', 'dot:1'],
      hero: ['cap:0,3,2', 'wreath:1,0', 'balloon:0,1', 'balloon:1,0', 'star:1'],
      top: { kind: 'bunting', cols: [0, 3, 1] },
      bottom: { kind: 'row', motifs: ['cap:0,3,2', 'star:1', 'cap:0,3,2', 'star:0'] },
    },
    confirmation: {
      big: true, light: true,
      pal: { bg: '#ecf3e8', bg2: '#cfe3ca', text: '#2d4733', accent: '#4f8656', on: '#ffffff', panel: 'rgba(255,255,255,.8)', line: '#9fc29f' },
      cols: ['#4f8656', '#ffffff', '#e5bf6f', '#b6d6b1'],
      motifs: ['dove:0,1', 'flower:1,2', 'wreath:0,3', 'sparkle:2', 'heart:3', 'flower:2,0', 'star:2', 'dove:1,0'],
      fall: ['sparkle:2', 'dot:1'],
      hero: ['dove:1,0', 'flower:1,2', 'wreath:0,3', 'flower:2,0', 'heart:3'],
      top: { kind: 'row', motifs: ['wreath:0,3', 'sparkle:2', 'flower:1,2', 'sparkle:2'] },
      bottom: { kind: 'row', motifs: ['flower:1,2', 'wreath:0,3', 'heart:3', 'wreath:0,3'] },
    },
    fastelavn: {
      pal: { bg: '#c91f3a', bg2: '#f0603a', text: '#ffffff', accent: '#ffd23f', on: '#7a0f22', panel: 'rgba(120,14,34,.7)', line: '#ffb3a0' },
      cols: ['#ffd23f', '#2ec4b6', '#ffffff', '#ff7ab8', '#7a0f22'],
      motifs: ['partyhat:1,0,3', 'cat:4,3,2', 'barrel:0,1,4', 'streamer:2', 'balloon:3,2', 'confetti:0,1,2', 'streamer:1', 'star:0'],
    },
    age18: {
      big: true,
      pal: { bg: '#0d0b2e', bg2: '#35296b', text: '#ffffff', accent: '#2de2e6', on: '#0d0b2e', panel: 'rgba(13,11,46,.78)', line: '#8b7be0' },
      cols: ['#2de2e6', '#ff4fa3', '#ffffff', '#ffd23f'],
      motifs: ['balloon:0,2', 'star:3', 'sparkle:1', 'balloon:1,2', 'firework:0,1,3', 'partyhat:1,3,0', 'sparkle:0', 'star:2'],
      fall: ['confetti:0,1,3', 'sparkle:2', 'dot:1'],
      hero: ['balloon:0,2', 'balloon:1,2', 'firework:0,1,3', 'partyhat:1,3,0', 'star:3'],
      medallion: { text: '18', a: '#2de2e6', b: '#0d0b2e', on: '#0d0b2e' },
      top: { kind: 'bunting', cols: [0, 1, 3] },
      bottom: { kind: 'row', motifs: ['star:3', 'sparkle:0', 'star:1', 'sparkle:2'] },
    },
    age30: {
      big: true,
      pal: { bg: '#0f2e2c', bg2: '#1d5e58', text: '#ffffff', accent: '#f4c95d', on: '#0f2e2c', panel: 'rgba(10,38,36,.78)', line: '#78c2b8' },
      cols: ['#f4c95d', '#ffffff', '#ff8f70', '#8fe3d6'],
      motifs: ['champagne:0,1,3', 'balloon:2,1', 'star:0', 'balloon:3,1', 'sparkle:1', 'present:1,0,2', 'sparkle:0', 'star:2'],
      fall: ['confetti:0,2,3', 'sparkle:1', 'dot:0'],
      hero: ['champagne:0,1,3', 'balloon:2,1', 'balloon:3,1', 'present:1,0,2', 'star:0'],
      medallion: { text: '30', a: '#f4c95d', b: '#0f2e2c', on: '#0f2e2c' },
      top: { kind: 'lights', cols: [0, 2, 3] },
      bottom: { kind: 'row', motifs: ['balloon:2,1', 'star:0', 'balloon:3,1', 'sparkle:1'] },
    },
    age40: {
      big: true,
      pal: { bg: '#35101c', bg2: '#6d1f3d', text: '#ffffff', accent: '#ebc872', on: '#35101c', panel: 'rgba(46,12,24,.78)', line: '#c87a94' },
      cols: ['#ebc872', '#ffffff', '#e8798f', '#f3a9b8'],
      motifs: ['champagne:0,1,2', 'heart:2', 'star:0', 'balloon:2,1', 'sparkle:1', 'cake:0,2,1', 'sparkle:0', 'heart:3'],
      fall: ['confetti:0,2,3', 'sparkle:0', 'dot:1'],
      hero: ['champagne:0,1,2', 'cake:0,2,1', 'balloon:2,1', 'heart:2', 'star:0'],
      medallion: { text: '40', a: '#ebc872', b: '#35101c', on: '#35101c' },
      top: { kind: 'lights', cols: [0, 2, 3] },
      bottom: { kind: 'row', motifs: ['heart:2', 'sparkle:0', 'heart:3', 'sparkle:1'] },
    },
    age50: {
      big: true,
      pal: { bg: '#14110a', bg2: '#3a2f12', text: '#ffffff', accent: '#e6c35c', on: '#14110a', panel: 'rgba(20,16,6,.8)', line: '#b89a45' },
      cols: ['#e6c35c', '#ffffff', '#b8892b', '#f6e3a0'],
      motifs: ['champagne:0,1,3', 'balloon:0,1', 'star:3', 'balloon:2,1', 'sparkle:0', 'trophy:0,2', 'sparkle:3', 'star:0'],
      fall: ['confetti:0,2,3', 'sparkle:0', 'sparkle:3'],
      hero: ['champagne:0,1,3', 'balloon:0,1', 'trophy:0,2', 'balloon:2,1', 'star:3'],
      medallion: { text: '50', a: '#e6c35c', b: '#14110a', on: '#14110a' },
      top: { kind: 'bunting', cols: [0, 2, 3] },
      bottom: { kind: 'row', motifs: ['star:0', 'sparkle:3', 'star:2', 'sparkle:1'] },
    },
    age60: {
      big: true,
      pal: { bg: '#0f2542', bg2: '#215084', text: '#ffffff', accent: '#e9d8a6', on: '#0f2542', panel: 'rgba(12,30,56,.78)', line: '#86a9d6' },
      cols: ['#e9d8a6', '#ffffff', '#7fb2de', '#c9a66b'],
      motifs: ['champagne:0,1,2', 'balloon:2,1', 'star:0', 'balloon:3,1', 'sparkle:1', 'cake:0,1,3', 'sparkle:0', 'heart:2'],
      fall: ['confetti:0,1,2', 'sparkle:0', 'dot:2'],
      hero: ['champagne:0,1,2', 'cake:0,1,3', 'balloon:2,1', 'balloon:3,1', 'star:0'],
      medallion: { text: '60', a: '#e9d8a6', b: '#0f2542', on: '#0f2542' },
      top: { kind: 'lights', cols: [0, 1, 2] },
      bottom: { kind: 'row', motifs: ['star:0', 'heart:2', 'sparkle:1', 'heart:3'] },
    },
    anniversary: {
      big: true,
      pal: { bg: '#0b1f3a', bg2: '#1f3f6b', text: '#f7f6f2', accent: '#c9a66b', on: '#0b1f3a', panel: 'rgba(8,22,42,.78)', line: '#7e93b3' },
      cols: ['#c9a66b', '#ffffff', '#e5d3a8', '#7e93b3'],
      motifs: ['trophy:0,2', 'star:0', 'wreath:0,2', 'sparkle:1', 'champagne:0,1,2', 'star:2', 'medal:0,2,3', 'sparkle:0'],
      fall: ['sparkle:0', 'sparkle:1', 'dot:2'],
      hero: ['trophy:0,2', 'wreath:0,2', 'champagne:0,1,2', 'medal:0,2,3', 'star:0'],
      top: { kind: 'lights', cols: [0, 2, 1] },
      bottom: { kind: 'row', motifs: ['star:0', 'wreath:0,2', 'star:2', 'wreath:2,0'] },
    },
    schoolstart: {
      big: true,
      pal: { bg: '#1c5fbd', bg2: '#47aee9', text: '#ffffff', accent: '#ffd23f', on: '#143f80', panel: 'rgba(20,70,140,.72)', line: '#bfe3fa' },
      cols: ['#ffd23f', '#ff6b6b', '#ffffff', '#7bd389', '#143f80'],
      motifs: ['pencil:0,2,1', 'book:2,1,0', 'apple:1,3,3', 'backpack:1,0,2', 'star:0', 'pencil:3,2,1', 'sparkle:2', 'apple:3,0,1'],
      fall: ['confetti:0,1,3', 'star:0', 'dot:2'],
      hero: ['backpack:1,0,2', 'book:2,1,0', 'pencil:0,2,1', 'apple:1,3,3', 'star:0'],
      top: { kind: 'bunting', cols: [0, 1, 3, 2] },
      bottom: { kind: 'row', motifs: ['pencil:0,2,1', 'apple:1,3,3', 'book:2,1,0', 'pencil:3,2,1', 'backpack:1,0,2'] },
    },
    naming: {
      big: true, light: true,
      pal: { bg: '#fdf6ea', bg2: '#e3eedb', text: '#46503f', accent: '#6f9a76', on: '#ffffff', panel: 'rgba(255,252,246,.85)', line: '#bccdb0' },
      cols: ['#6f9a76', '#f2cf80', '#ffffff', '#eab4be', '#a9c7e6'],
      motifs: ['moon:1', 'leaf:0,1', 'star:1', 'cloud:2', 'heart:3', 'leaf:0,1', 'flower:2,1', 'sparkle:1', 'cloud:4'],
      fall: ['leaf:0,1', 'dot:2', 'sparkle:1'],
      hero: ['moon:1', 'leaf:0,1', 'cloud:2', 'flower:2,1', 'heart:3'],
      top: { kind: 'row', motifs: ['leaf:0,1', 'star:1', 'leaf:0,1', 'sparkle:1'] },
      bottom: { kind: 'row', motifs: ['leaf:0,1', 'flower:2,1', 'leaf:0,1', 'heart:3'] },
    },
    running: {
      big: true,
      pal: { bg: '#10183a', bg2: '#d6453d', text: '#ffffff', accent: '#ffd166', on: '#10183a', panel: 'rgba(16,24,58,.72)', line: '#ffb4a0' },
      cols: ['#ffd166', '#ffffff', '#10183a', '#4fc3f7', '#ff8a5c'],
      motifs: ['shoe:1,0,2', 'stopwatch:0,2,1', 'medal:0,3,4', 'bolt:0', 'shoe:0,1,2', 'flag:1,2,0', 'star:0', 'sparkle:1'],
      fall: null,
      hero: ['shoe:1,0,2', 'medal:0,3,4', 'stopwatch:0,2,1', 'bolt:0', 'flag:1,2,0'],
      top: null,
      bottom: { kind: 'check' },
    },
  };
  const ids = Object.keys(THEMES);

  // ---- helpers
  const hash = (s) => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const uri = (inner, vb = '0 0 64 64') => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${inner}</svg>`)}`;

  // 'name:0,1,2' -> inner svg string of that motif with colours from the theme pool
  function motif(th, spec, i = 0) {
    const [name, cs] = String(spec).split(':');
    const pool = th.cols;
    const pick = (tok, k) => (tok === undefined ? pool[(i + k) % pool.length] : (/^\d+$/.test(tok) ? pool[Number(tok) % pool.length] : tok));
    const toks = cs ? cs.split(',') : [];
    return M[name](pick(toks[0], 0), pick(toks[1], 1), pick(toks[2], 2));
  }
  const place = (inner, x, y, size, rot) => `<g transform="translate(${x - size / 2} ${y - size / 2}) rotate(${rot} ${size / 2} ${size / 2}) scale(${size / 64})">${inner}</g>`;

  function strip(th, def, textColor) {
    const cols = (def.cols || []).map((k) => th.cols[k % th.cols.length]);
    if (def.kind === 'bunting' || def.kind === 'lights') {
      const wire = L('M0 6Q40 22 80 6Q120 22 160 6', textColor, 2, 'opacity=".7"');
      let out = wire;
      [20, 60, 100, 140].forEach((x, k) => {
        const y = 12; const col = cols[k % cols.length];
        if (def.kind === 'bunting') out += poly(`${x - 11},${y - 1} ${x + 11},${y - 1} ${x},${y + 27}`, col);
        else out += R(x - 3, y - 1, 6, 7, '#444', 1) + C(x, y + 13, 14, col, 'opacity=".22"') + C(x, y + 13, 7, col);
      });
      return { uri: uri(out, '0 0 160 44'), ratio: 160 / 44 };
    }
    if (def.kind === 'check') {
      const cells = [0, 1].map((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ((r + k) % 2 ? '' : R(k * 8, r * 8, 8, 8, '#ffffff'))).join('')).join('');
      return { uri: uri(R(0, 0, 64, 16, '#111111') + cells, '0 0 64 16'), ratio: 4 };
    }
    const n = def.motifs.length; const w = n * 60;
    let out = '';
    def.motifs.forEach((m, k) => { out += place(motif(th, m, k), 30 + k * 60, 32, 48, k % 2 ? 6 : -6); });
    return { uri: uri(out, `0 0 ${w} 64`), ratio: w / 64 };
  }

  function medallion(th, md) {
    const inner = `${poly('34,84 26,114 40,106 50,116 52,86', md.b)}${poly('66,84 74,114 60,106 50,116 48,86', md.b)}${C(50, 48, 46, md.a)}<circle cx="50" cy="48" r="38" fill="none" stroke="${md.b}" stroke-width="2.2"/>${C(50, 48, 31, md.b, 'opacity=".12"')}<text x="50" y="${md.text.length > 2 ? 60 : 62}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="700" font-size="${md.text.length > 2 ? 29 : 36}" fill="${md.on}">${md.text}</text>${[[14, 14], [86, 12], [8, 56], [92, 54]].map(([x, y]) => place(M.sparkle(md.a), x, y, 14, 0)).join('')}`;
    return uri(inner, '0 0 100 118');
  }

  function corner(th) {
    // five motifs gathered in the lower-left corner of a 100x100 box
    const slots = [[30, 70, 54, -8], [70, 84, 38, 10], [12, 36, 34, 14], [56, 46, 28, -18], [88, 56, 22, 20]];
    const inner = th.hero.map((m, k) => place(motif(th, m, k), ...slots[k % slots.length])).join('');
    return uri(inner, '0 0 100 100');
  }

  // Pure description of what to paint: CSS variables plus decorative nodes.
  function build(id) {
    const th = THEMES[id];
    if (!th) return null;
    if (!th.pal) return { vars: {}, nodes: [], light: false };
    const p = th.pal;
    const light = !!th.light;
    const vars = {
      '--b-bg': p.bg, '--b-bg2': p.bg2, '--b-text': p.text, '--b-accent': p.accent, '--b-on': p.on, '--b-panel': p.panel, '--b-line': p.line,
      '--b-muted': light ? p.text : '#c3cbd8', '--b-soft': light ? p.text : '#e1e5ec',
      '--b-field': '#ffffff', '--b-err': light ? '#b3261e' : '#ff9c94', '--b-shadow': light ? 'rgba(255,255,255,.9)' : 'rgba(0,0,0,.9)',
    };
    const rand = rng(hash(id));
    const nodes = [];
    const big = !!th.big;
    // scattered motifs around the edges, never over the middle
    const placed = [];
    const count = big ? 22 : 15;
    for (let k = 0, tries = 0; placed.length < count && tries < 600; tries++) {
      const x = 2 + rand() * 94; const y = (big ? 14 : 10) + rand() * (big ? 70 : 80);
      if (x > 17 && x < 83 && y > 12 && y < 86) continue;
      if (big && y > 68 && (x < 27 || x > 73)) continue;
      if (placed.some((q) => Math.hypot(q.x - x, q.y - y) < 9)) continue;
      const size = 4.6 + rand() * 3.6;
      placed.push({ x, y, size, rot: Math.round(rand() * 50 - 25), d: 5 + rand() * 5, dl: -rand() * 8 });
      k++;
    }
    placed.forEach((q, k) => nodes.push({ cls: 'm', uri: uri(motif(th, th.motifs[k % th.motifs.length], k)), style: { left: `${q.x}%`, top: `${q.y}%`, '--s': `${q.size}vmin`, '--r': `${q.rot}deg`, '--d': `${q.d}s`, '--dl': `${q.dl}s`, '--o': light ? '.55' : (big ? '.6' : '.42') } }));
    if (th.fall) {
      for (let k = 0; k < 14; k++) {
        nodes.push({ cls: 'f', uri: uri(motif(th, th.fall[k % th.fall.length], k)), style: { left: `${Math.round(rand() * 97)}%`, '--s': `${2 + rand() * 2.6}vmin`, '--d': `${14 + rand() * 12}s`, '--dl': `${-rand() * 24}s`, '--sx': `${Math.round(rand() * 14 - 7)}vmin`, '--o': '.7' } });
      }
    }
    if (big) {
      if (th.top) { const s = strip(th, th.top, p.text); nodes.push({ cls: 'strip top', uri: s.uri, style: { '--ratio': s.ratio } }); }
      if (th.bottom) { const s = strip(th, th.bottom, p.text); nodes.push({ cls: 'strip bottom', uri: s.uri, style: { '--ratio': s.ratio } }); }
      nodes.push({ cls: 'corner bl', uri: corner(th), style: {} });
      if (th.medallion) nodes.push({ cls: 'medal', uri: medallion(th, th.medallion), style: {} });
      else nodes.push({ cls: 'corner br', uri: corner(th), style: {} });
    }
    return { vars, nodes, light };
  }

  // Preview chip for the admin picker: gradient + three motifs.
  function swatch(id) {
    const th = THEMES[id];
    if (!th.pal) return { bg: 'linear-gradient(150deg,#0B1F3A,#33445E)', uris: [uri(M.star('#C9A66B')), uri(M.sparkle('#F7F6F2'))] };
    const list = th.hero || th.motifs;
    return { bg: `linear-gradient(150deg, ${th.pal.bg}, ${th.pal.bg2})`, uris: list.slice(0, 3).map((m, k) => uri(motif(th, m, k))) };
  }

  // ---- painting (browser only)
  function apply(id, opts = {}) {
    const body = document.body;
    document.querySelector('.decor')?.remove();
    for (const k of [...body.style]) if (k.startsWith('--b-')) body.style.removeProperty(k);
    body.classList.remove('themed');
    const spec = THEMES[id] ? build(id) : null;
    if (!spec || !spec.nodes.length) return;
    body.classList.add('themed');
    for (const [k, v] of Object.entries(spec.vars)) body.style.setProperty(k, v);
    const layer = document.createElement('div');
    layer.className = 'decor';
    layer.setAttribute('aria-hidden', 'true');
    if (opts.top) layer.style.setProperty('--top', opts.top);
    for (const n of spec.nodes) {
      const isStrip = n.cls.startsWith('strip');
      const el = document.createElement(isStrip ? 'div' : 'img'); // strips repeat sideways, so they are backgrounds
      el.className = n.cls;
      if (isStrip) el.style.backgroundImage = `url("${n.uri}")`;
      else { el.alt = ''; el.decoding = 'async'; el.src = n.uri; }
      for (const [k, v] of Object.entries(n.style)) el.style.setProperty(k, v);
      layer.append(el);
    }
    body.prepend(layer);
  }

  return { ids, build, swatch, apply };
})();

if (typeof module !== 'undefined') module.exports = Themes;
