'use strict';
// @ts-check
/**
 * The agent's own screen on a phone, for what has no page of its own: a menu, a setup question, an answer to be typed. Rows as
 * wide as a desk's are folded to the phone's width, at words, under where they began. An agent picks its colours for the
 * background of the terminal it is on, which may not be the phone's: what would be hard to read here is made lighter or darker.
 */
const { charWidth, wrap } = require('../../../src/addon/sdk.js').ui;
const { light } = require('./look.js');

/** @typedef {import('./look').Rgb} Rgb */
/** @typedef {{fg: Rgb|null, bg: Rgb|null, bold: boolean, italic: boolean, line: boolean, turned: boolean}} Style */
/** @typedef {{ch: string, style: Style}} Mark */

const BASIC = /** @type {Rgb[]} */ ([[40, 44, 52], [224, 108, 117], [152, 195, 121], [229, 192, 123], [97, 175, 239], [198, 120, 221], [86, 182, 194],
  [200, 204, 212], [110, 118, 130], [240, 140, 148], [181, 217, 156], [240, 210, 150], [140, 200, 250], [215, 155, 235], [130, 210, 220], [241, 245, 249]]);
/** @type {Style} */
const PLAIN = { fg: null, bg: null, bold: false, italic: false, line: false, turned: false };

/** One of the 256 colours. @param {number} n @returns {Rgb} */
function indexed(n) {
  if (n < 16) return BASIC[n];
  if (n > 231) { const g = 8 + (n - 232) * 10; return [g, g, g]; }
  const c = n - 16;
  const at = (/** @type {number} */ v) => (v ? 55 + v * 40 : 0);
  return [at(Math.floor(c / 36)), at(Math.floor(c / 6) % 6), at(c % 6)];
}

/** @param {Style} from @param {string} params @returns {Style} */
function styled(from, params) {
  const p = params.split(/[;:]/).map(Number);
  let l = { ...from };
  for (let i = 0; i < p.length; i++) {
    const n = p[i];
    if (n === 0) l = { ...PLAIN };
    else if (n === 1) l.bold = true;
    else if (n === 3) l.italic = true;
    else if (n === 4) l.line = true;
    else if (n === 7) l.turned = true;
    else if (n === 22) l.bold = false;
    else if (n === 23) l.italic = false;
    else if (n === 24) l.line = false;
    else if (n === 27) l.turned = false;
    else if (n === 39) l.fg = null;
    else if (n === 49) l.bg = null;
    else if (n >= 30 && n <= 37) l.fg = BASIC[n - 30];
    else if (n >= 40 && n <= 47) l.bg = BASIC[n - 40];
    else if (n >= 90 && n <= 97) l.fg = BASIC[n - 82];
    else if (n >= 100 && n <= 107) l.bg = BASIC[n - 92];
    else if (n === 38 || n === 48) {
      const colour = p[i + 1] === 5 ? indexed(p[i + 2] || 0) : /** @type {Rgb} */ ([p[i + 2] || 0, p[i + 3] || 0, p[i + 4] || 0]);
      l[n === 38 ? 'fg' : 'bg'] = colour;
      i += p[i + 1] === 5 ? 2 : 4;
    }
  }
  return l;
}

const PART = /\x1b\[([\d;:]*)m|\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b.|([^\x1b])/gsu;

/** A row of text with colours, the blanks at its end left out. @param {string} s @param {Style} from @returns {{marks: Mark[], style: Style}} */
function marksOf(s, from) {
  /** @type {Mark[]} */ const marks = [];
  let style = from;
  for (const m of s.matchAll(PART)) {
    if (m[2] !== undefined) { if (m[2] >= ' ') marks.push({ ch: m[2], style }); } else if (m[1] !== undefined) style = styled(style, m[1] || '0');
  }
  let end = marks.length;
  while (end && marks[end - 1].ch === ' ' && !marks[end - 1].style.bg && !marks[end - 1].style.turned) end--;
  return { marks: marks.slice(0, end), style };
}

const contrast = (/** @type {Rgb} */ a, /** @type {Rgb} */ b) => {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** The colour, or the nearest to it towards white or black that can be read on `bg`. @param {Rgb} fg @param {Rgb} bg @returns {Rgb} */
function readable(fg, bg) {
  const to = light(bg) > 0.3 ? 0 : 255;
  let c = fg;
  for (let k = 0; k < 10 && contrast(c, bg) < 4; k++) c = /** @type {Rgb} */ (c.map((v) => Math.round(v + (to - v) * 0.2)));
  return c;
}

const rgb = (/** @type {string} */ s) => /** @type {Rgb} */ (s.split(';').map(Number));

/** @param {Mark[]} marks @param {number} cols @param {number} indent @param {import('./look').Look} look @returns {import('./look').Row} */
function rowOf(marks, cols, indent, look) {
  const [page, text] = [rgb(look.c.page), rgb(look.c.text)];
  const blank = { ch: ' ', fg: look.c.text, bg: look.c.page, s: '' };
  /** @type {import('./look').Cell[]} */ const cells = Array.from({ length: indent }, () => blank);
  for (const { ch, style: l } of marks) {
    const w = charWidth(ch);
    if (!w) continue;
    if (cells.length + w > cols) break;
    let [fg, bg] = [l.fg || (l.bg ? readable(text, l.bg) : text), l.bg || page];
    if (l.turned) [fg, bg] = [bg, fg];
    const cell = { ch, fg: readable(fg, bg).join(';'), bg: bg.join(';'), s: `${l.bold ? '1;' : ''}${l.italic ? '3;' : ''}${l.line ? '4;' : ''}` };
    cells.push(cell);
    if (w === 2) cells.push({ ...cell, ch: '' });
  }
  while (cells.length < cols) cells.push(blank);
  return { cells, hits: [] };
}

/** A rule, with or without a name in it. @param {string} s */
const ruled = (s) => (s.match(/[─━═╌┄▔▁]/g) || []).length > s.length * 0.6;
/** A picture made of dots, as Codex has its sign on an empty page: folded or cut it is only noise. @param {string} s */
const dotted = (s) => { const n = (s.match(/[\u2801-\u28ff]/g) || []).length; return n > 3 && n > s.replace(/[\s\u2800]/g, '').length * 0.6; };
/** What the rest of a folded row goes under: the text after a bullet, a number, or a prompt. */
const LEAD = /^\s*(?:(?:[●•·○◦⎿❯›>✻✳✽*-]|\d{1,2}[.)])\s+)*/;

/** The agent's rows, folded to the phone's. @param {string} text @param {number} cols @param {import('./look').Look} look @returns {import('./look').Row[]} */
function screenRows(text, cols, look) {
  /** @type {import('./look').Row[]} */ const out = [];
  let style = PLAIN;
  const lines = text.replace(/\n$/, '').split('\n').map((line) => { const m = marksOf(line, style); style = m.style; return m.marks; });
  while (lines.length > 1 && !lines[lines.length - 1].length) lines.pop();   // what is empty at the end is not worth the room
  // a picture wider than the phone is left out whole
  for (let from = 0; from < lines.length; from++) {
    let to = from;
    while (to < lines.length && dotted(lines[to].map((c) => c.ch).join(''))) to++;
    if (to > from && lines.slice(from, to).some((l) => l.length > cols)) lines.splice(from, to - from);
    else from = Math.max(from, to - 1);
  }
  for (let marks of lines) {
    const s = marks.map((c) => c.ch).join('');
    if (marks.length > cols && /^\s*[│┃].*[│┃]$/.test(s)) marks = marksOf('', PLAIN).marks.concat(marks.slice(0, -1));   // the right side of a box
    while (marks.length && marks[marks.length - 1].ch === ' ' && !marks[marks.length - 1].style.bg) marks = marks.slice(0, -1);
    if (ruled(s) && s.length > cols) { out.push(rowOf(marks, cols, 0, look)); continue; }
    const lead = Math.min(8, /** @type {any} */ (LEAD.exec(s))[0].length);
    const [, ...more] = wrap(marks.map((c) => c.ch), cols);
    const second = more.length ? more[0].start : marks.length;
    out.push(rowOf(marks.slice(0, second), cols, 0, look));
    if (!more.length) continue;
    const rest = marks.slice(second);
    const parts = wrap(rest.map((c) => c.ch), cols - lead);
    parts.forEach((p, i) => out.push(rowOf(rest.slice(p.start, parts[i + 1] ? parts[i + 1].start : rest.length), cols, lead, look)));
  }
  return out;
}

module.exports = { screenRows, marksOf, contrast };
