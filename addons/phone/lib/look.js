'use strict';
// @ts-check
/**
 * How the phone's pages look: colours for the terminal's own background, dark or light, signs, and shapes. Cells are what is
 * drawn on, so that a page can be dimmed under a sheet and a button lit. Corners are round because they are lines or a Nerd
 * Font's half circles; what is filled ends half a cell in, where the lines are, so that both line up.
 */
const { charWidth, width, wrap } = require('../../../src/addon/sdk.js').ui;

/** @typedef {{ch: string, fg: string, bg: string, s: string}} Cell  `s`: the SGR for bold and the like, with a ; after each */
/** @typedef {{from: number, to: number, act: string}} Hit  columns from 0, both of them in it */
/** @typedef {{cells: Cell[], hits: Hit[]}} Row */
/** @typedef {[number, number, number]} Rgb */

/** @type {Record<string, string>} */
const DARK = { page: '#101217', card: '#1a1d24', up: '#262b36', line: '#343a47', white: '#f4f6f9', text: '#cfd5df', soft: '#98a2b3', dim: '#76819a',
  teal: '#2dd4bf', me: '#12403d', meText: '#e6fffb', sky: '#7dd3fc', indigo: '#a5b4fc', violet: '#c4b5fd', rose: '#fda4af', amber: '#fcd34d',
  green: '#86efac', ink: '#0b1220', plus: '#12301f', minus: '#3a1720' };
/** @type {Record<string, string>} */
const LIGHT = { page: '#ffffff', card: '#f3f5f8', up: '#e6eaf0', line: '#d3d9e2', white: '#0f172a', text: '#334155', soft: '#5b677a', dim: '#768296',
  teal: '#0d9488', me: '#d5f5f0', meText: '#0f3b37', sky: '#0369a1', indigo: '#4f46e5', violet: '#7c3aed', rose: '#be123c', amber: '#a16207',
  green: '#15803d', ink: '#ffffff', plus: '#dcfce7', minus: '#ffe4e6' };

const rgb = (/** @type {string} */ hex) => /** @type {Rgb} */ ([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
const sgr = (/** @type {number[]} */ c) => c.map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(';');

/** How light a colour looks, 0 to 1. @param {number[]} c */
const light = (c) => {
  const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * The colours for a terminal, whose page is its own background, so that no edge shows around ccs's; what stands out from the
 * page does so by as much as it does in the design.
 * @param {Rgb|null} [bg] @returns {Record<string, string>} each as `r;g;b`
 */
function coloursFor(bg = null) {
  const base = bg && light(bg) > 0.4 ? LIGHT : DARK;
  /** @type {Record<string, string>} */ const out = {};
  for (const [name, hex] of Object.entries(base)) out[name] = sgr(rgb(hex));
  if (!bg) return out;
  const page = rgb(base.page);
  out.page = sgr(bg);
  for (const name of ['card', 'up', 'line']) out[name] = sgr(rgb(base[name]).map((v, i) => bg[i] + v - page[i]));
  return out;
}

/** Signs a Nerd Font has, and what stands for them in any other. @type {Record<string, [string, string]>} */
const SIGNS = {
  search: ['\uf002', '⌕'], plus: ['\uf067', '+'], send: ['\uf062', '↑'], stop: ['\uf04d', '■'], term: ['\uf120', '>'], back: ['\uf053', '‹'], more: ['\uf142', '⋮'],
  check: ['\uf00c', '✓'], x: ['\uf00d', '×'], folder: ['\uf07b', '▸'], spin: ['●', '●'], chev: ['\uf054', '›'], down: ['\uf078', '⌄'], up: ['\uf077', '⌃'],
  lang: ['\u{f05ca}', '⇄'], copy: ['\uf0c5', '⧉'], bolt: ['\uf0e7', '~'], shield: ['\uf132', '!'], ask: ['\uf059', '?'], edit: ['\uf044', '✎'], play: ['\uf04b', '→'],
  power: ['\uf011', '×'], redo: ['\uf01e', '↻'], eye: ['\uf06e', '◉'], desk: ['\uf108', '▭'], reply: ['\uf112', '↩'], bell: ['\uf0a2', '!'], doc: ['\uf0f6', '≡'],
  code: ['\uf121', '#'], diff: ['\uf440', '±'], table: ['\uf0ce', '⊞'], chip: ['\uf2db', '◆'], zip: ['\uf0c4', '↓'], chat: ['\uf075', '❝'],
};

/** What the pages are drawn with: colours and signs. @typedef {{c: Record<string, string>, i: Record<string, string>, round: [string, string]}} Look */
/** @param {Rgb|null} bg @param {boolean} nerd @returns {Look} */
const lookFor = (bg, nerd) => ({ c: coloursFor(bg), round: nerd ? ['\ue0b6', '\ue0b4'] : ['▐', '▌'],
  i: Object.fromEntries(Object.entries(SIGNS).map(([k, [icon, plain]]) => [k, nerd ? icon : plain])) });

/** @param {string} s @param {number} cols @returns {string} s, with … at its end when it is cut to fit */
function cut(s, cols) {
  if (width(s) <= cols) return s;
  let out = '';
  let used = 0;
  for (const ch of s) {
    const w = charWidth(ch);
    if (used + w > cols - 1) break;
    out += ch;
    used += w;
  }
  return cols > 0 ? `${out}…` : '';
}

/** A path cut at its start, whose end says more. @param {string} s @param {number} cols */
function cutPath(s, cols) {
  if (width(s) <= cols) return s;
  let out = '';
  for (const ch of [...s].reverse()) { if (width(out) + charWidth(ch) > cols - 1) break; out = ch + out; }
  const at = out.indexOf('/');
  return `…${at > 0 && at < out.length - 1 ? out.slice(at) : out}`;
}

/** Text in rows of at most `cols` cells. @param {string} text @param {number} cols @returns {string[]} */
const fold = (text, cols) => text.split('\n').flatMap((l) => wrap([...l.replace(/\t/g, '  ')], Math.max(1, cols)).map((r) => r.text.trimEnd()));

class Canvas {
  /** @param {number} w @param {number} h @param {Look} look @param {string} [bg] */
  constructor(w, h, look, bg = 'page') {
    this.w = w;
    this.look = look;
    /** @type {Row[]} */ this.rows = [];
    this.bg = bg;
    this.grow(h);
  }

  get h() { return this.rows.length; }

  /** At least `h` rows. @param {number} h */
  grow(h) {
    const { c } = this.look;
    while (this.rows.length < h) this.rows.push({ cells: Array.from({ length: this.w }, () => ({ ch: ' ', fg: c.text, bg: c[this.bg], s: '' })), hits: [] });
  }

  /**
   * Text on what is there, and the column after it. @param {number} x @param {number} y @param {string} text @param {string} [fg]
   * @param {{bg?: string, b?: boolean, i?: boolean, u?: boolean, act?: string|null, to?: number}} [o] `to`: the column it ends before
   */
  put(x, y, text, fg = 'text', { bg, b = false, i = false, u = false, act = null, to = this.w } = {}) {
    if (y < 0) return x;
    this.grow(y + 1);
    const { c } = this.look;
    const s = `${b ? '1;' : ''}${i ? '3;' : ''}${u ? '4;' : ''}`;
    const from = x;
    for (const ch of text) {
      const n = charWidth(ch);
      if (!n) continue;
      if (x + n > Math.min(to, this.w)) break;
      if (x < 0) { x += n; continue; }
      const at = this.rows[y].cells;
      at[x] = { ch, fg: c[fg], bg: bg ? c[bg] : at[x].bg, s };
      if (n === 2) at[x + 1] = { ...at[x], ch: '' };
      x += n;
    }
    if (act && x > from) this.hit(from, y, x - from, 1, act);
    return x;
  }

  /** Text that ends at a column. @param {number} last @param {number} y @param {string} text @param {string} [fg] @param {object} [o] */
  right(last, y, text, fg, o) { return this.put(last - width(text) + 1, y, text, fg, o); }

  /** @param {number} x @param {number} w @param {number} y @param {string} text @param {string} [fg] @param {object} [o] */
  mid(x, w, y, text, fg, o) { return this.put(x + Math.max(0, Math.floor((w - width(text)) / 2)), y, text, fg, o); }

  /** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} bg */
  rect(x, y, w, h, bg) {
    this.grow(y + h);
    const { c } = this.look;
    for (let j = Math.max(0, y); j < y + h; j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) this.rows[j].cells[i] = { ch: ' ', fg: c.text, bg: c[bg], s: '' };
  }

  /** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} fg */
  box(x, y, w, h, fg) {
    if (w < 2) return;
    this.put(x, y, `╭${'─'.repeat(w - 2)}╮`, fg);
    for (let j = y + 1; j < y + h - 1; j++) { this.put(x, j, '│', fg); this.put(x + w - 1, j, '│', fg); }
    this.put(x, y + h - 1, `╰${'─'.repeat(w - 2)}╯`, fg);
  }

  /** @param {number} x @param {number} y @param {string} text @param {string} fg @param {string} bg @param {{b?: boolean, act?: string|null}} [o] */
  pill(x, y, text, fg, bg, { b = false, act = null } = {}) {
    const [l, r] = this.look.round;
    let e = this.put(x, y, l, bg);
    e = this.put(e, y, text, fg, { bg, b });
    e = this.put(e, y, r, bg);
    if (act) this.hit(x, y, e - x, 1, act);
    return e;
  }

  /** A tap there does `act`: the last one given for a cell counts. @param {number} x @param {number} y @param {number} w @param {number} h @param {string} act */
  hit(x, y, w, h, act) {
    this.grow(y + h);
    const [from, to] = [Math.max(0, x), Math.min(this.w, x + w) - 1];
    if (from <= to) for (let j = Math.max(0, y); j < y + h; j++) this.rows[j].hits.push({ from, to, act });
  }
}

/**
 * Pills in a row; the rows above and below count as theirs. Where there is no room for all of their words the last of them has only its
 * sign, then the one before it, and only when that is not enough does a last one go on to the rest.
 * @param {Canvas} c @param {number} y @param {[string, string, string, string][]} list sign, words, colour, act
 * @param {{above?: number, below?: number, x?: number, to?: number, from?: number}} [o] `from`: the first shown @returns {number} the first that is not
 */
function pills(c, y, list, { above = 0, below = 0, x = 2, to = c.w - 1, from = 0 } = {}) {
  let shown = list.slice(from);
  let signs = 0;
  const says = (/** @type {number} */ k) => { const [sign, words] = shown[k]; return sign && (!words || k >= shown.length - signs) ? ` ${sign} ` : ` ${sign ? `${sign}  ` : ''}${words} `; };
  const wide = () => shown.reduce((n, _, k) => n + width(says(k)) + 3, 0);
  while (x + wide() - 1 > to && signs < shown.length) signs++;
  const more = from > 0 || x + wide() - 1 > to;
  while (more && shown.length > 1 && x + wide() + 5 > to) shown = shown.slice(0, -1);
  const drawn = shown.map((p, k) => /** @type {[string, string, string]} */ ([says(k), p[2], p[3]]));
  if (more) drawn.push([` ${c.look.i.chev} `, 'soft', 'more']);
  for (const [t, fg, act] of drawn) {
    const e = c.pill(x, y, t, fg, 'up');
    c.hit(x, y - above, e - x, 1 + above + below, act);
    x = e + 1;
  }
  return from + shown.length;
}

/** @param {string} a @param {string} b @param {number} part of a @returns {string} */
const mix = (a, b, part) => { const y = b.split(';').map(Number); return sgr(a.split(';').map((v, i) => Number(v) * part + y[i] * (1 - part))); };

/** The row as it is under a sheet: faint, and nothing to tap. @param {Row} row @param {Look} look @returns {Row} */
const faded = (row, look) => ({ cells: row.cells.map((k) => ({ ...k, fg: mix(k.fg, look.c.page, 0.3), bg: mix(k.bg, look.c.page, 0.3) })), hits: [] });

/** The row with what does `act` lit, for a finger that has no taps. @param {Row} row @param {string} act @param {Look} look @returns {Row} */
function lit(row, act, look) {
  const on = row.hits.filter((h) => h.act === act);
  if (!on.length) return row;
  return { hits: row.hits, cells: row.cells.map((k, x) => (on.some((h) => x >= h.from && x <= h.to) ? { ...k, bg: look.c.teal, fg: look.c.ink } : k)) };
}

/** The row while what does `act` is held: the button brighter, in its own shape, and not all that counts as it for a finger. @param {Row} row @param {string} act @param {Look} look @returns {Row} */
function held(row, act, look) {
  const on = row.hits.filter((h) => h.act === act);
  const plain = [look.c.page, look.c.card, look.c.up];
  const ends = look.round;
  if (!on.length) return row;
  const up = (/** @type {string} */ c) => mix(look.c.white, c, 0.3);
  return { hits: row.hits, cells: row.cells.map((k, x) => {
    if (!on.some((h) => x >= h.from && x <= h.to)) return k;
    if (ends.includes(k.ch)) return plain.includes(k.fg) ? k : { ...k, fg: up(k.fg) };
    return plain.includes(k.bg) ? (k.ch === ' ' ? k : { ...k, fg: up(k.fg) }) : { ...k, bg: up(k.bg) };
  }) };
}

/** @param {Cell[]} cells */
function sent(cells) {
  let out = '';
  let last = '';
  for (const k of cells) {
    if (!k.ch) continue;
    const s = `\x1b[0;${k.s}38;2;${k.fg};48;2;${k.bg}m`;
    if (s !== last) { out += s; last = s; }
    out += k.ch;
  }
  return `${out}\x1b[0m`;
}

/** @type {WeakMap<Row, string>} */
const texts = new WeakMap();
/** What the terminal is sent for a row. @param {Row} row */
function textOf(row) {
  let out = texts.get(row);
  if (out === undefined) { out = sent(row.cells); texts.set(row, out); }
  return out;
}

/** What makes one row of another: only the cells that are not the same, a wide character never in half. @param {Row} was @param {Row} row @param {number} y from 0 @returns {string} */
function changeOf(was, row, y) {
  const same = (/** @type {number} */ x) => { const [a, b] = [was.cells[x], row.cells[x]]; return !!a && a.ch === b.ch && a.fg === b.fg && a.bg === b.bg && a.s === b.s; };
  let from = 0;
  let to = row.cells.length - 1;
  while (from <= to && same(from)) from++;
  while (to > from && same(to)) to--;
  if (from > to) return '';
  // both halves of what is there and of what was
  while (from > 0 && (!row.cells[from].ch || !was.cells[from].ch)) from--;
  while (to < row.cells.length - 1 && (!row.cells[to + 1].ch || !was.cells[to + 1].ch)) to++;
  return `\x1b[${y + 1};${from + 1}H${sent(row.cells.slice(from, to + 1))}`;
}

/** What a tap there does. @param {Row|undefined} row @param {number} x from 0 */
const actAt = (row, x) => { const h = row && row.hits.filter((k) => x >= k.from && x <= k.to).pop(); return h ? h.act : null; };

/** Small things, which a finger may miss by a little; not what fills a page, whose neighbour is another of its kind. */
const SMALL = /^(?!piece|open|quick|file:|dir|steps|whole|mine|shut|goto|answer|tile|folder)/;

/** What a finger that comes down there means: what is there, or something small right beside it when that is nothing, or only text. @param {Row[]} rows @param {number} x @param {number} y */
function touched(rows, x, y) {
  const act = actAt(rows[y], x);
  if (act && !act.startsWith('piece:')) return act;
  for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 2], [0, -2], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const near = actAt(rows[y + dy], x + dx);
    if (near && SMALL.test(near)) return near;
  }
  return act;
}

module.exports = { held, pills, touched, Canvas, lookFor, light, cut, cutPath, fold, faded, lit, textOf, changeOf, actAt, width };
