'use strict';
// @ts-check
/**
 * The phone's pages, as rows and what a tap on each does. They are made for a phone with its keyboard up, which Termius raises at
 * every tap: some 59 columns and 30 rows. A page is a bar, what there is to read, and a panel at the foot; with the keyboard down it is
 * the same page with more to read, so that nothing moves when it comes. The bar and the panel are a shade of their own, with an
 * edge half a row high. A finger needs about three rows: a button is as high, or the rows beside it count as it.
 * Nothing here reads or changes anything.
 */
const { wrap } = require('../../../src/addon/sdk.js').ui;
const { Canvas, cut, cutPath, fold, faded, pills, width } = require('./look.js');
const { short, signOf, size } = require('./files.js');

/** @typedef {import('./look').Row} Row */
/** @typedef {import('./look').Look} Look */
/** @typedef {import('../../../src/addon/sdk').Session} Session */
/** @typedef {import('../../../src/addon/sdk').Question} Question */
/** @typedef {{rows: Row[], cursor: {x: number, y: number}|null, maxScroll: number, places?: Map<string, [number, number]>, room?: number, last?: number}} Page
 *           the cursor from 0; `places`: where each of a list is in it; `room`: the rows there are to read in, and `last` the last of them */
/** @typedef {{s: Session, line: string, kind: string, at: number, fresh: boolean, asks?: Question|null}} Item  a session with the last thing said in it */
/** @typedef {{lines: string[][], row: number, col: number}} Text  a draft */
/** @typedef {[string, string, string, string]} Pill  sign, words, colour, act */
/** @typedef {[string, string, string, string, string]} Tile  sign, words, what beside them, colour, act */
/** @typedef {{words: string, part: number}} Pull  what goes on pulling does, and how much of the way it is */

/** How each state looks: a sign, its colour, and its words. @type {Record<string, [string, string, string]>} */
const STATES = {
  needs: ['bell', 'amber', 'needs you'], working: ['spin', 'sky', 'working'], idle: ['', 'soft', 'idle'], running: ['', 'soft', 'running'],
  starting: ['spin', 'sky', 'starting'], trouble: ['x', 'rose', 'needs a look'], stopped: ['', 'dim', 'stopped'],
};

/** So much of a session's name is seen before the words beside it give way to signs. */
const NAME = 14;

/** What a session does, in words, for where there is room. @param {Session} s @param {string} since */
const doing = (s, since) => `${s.state === 'needs' && s.question ? 'has a question' : STATES[s.state][2]}${since ? ` ${since}` : ''}`;

/** @param {number} ms */
function age(ms) {
  const m = Math.floor(ms / 60000);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

const letters = (/** @type {string} */ name) => (name.toLowerCase().replace(/[^a-z0-9]/g, '') || '··').slice(0, 2).padEnd(2);
const HUES = ['teal', 'sky', 'indigo', 'violet', 'rose', 'green'];
const hue = (/** @type {string} */ name) => HUES[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % HUES.length];
const isNo = (/** @type {{label: string}} */ o) => /^no\b/i.test(o.label);

/** What is looked for stands out where it was found. @param {Canvas} c @param {number} y @param {number} rows @param {string} what */
function marked(c, y, rows, what) {
  const low = what.trim().toLowerCase();
  if (!low) return;
  for (const r of c.rows.slice(y, y + rows)) {
    const text = r.cells.map((k) => k.ch || '\u0000').join('').toLowerCase();
    const wide = [...low].flatMap((ch) => (width(ch) === 2 ? [ch, '\u0000'] : [ch])).join('');
    const at = text.indexOf(wide, 7);
    for (let k = at; at >= 0 && k < at + wide.length; k++) r.cells[k] = { ...r.cells[k], fg: c.look.c.teal, s: '1;' };
  }
}

/** Where a session is in the list. @param {{s: Session}} it */
function groupOf({ s }) {
  if (s.state === 'needs' || (s.state === 'trouble' && s.live && !s.ended)) return 'needs';
  if (s.state === 'working' || s.state === 'starting' || (s.state === 'running' && /^active now/.test(s.text))) return 'working';
  return s.ended ? 'stopped' : 'recent';
}

// ---- what pages are made of

/** The bar at the top, on the page itself, and a hairline under it. No part of a page is half a row high: a terminal may leave a line where such a character meets the next row.
 *  @param {number} cols @param {Look} look */
function bar(cols, look) {
  const c = new Canvas(cols, 2, look);
  c.put(0, 1, '─'.repeat(cols), 'up');
  return c;
}

/** The panel at the foot. @param {number} cols @param {Look} look */
const panel = (cols, look) => new Canvas(cols, 1, look, 'card');

/** @param {number} cols @param {Look} look */
const blankOf = (cols, look) => new Canvas(cols, 1, look).rows[0];

/**
 * Bar, body and panel as a page, the body scrolled: from its start, or from its end with `last`, where what is short stands on
 * the panel. @param {number} rows @param {Row[]} head @param {{length: number, row: (i: number) => Row}|Row[]} body @param {Row[]} foot
 * @param {{scroll: number, last?: boolean, blank: Row, cursor?: {x: number, y: number}|null}} o the cursor in the foot @returns {Page}
 */
function compose(rows, head, body, foot, { scroll, last = false, blank, cursor = null }) {
  const h = head.slice(0, Math.max(0, rows - 2));
  const f = foot.slice(Math.max(0, foot.length - Math.max(1, rows - h.length)));
  const room = Math.max(0, rows - h.length - f.length);
  const maxScroll = Math.max(0, body.length - room);
  const at = Math.min(maxScroll, Math.max(0, scroll));
  const from = last ? body.length - room - at : at;
  const row = (/** @type {number} */ i) => (Array.isArray(body) ? body[i] : body.row(i));
  /** @type {Row[]} */ const mid = [];
  for (let k = 0; k < room; k++) { const i = from + k; mid.push(i >= 0 && i < body.length ? row(i) : blank); }
  const y = cursor ? cursor.y - (foot.length - f.length) : -1;
  return { rows: [...h, ...mid, ...f], cursor: cursor && y >= 0 ? { x: cursor.x, y: h.length + room + y } : null, maxScroll, room, last: h.length + room - 1 };
}

/** A button of its own width, three rows high or as many as its words need, every one of them shown.
 *  @param {Canvas} c @param {number} x @param {number} y @param {number} w @param {string} words @param {string} act @param {'main'|'line'|'no'} [kind] @returns {number} the row below */
function button(c, x, y, w, words, act, kind = 'line') {
  const lines = fold(words, w - 6);
  const h = lines.length + 2;
  if (kind === 'main') c.rect(x, y, w, h, 'teal'); else c.box(x, y, w, h, kind === 'no' ? 'rose' : 'line');
  lines.forEach((l, i) => c.mid(x, w, y + 1 + i, l, kind === 'main' ? 'ink' : kind === 'no' ? 'rose' : 'white', { b: true }));
  c.hit(x, y, w, h, act);
  return y + h;
}

/**
 * A field to write in, and where the cursor is in it. The button at its end is always the same one. @param {Canvas} c @param {number} y @param {Text} text
 * @param {{hint: string, most: number, sign?: string, send?: string, ready?: boolean, x?: number, ground?: string}} o `send`: what that button does; `ground`: its colour
 * @returns {{y: number, cursor: {x: number, y: number}}} the row below it
 */
function field(c, y, text, { hint, most, sign = '', send = '', ready = true, x = 1, ground = 'page' }) {
  const w = c.w - 2 * x;
  const from0 = x + 2 + (sign ? 3 : 0);
  const room = x + w - from0 - 2 - (send ? 7 : 0);
  /** @type {string[]} */ const drawn = [];
  let at = { row: 0, col: 0 };
  text.lines.forEach((line, i) => wrap(line, room).forEach((p, j, parts) => {
    const next = parts[j + 1];
    if (text.row === i && text.col >= p.start && (!next || text.col < next.start)) at = { row: drawn.length, col: width(line.slice(p.start, text.col).join('')) };
    drawn.push(p.text);
  }));
  const empty = drawn.length === 1 && !drawn[0];
  const high = Math.min(drawn.length, most);
  const from = Math.max(0, Math.min(at.row - high + 1, drawn.length - high));
  if (high === 1) { c.put(x, y, c.look.round[0], ground); c.rect(x + 1, y, w - 2, 1, ground); c.put(x + w - 1, y, c.look.round[1], ground); } else c.rect(x, y, w, high, ground);
  if (sign) c.put(x + 2, y, sign, 'teal');
  for (let k = 0; k < high; k++) c.put(from0, y + k, empty ? cut(hint, room) : drawn[from + k], empty ? 'dim' : 'white', { to: from0 + room + 1 });
  if (send) {
    const go = ready && !empty;
    if (go) c.pill(x + w - 6, y + high - 1, ` ${c.look.i.send} `, 'ink', 'teal', { b: true }); else c.put(x + w - 4, y, c.look.i.send, 'dim', { b: true });
    if (go) c.hit(x + w - 10, y - 1, 10 + x, high + 1, send);
  }
  return { y: y + high, cursor: { x: from0 + (empty ? 0 : at.col), y: y + at.row - from } };
}

/**
 * What is said above the box, on the page: a key or a language, which is what a tap on it changes, and words that go with it.
 * @typedef {{key: string, on: boolean, words: string, act: string, keyAct?: string, quiet?: boolean}} Above  `on`: the key has its colour; `keyAct`: what the key does, where that is another thing
 * @param {Canvas} c @param {number} y @param {Above} above @param {number} most @returns {number} the row below it
 */
function aboveBox(c, y, { key, on, words, act, keyAct = act, quiet = false }, most) {
  const e = c.pill(1, y, ` ${key} `, on ? 'teal' : 'soft', 'card', { b: true });
  const lines = fold(words, c.w - e - 3);
  const shown = lines.length > most ? [...lines.slice(0, most - 1), cut(`${lines[most - 1]}…`, c.w - e - 3)] : lines;
  shown.forEach((l, k) => c.put(e + 1, y + k, l, quiet ? 'dim' : 'text'));
  c.hit(0, y, c.w, shown.length, act);
  c.hit(0, y - (y > 0 ? 1 : 0), e + 1, shown.length + 1, keyAct);
  return y + shown.length;
}

/** What goes on pulling does, once it has gone far enough. @param {number} cols @param {Look} look @param {Pull} pull @param {'up'|'down'} way @returns {Row} */
function pullRow(cols, look, { words, part }, way) {
  const c = new Canvas(cols, 1, look);
  const n = Math.round(Math.min(1, part) * 8);
  const t = part >= 1 ? `${words}` : `${words}  ${'●'.repeat(n)}${'·'.repeat(8 - n)}`;
  c.mid(0, cols, 0, `${way === 'up' ? look.i.up : look.i.down}  ${t}`, part >= 1 ? 'teal' : 'soft', { b: part >= 1 });
  return c.rows[0];
}

/** A page with a row put over one of its. @param {Page} page @param {number} y @param {Row|null} row @returns {Page} */
const over = (page, y, row) => (row && y >= 0 && y < page.rows.length ? { ...page, rows: page.rows.map((r, i) => (i === y ? row : r)) } : page);

/** A few words that go away by themselves, over the last row there is to read, so that nothing moves for them. @param {Page} page @param {string} words @param {Look} look @returns {Page} */
function toastOn(page, words, look) {
  const cols = page.rows[0].cells.length;
  const c = new Canvas(cols, 1, look);
  const t = ` ${cut(words, cols - 8)} `;
  c.pill(Math.floor((cols - width(t) - 2) / 2), 0, t, 'white', 'line');
  return over(page, page.last === undefined ? page.rows.length - 1 : page.last, c.rows[0]);
}

// ---- your sessions

/** Whether a question can be answered where it is listed: a yes or no, all of which is seen there. @param {Question|null|undefined} q @param {number} cols */
function brief(q, cols) {
  if (!q || q.terminal || !q.options.length || !/^yes(?:, just this once|, proceed)?$/i.test(q.options[0].label) || !q.options.some(isNo)) return null;
  const lines = (q.detail.length > 1 ? q.detail.slice(1) : [...q.detail, q.question]).flatMap((l) => fold(l, cols - 10));
  return lines.length <= 4 ? lines : null;
}

/** @param {Canvas} c @param {number} y @param {Item} it @param {{now: number, sel: boolean, quick: boolean}} o @returns {number} */
function sessionRow(c, y, it, { now, sel, quick }) {
  const { s, line, kind, at, fresh } = it;
  const { i } = c.look;
  const w = c.w;
  const when = at ? age(now - at) : '';
  const mark = (/** @type {number} */ n) => { if (sel) for (let k = 0; k < n; k++) c.put(0, y + k, '▌', 'teal'); };
  if (kind === 'needs') {
    const asked = brief(it.asks, w);
    const lines = asked || fold(line, w - 10).slice(0, 2);
    const h = lines.length + 5;
    c.box(1, y, w - 2, h, 'amber');
    c.hit(0, y, w, h, `open:${s.id}`);
    c.pill(3, y + 1, letters(s.name), 'ink', 'amber', { b: true });
    c.put(9, y + 1, cut(s.name, w - 16 - when.length), 'white', { b: true });
    c.right(w - 4, y + 1, when, 'dim');
    lines.forEach((l, k) => c.put(5, y + 2 + k, l, 'text'));
    const q = it.asks;
    const no = q && q.options.find(isNo);
    /** @type {Pill[]} */
    const list = asked && q && no ? [[i.check, 'Yes', 'green', `reply:${s.id}:${q.options[0].key}`], [i.x, 'No', 'rose', `reply:${s.id}:${no.key}`], ['', 'Look', 'soft', `open:${s.id}`]]
      : [['', 'Answer', 'amber', `open:${s.id}`]];
    // a row above them and the edge below count as theirs: an answer is not to be missed, nor hit by a slip
    pills(c, y + 3 + lines.length, list, { x: 4, to: w - 3, above: 1, below: 1 });
    mark(h);
    return y + h;
  }
  const quiet = kind !== 'working' && !fresh;
  c.pill(2, y, letters(s.name), quiet ? 'soft' : 'ink', quiet ? 'up' : hue(s.name), { b: true });
  const x = c.put(8, y, cut(s.name, w - 16 - when.length), 'white', { b: true });
  if (fresh) c.put(x + 1, y, '●', 'teal');
  c.right(w - 3, y, when, 'dim');
  const e = kind === 'working' ? c.put(8, y + 1, `${i.spin}  `, 'sky') : s.agent === 'claude' ? 8 : c.put(8, y + 1, `${s.agent} · `, 'dim');
  c.put(e, y + 1, cut(line, w - 3 - e), fresh ? 'text' : 'soft');
  mark(2);
  c.hit(0, y, w, 3, `open:${s.id}`);
  c.hit(0, y, 8, 3, `quick:${s.id}`);
  if (!quick) return y + 3;
  c.grow(y + 5);
  /** @type {Pill[]} */
  const list = s.ended ? [[i.play, 'Start', 'teal', `start:${s.id}`]] : [kind === 'working' ? [i.stop, 'Stop', 'rose', `halt:${s.id}`] : [i.play, 'Continue', 'teal', `nudge:${s.id}`], [i.reply, 'Write', 'sky', `open:${s.id}`]];
  pills(c, y + 3, [...list, [i.doc, 'Files', 'soft', `files:${s.id}`]], { x: 7, above: 1, below: 1 });
  return y + 5;
}

/**
 * @param {{cols: number, rows: number, look: Look, items: Item[], host: string, only: string, stopped: boolean, sel: string|null, quick: string|null,
 *          scroll: number, note: string, pending: {words: string, left: number}|null, pull: Pull|null, tip?: string, reading?: boolean, now: number}} v `only`: which of them; `stopped`: those are shown too;
 *          `quick`: the one whose buttons are out @returns {Page}
 */
function sessionsPage(v) {
  const { cols, look } = v;
  /** @type {Record<string, Item[]>} */ const by = { needs: [], working: [], recent: [], stopped: [] };
  for (const it of v.items) by[it.kind === 'needs' || it.kind === 'working' || it.kind === 'stopped' ? it.kind : 'recent'].push(it);
  const news = v.items.filter((it) => it.fresh);
  const head = bar(cols, look);
  const x = head.put(2, 0, 'Sessions', 'white', { b: true });
  head.put(x + 2, 0, cut(v.host, cols - x - 18), 'dim');
  head.put(cols - 11, 0, look.i.search, 'teal', { b: true });
  head.put(cols - 4, 0, look.i.plus, 'teal', { b: true });
  head.hit(cols - 14, 0, 7, 2, 'search');
  head.hit(cols - 7, 0, 7, 2, 'new');
  head.grow(4);
  // which of them, as tabs: a tap in place of scrolling past the others
  let at = 2;
  const tabs = /** @type {[string, string, string, number, string][]} */ ([['all', 'All', 'All', v.items.length - by.stopped.length, 'white'], ['needs', 'Needs you', look.i.bell, by.needs.length, 'amber'],
    ['working', 'Working', look.i.spin, by.working.length, 'sky'], ['new', 'New', '●', news.length, 'teal']]);
  const said = (/** @type {boolean} */ whole) => tabs.map(([id, words, sign, n]) => ` ${whole || v.only === id ? words : sign}${n ? ` ${n}` : ''} `);
  const whole = 2 + said(true).reduce((w, t) => w + width(t) + 2, 0) <= cols;
  for (const [k, [id, , , n, fg]] of tabs.entries()) {
    const on = v.only === id;
    if (!whole && !n && !on && id !== 'all') continue;     // a sign with nothing behind it says nothing
    const t = said(whole)[k];
    const from = at;
    if (on) at = head.pill(at, 2, t, n ? fg : 'soft', 'up', { b: true }); else { head.put(at + 1, 2, t, n && id !== 'all' ? fg : 'dim'); at += width(t) + 2; }
    head.hit(from, 1, at - from, 3, `only:${id}`);
  }
  const c = new Canvas(cols, 0, look);
  /** @type {Map<string, [number, number]>} */ const places = new Map();
  let y = 0;
  const list = (/** @type {Item[]} */ items) => {
    for (const it of items) { const from = y; y = sessionRow(c, y, it, { now: v.now, sel: v.sel === it.s.id, quick: v.quick === it.s.id }); places.set(it.s.id, [from, y]); }
  };
  const section = (/** @type {string} */ words, /** @type {string} */ fg) => { c.put(2, y, words, fg, { b: true }); y += 1; };
  if (v.only !== 'all') {
    const some = v.only === 'new' ? news : by[v.only];
    list(some);
    if (!some.length) c.put(2, 0, { needs: 'Nothing needs you.', working: 'Nothing is at work.', new: 'Nothing new since you last looked.' }[v.only] || '', 'soft');
  } else {
    list(by.needs);
    if (by.needs.length) y += 1;
    if (by.working.length) { section('Working', 'sky'); list(by.working); }
    if (by.recent.length) { section('Recent', 'soft'); list(by.recent); }
    if (by.stopped.length) {
      c.put(c.put(2, y, 'Stopped', 'dim', { b: true }) + 1, y, String(by.stopped.length), 'dim');
      c.put(cols - 4, y, v.stopped ? look.i.up : look.i.down, 'dim');
      c.hit(0, Math.max(0, y - 1), cols, 3, 'stopped');
      y += 2;
      if (v.stopped) list(by.stopped);
    }
    if (!v.items.length) c.put(2, 0, v.reading ? 'Reading your sessions…' : 'No sessions yet. The + begins one.', 'soft');
  }
  /** @type {Row[]} */ let foot = v.note || v.pending ? notePanel(cols, look, v.note, v.pending) : [];
  if (!foot.length && v.tip) {
    const t = new Canvas(cols, 1, look);
    t.put(2, 0, look.i.ask, 'teal');
    t.put(5, 0, cut(v.tip, cols - 8), 'dim');
    t.hit(0, 0, cols, 1, 'help');
    foot = t.rows;
  }
  const page = { ...compose(v.rows, head.rows, c.rows, foot, { scroll: v.scroll, blank: blankOf(cols, look) }), places };
  return v.pull ? over(page, 3, pullRow(cols, look, v.pull, 'down')) : page;
}

/** What was done or is about to be, on a panel. @param {number} cols @param {Look} look @param {string} note @param {{words: string, left: number}|null} [pending] @returns {Row[]} */
function notePanel(cols, look, note, pending = null) {
  const c = panel(cols, look);
  notes(c, 1, note, pending);
  return c.rows;
}

/** @param {Canvas} c @param {number} y @param {string} note @param {{words: string, left: number}|null} pending @returns {number} */
function notes(c, y, note, pending) {
  if (pending) {
    c.put(2, y, `Sending “${cut(pending.words, c.w - 28)}” ${'●'.repeat(pending.left)}`, 'amber');
    c.pill(c.w - 10, y, ' Undo ', 'ink', 'amber', { b: true });
    c.hit(c.w - 20, y - 1, 20, 3, 'undo');
    y += 1;
  }
  if (note) for (const l of fold(note, c.w - 4).slice(0, 4)) c.put(2, y++, l, 'amber');
  return y;
}

/**
 * @param {{cols: number, rows: number, look: Look, find: Text, names: Item[], said: Item[], looking: boolean, sel: string|null, scroll: number,
 *          now: number}} v @returns {Page}
 */
function searchPage(v) {
  const { cols, look } = v;
  const head = bar(cols, look);
  head.put(2, 0, look.i.back, 'teal', { b: true });
  head.hit(0, 0, 5, 2, 'back');
  const c0 = new Canvas(cols, 1, look, 'card');
  const { cursor } = field(c0, 0, v.find, { hint: 'A name, or what was said', most: 1, sign: look.i.search, x: 4 });
  c0.rows[0].cells.slice(4, cols - 1).forEach((k, n) => { head.rows[0].cells[4 + n] = k; });
  head.grow(3);
  const c = new Canvas(cols, 0, look);
  /** @type {Map<string, [number, number]>} */ const places = new Map();
  let y = 0;
  const list = (/** @type {Item[]} */ items) => {
    for (const it of items) { const from = y; y = sessionRow(c, y, { ...it, kind: it.kind === 'needs' ? 'recent' : it.kind }, { now: v.now, sel: v.sel === it.s.id, quick: false }); marked(c, from, 2, v.find.lines[0].join('')); if (!places.has(it.s.id)) places.set(it.s.id, [from, y]); }
  };
  list(v.names);
  if (v.find.lines[0].join('').trim().length > 1) {
    c.put(2, y, v.said.length || v.looking ? 'Said in a conversation' : v.names.length ? '' : 'Nothing has that in it.', 'soft', { b: true });
    if (v.looking) c.put(cols - 4, y, look.i.spin, 'sky');
    y += 1;
    list(v.said);
  }
  return { ...compose(v.rows, head.rows, c.rows, [], { scroll: v.scroll, blank: blankOf(cols, look) }), cursor: { x: cursor.x, y: 0 }, places };
}

// ---- one session

/**
 * The way back, the session's name, which leads to others, what it does, and its two pages.
 * @param {{cols: number, look: Look, s: Session, tab: 'chat'|'files', files: number, zh: boolean|null}} v `zh`: whether it is read in Chinese,
 *   null with nothing that translates @returns {Row[]}
 */
function headRows({ cols, look, s, tab, files, zh }) {
  const { i, round } = look;
  const [sign, colour] = STATES[s.state];
  const c = bar(cols, look);
  c.put(2, 0, i.back, 'teal', { b: true });
  c.put(cols - 3, 0, i.more, 'soft', { b: true });
  const n = files ? ` ${files}` : '';
  /** @typedef {[string, 'chat'|'files']} Tab  words, and which page */
  const other = (/** @type {string} */ count) => /** @type {Tab} */ (tab === 'chat' ? [`${i.doc}${count}`, 'files'] : [i.chat, 'chat']);
  // every one of them is there with the largest letters too: their words become signs, then only the page you are not on has one, and then the name is cut
  const ways = /** @type {Tab[][]} */ ([[['Chat', 'chat'], [`Files${n}`, 'files']], [[i.chat, 'chat'], [`${i.doc}${n}`, 'files']], [other(n)], [other('')]]);
  const wide = (/** @type {Tab[]} */ tabs) => tabs.reduce((w, [words]) => w + width(words) + 4, 0);
  // two columns between any two of them, and at the edge
  const zhW = zh === null ? 0 : 4;
  const left = (/** @type {Tab[]} */ tabs) => cols - 5 - zhW - wide(tabs) - 7 - 3;
  const tabs = ways.find((t) => left(t) >= Math.min(NAME, width(s.name))) || ways[ways.length - 1];
  let right = cols - 5;
  if (zh !== null) { c.put(right - 2, 0, '中', zh ? 'teal' : 'dim', { b: true }); c.hit(right - 4, 0, 5, 2, 'chinese'); right -= zhW; }
  // the two pages are one control, as high as the row, and the one you are on is that end of it
  let x = right - wide(tabs);
  const start = x;
  tabs.forEach(([words, id], k) => {
    const on = tab === id;
    const from = x;
    const ground = on ? 'line' : 'card';
    x = k === 0 ? c.put(x, 0, round[0], ground) : c.put(x, 0, on ? round[0] : ' ', 'line', { bg: 'card' });
    x = c.put(x, 0, ` ${words} `, on ? 'white' : 'soft', { bg: ground, b: on });
    x = k === tabs.length - 1 ? c.put(x, 0, round[1], ground) : c.put(x, 0, on ? round[1] : ' ', 'line', { bg: 'card' });
    c.hit(from, 0, x - from, 2, `tab:${id}`);
  });
  // what it does is a dot before its name, as of someone who is there or not; how long already is in the menu
  const tight = left(tabs) < Math.min(8, width(s.name));
  c.put(5, 0, sign ? i[sign] : '●', sign ? colour : 'line');
  const name = c.put(7, 0, cut(s.name, Math.max(3, left(tabs) + (tight ? 2 : 0))), 'white', { b: true });
  if (!tight) c.put(name + 1, 0, i.down, 'dim');
  c.hit(4, 0, Math.max(name + 2, start) - 4, 2, 'switch');
  c.hit(0, 0, 4, 2, 'back');
  c.hit(cols - 5, 0, 5, 2, 'menu');
  return c.rows;
}

/**
 * What the agent asks, on a panel: what it is about in full or as much as fits, and a button for each answer, with all of its
 * words. A yes and a no are side by side, the yes at the right, under a right thumb.
 * @param {number} cols @param {number} rows the most it may have @param {Look} look @param {Question} q @returns {Row[]}
 */
function questionPanel(cols, rows, look, q) {
  const { i } = look;
  const choice = q.options.some((o) => o.about);
  const keyed = q.terminal ? [] : q.options.filter((o) => !o.typed);
  const no = keyed.find(isNo);
  const make = (/** @type {number} */ most, /** @type {boolean} */ air) => {
    const c = panel(cols, look);
    let y = 1;
    c.put(2, y, choice ? i.ask : i.shield, 'amber');
    const asked = fold(q.question || 'It waits for an answer.', cols - 8);
    asked.forEach((l, k) => c.put(5, y + k, l, 'white', { b: true }));
    y += asked.length;
    const detail = q.detail.flatMap((l, n) => fold(l, cols - 8).map((t) => ({ t, title: !n && q.detail.length > 1 })));
    if (detail.length && most > 0) {
      if (air) y += 1;
      const shown = detail.length > most ? detail.slice(0, most - 1) : detail;
      const n = shown.length + (shown.length < detail.length ? 1 : 0);
      c.rect(2, y, cols - 4, n, 'page');
      shown.forEach((l, k) => c.put(4, y + k, l.t, l.title ? 'soft' : 'white'));
      if (shown.length < detail.length) { c.put(4, y + n - 1, `… ${detail.length - shown.length} more on its screen  ${i.chev}`, 'sky'); c.hit(0, y, cols, n, 'screen'); }
      y += n;
    }
    if (air || choice) y += 1;
    if (choice) {
      for (const o of keyed) {
        const about = o.about ? fold(o.about, cols - 13) : [];
        const good = /\(recommended\)/i.test(o.label);
        c.box(2, y, cols - 4, about.length + 3, good ? 'teal' : 'line');
        c.put(5, y + 1, o.key, good ? 'teal' : 'dim', { b: true });
        c.put(8, y + 1, cut(o.label, cols - 13), 'white', { b: true });
        about.forEach((l, n) => c.put(8, y + 2 + n, l, 'soft'));
        c.hit(0, y, cols, about.length + 3, `answer:${o.key}`);
        y += about.length + 3;
      }
    } else {
      const [first, ...others] = keyed;
      const half = Math.floor((cols - 5) / 2);
      if (first && no && first !== no && width(first.label) <= half - 6 && width(no.label) <= half - 6) {
        button(c, 2, y, half, no.label, `answer:${no.key}`, 'no');
        y = button(c, 3 + half, y, cols - 5 - half, first.label, `answer:${first.key}`, 'main');
        for (const o of others) if (o !== no) y = button(c, 2, y, cols - 4, o.label, `answer:${o.key}`);
      } else keyed.forEach((o, k) => { y = button(c, 2, y, cols - 4, o.label, `answer:${o.key}`, !k ? 'main' : isNo(o) ? 'no' : 'line'); });
    }
    const wide = q.terminal || q.options.some((o) => o.typed);
    const last = c.h;
    /** @type {Pill[]} */
    const list = [...(wide ? [/** @type {Pill} */ ([i.term, q.terminal ? 'Answer on its screen' : 'My own answer', 'indigo', 'screen'])] : []),
      ...(no ? [/** @type {Pill} */ ([i.edit, 'No, and say why', 'soft', 'refuse'])] : []), ['', 'Later', 'dim', 'later']];
    if (air) y += 1;
    c.grow(Math.max(last, y + 1));
    pills(c, y, list, { above: air ? 1 : 0 });
    return c.rows;
  };
  // the answers come before what they are about, which its screen has
  for (const air of [true, false]) for (let most = 16; most > (air ? 5 : 0); most--) { const r = make(most, air); if (r.length <= rows) return r; }
  return make(0, false);
}

/**
 * @param {{cols: number, rows: number, look: Look, s: Session, files: number, zh: boolean|null, talk: Row[], up: number, news: number,
 *          draft: Text, hint: string, question: Question|null, note: string, busy: boolean, reading?: boolean, thinking?: boolean, above?: Above|null, pills: Pill[], from: number, waiting: string|null,
 *          pending: {words: string, left: number}|null, pull: Pull|null}} v `up`: rows scrolled up from the end; `news`: what has been said since; `from`: the first
 *          of the pills shown; `above`: what is said above the box; `waiting`: another session that needs you @returns {Page & {shown?: number}} `shown`: the pills before the next ones
 */
function talkPage(v) {
  const { cols, rows, look, s } = v;
  const { i } = look;
  const blank = blankOf(cols, look);
  const head = headRows({ ...v, tab: 'chat' });
  const talk = v.talk.length ? v.talk : (() => { const c = new Canvas(cols, 2, look); c.put(2, 0, v.reading ? 'Reading…' : 'Nothing has been said here yet.', 'soft'); return c.rows; })();
  const written = v.draft.lines.length > 1 || v.draft.lines[0].length > 0;
  const back = !!v.up && !written && !v.note && !v.pending;     // only the way back down is at the foot
  // the box stands on the page, a row under what was said, unless there is more at the foot
  const bare = !v.question && s.state !== 'stopped' && s.state !== 'trouble' && !back && !v.note && !v.pending && !v.pills.length;
  /** @type {Row[]} */ const body = [...talk];
  if (v.thinking) {
    const t = new Canvas(cols, 1, look);
    t.put(2, 0, i.spin, 'sky');
    t.put(5, 0, 'Thinking…', 'soft');
    body.push(blank, ...t.rows);
  }
  if (!bare) body.push(blank);
  const banner = () => {
    if (!v.waiting) return null;
    const c = new Canvas(cols, 1, look);
    const t = ` ${i.bell}  ${cut(v.waiting, 24)} needs you  ${i.chev} `;
    c.pill(Math.floor((cols - width(t) - 2) / 2), 0, t, 'ink', 'amber', { b: true });
    c.hit(0, 0, cols, 1, 'waiting');
    return c.rows[0];
  };
  const page = (/** @type {Row[]} */ foot, /** @type {{x: number, y: number}|null} */ cursor = null) => {
    const p = over(compose(rows, head, body, foot, { scroll: v.up, last: true, blank, cursor }), 2, banner());
    return v.pull ? over(p, rows - foot.length - 1, pullRow(cols, look, v.pull, 'up')) : p;
  };
  if (v.question) {
    const r = questionPanel(cols, rows - head.length - 2, look, v.question);
    return page(v.note ? [...notePanel(cols, look, v.note), ...r.slice(1)] : r);
  }
  const c = panel(cols, look);
  let y = notes(c, 1, v.note, v.pending);
  if (s.state === 'stopped' || s.state === 'trouble') {
    if (s.state === 'trouble') for (const l of fold(s.text, cols - 4).slice(0, 5)) c.put(2, y++, l, 'rose');
    if (s.ended) {
      y = button(c, 2, y, cols - 4, v.busy ? 'Starting…' : `${i.play}  Start it again`, 'start', 'main');
      c.mid(0, cols, y, 'It goes on where it stopped.', 'dim');
    } else button(c, 2, y, cols - 4, `${i.desk}  Open the real terminal`, 'terminal');
    return page(c.rows);
  }
  if (back) {
    // while something further up is read, only the way back down is there, and as much of the page as can be
    const f = new Canvas(cols, 1, look);
    const t = ` ${i.down}  ${v.news ? `${v.news} new` : 'Latest'} `;
    const x = f.pill(Math.floor((cols - width(t) - 12) / 2), 0, t, 'ink', 'teal', { b: true });
    f.pill(x + 1, 0, ` ${i.reply}  Write `, 'soft', 'up');
    f.hit(0, 0, cols, 1, 'end');
    return page(f.rows);
  }
  const foot = bare ? new Canvas(cols, 1, look) : c;
  if (bare) y = v.above ? aboveBox(foot, 1, v.above, 3) : 1; else if (v.note || v.pending) y += 1;
  const shown = v.pills.length ? pills(c, y, v.pills, { above: 1, below: 1, from: v.from }) : 0;
  if (v.pills.length) y += 2;
  const box = field(foot, y, v.draft, { ground: 'up', hint: v.busy ? 'Sending…' : width(v.hint) > cols - 14 ? v.hint.replace(/ while it works$/, '') : v.hint, most: Math.max(1, Math.min(6, Math.floor(rows / 5))), send: 'send', ready: s.state !== 'starting' && !v.busy });
  const all = page(foot.rows, box.cursor);
  // a few words that go away by themselves are said in the row above the box
  return { ...all, ...(bare && all.last !== undefined ? { last: all.last + 1 } : {}), shown };
}

// ---- over a page

/** What was there, dimmed, with a panel over its foot. @param {Page} under @param {Row[]} rows @param {Look} look @param {{x: number, y: number}|null} [cursor] in the panel @returns {Page} */
function sheet(under, rows, look, cursor = null) {
  const all = under.rows.length;
  const s = rows.slice(0, all - 1);
  const top = under.rows.slice(0, all - s.length).map((r) => { const f = faded(r, look); f.hits = [{ from: 0, to: r.cells.length - 1, act: 'shut' }]; return f; });
  // a panel higher than the screen loses its foot, and the cursor there
  return { rows: [...top, ...s], cursor: cursor && cursor.y < s.length ? { x: cursor.x, y: top.length + cursor.y } : null, maxScroll: 0 };
}

/** @param {number} cols @param {Look} look @param {string} title @param {string} sub */
function titled(cols, look, title, sub) {
  const c = panel(cols, look);
  const x = c.put(2, 1, cut(title, cols - 12), 'white', { b: true });
  // of what is beside it the path is cut, and at its start
  const [path, ...first] = sub.split(' · ').reverse();
  const said = first.length ? c.put(x + 2, 1, `${first.reverse().join(' · ')} · `, 'soft', { to: cols - 6 }) : x + 2;
  c.put(said, 1, cutPath(path, cols - said - 8), 'dim');
  c.mid(0, cols, 0, '━━━━━', 'line');
  c.put(cols - 4, 1, look.i.x, 'soft');
  c.hit(cols - 9, 0, 9, 3, 'shut');
  return c;
}

/**
 * Things to do, as tiles two beside each other: a thumb finds them, and what was there is still seen above.
 * @param {Page} under @param {{cols: number, look: Look, title: string, sub?: string, list: Tile[], find?: Text|null}} v `find`: what they are looked for with @returns {Page}
 */
function tilesPage(under, { cols, look, title, sub = '', list, find = null }) {
  const c = titled(cols, look, title, sub);
  const half = Math.floor((cols - 3) / 2);
  // a row under the title, where there is one to spare
  const y0 = under.rows.length - 4 - (find ? 1 : 0) >= Math.ceil(list.length / 2) * 3 ? 3 : 2;
  const room = under.rows.length - 1 - y0 - (find ? 1 : 0);
  // with large letters one under another, where their words would not be whole side by side
  const one = list.length <= room && list.some(([, words]) => width(words) > half - 6);
  const lines = one ? list.length : Math.ceil(list.length / 2);
  // as high as they can be with all of them there
  const high = Math.max(1, Math.min(one ? 2 : 3, Math.floor(room / Math.max(1, lines))));
  list.forEach(([sign, words, beside, fg, act], k) => {
    const w = one ? cols - 2 : half;
    const x = one ? 1 : 1 + (k % 2) * (w + 1);
    const y = y0 + (one ? k : Math.floor(k / 2)) * high;
    if (!one) c.rect(x, y, w, Math.min(2, high), 'up');      // with a row between them, where there is one
    c.put(x + 2, y, sign, fg);
    const e = c.put(x + 5, y, cut(words, w - 6), fg === 'rose' ? 'rose' : 'white', { b: true });
    if (one) c.right(cols - 3, y, cut(beside, cols - 6 - e), 'soft'); else if (high > 1) c.put(x + 5, y + 1, cut(beside, w - 6), 'soft');
    c.hit(x, y, w + 1, high, act);
  });
  let y = y0 + lines * high;
  if (!list.length) { c.put(2, y0, 'Nothing is called that.', 'soft'); y = y0 + 1; }
  if (!find) { c.grow(y); return sheet(under, c.rows, look); }
  const box = field(c, y, find, { hint: 'Or type what to do', most: 1, send: 'typed' });
  return sheet(under, c.rows, look, box.cursor);
}

/**
 * The sessions you were in last, over the one you are in: a tap goes on in that one.
 * @param {Page} under @param {{cols: number, rows: number, look: Look, items: Item[], now: number}} v @returns {Page}
 */
function switchPage(under, { cols, rows, look, items, now }) {
  const c = titled(cols, look, 'Go on in', '');
  const list = new Canvas(cols, 0, look, 'card');
  let y = 0;
  for (const it of items.slice(0, Math.max(1, Math.floor((rows - 7) / 3)))) {
    const from = y;
    const waits = it.kind === 'needs';
    y = sessionRow(list, y, waits ? { ...it, kind: 'recent', line: `${look.i.bell}  ${it.line}`, fresh: true } : it, { now, sel: false, quick: false });
    for (const r of list.rows.slice(from, y)) r.hits = [{ from: 0, to: cols - 1, act: `open:${it.s.id}` }];
  }
  if (!items.length) { list.put(2, 0, 'There is no other session.', 'soft'); y = 1; }
  c.grow(3);
  const all = new Canvas(cols, 1, look, 'card');
  all.put(2, 0, `${look.i.back}  All sessions`, 'teal', { b: true });
  all.hit(0, 0, cols, 1, 'later');
  return sheet(under, [...c.rows, ...list.rows.slice(0, y), ...all.rows], look);
}

/**
 * A list to pick from or to read, scrolled. @param {Page} under
 * @param {{cols: number, rows: number, look: Look, title: string, sub?: string, list: {words: string, beside?: string, fg?: string, act?: string}[], scroll: number}} v @returns {Page}
 */
function listPage(under, { cols, rows, look, title, sub = '', list, scroll }) {
  const c = titled(cols, look, title, sub);
  const each = list.some((l) => l.act) ? 2 : 1;
  const body = new Canvas(cols, 0, look, 'card');
  list.forEach(({ words, beside = '', fg = 'text', act }, k) => {
    const y = k * each;
    body.grow(y + each);
    const x = beside ? 24 : 2;
    if (beside) body.put(2, y, cut(words, 21), 'white', { b: true });
    body.put(x, y, cut(beside || words, cols - x - 3), beside ? 'soft' : fg);
    if (act) body.hit(0, y, cols, each, act);
  });
  const room = Math.min(body.h, Math.max(4, rows - 8));
  const maxScroll = body.h - room;
  const from = Math.min(maxScroll, Math.max(0, scroll));
  c.grow(3);
  return { ...sheet(under, [...c.rows, ...body.rows.slice(from, from + room)], look), maxScroll };
}

// ---- files

/** @param {Canvas} c @param {number} y @param {{path: string, did?: string, plus?: number, minus?: number}} f @param {string|null} cwd @param {{sel: boolean, open?: boolean}} o */
function fileRow(c, y, f, cwd, { sel, open = false }) {
  const [sign, fg] = signOf(f.path);
  const at = short(f.path, cwd);
  const cutAt = at.lastIndexOf('/');
  c.put(2, y, c.look.i[sign], fg);
  c.put(6, y, cut(at.slice(cutAt + 1), c.w - 28), 'white', { b: true });
  const minus = `−${f.minus}`;
  const last = c.w - (open ? 7 : 3);
  if (f.did === 'changed') { c.right(last, y, minus, 'rose'); c.right(last - 2 - minus.length, y, `+${f.plus}`, 'green'); }
  else if (f.did === 'gone') c.right(last, y, 'deleted', 'rose');
  else if (f.did === 'new') c.right(last, y, `new · ${f.plus} line${f.plus === 1 ? '' : 's'}`, 'soft');
  c.put(6, y + 1, cutPath(cutAt < 0 ? 'the project itself' : at.slice(0, cutAt) || '/', c.w - 12), 'dim');
  if (sel) for (const k of [0, 1]) c.put(0, y + k, '▌', 'teal');
  c.hit(0, y, c.w, 3, `file:${f.path}`);
  if (open) { c.put(c.w - 4, y, c.look.i.x, 'soft'); c.hit(c.w - 8, y, 8, 3, `close:${f.path}`); }
  return y + 3;
}

/**
 * The files of a session: those that are open, what the agent changed and read, or a folder, or those whose name has what is typed.
 * @param {{cols: number, rows: number, look: Look, s: Session, files: number, zh: boolean|null, opened: string[], changed: any[], read: any[], cwd: string|null,
 *          dir: {path: string, list: {name: string, dir: boolean}[]}|null, find: Text, hits: string[]|null, sel: string|null, scroll: number, note: string}} v
 * @returns {Page}
 */
function filesPage(v) {
  const { cols, rows, look } = v;
  const head = headRows({ ...v, tab: 'files' });
  const c = new Canvas(cols, 0, look);
  /** @type {Map<string, [number, number]>} */ const places = new Map();
  let y = 0;
  const list = (/** @type {any[]} */ files, /** @type {boolean} */ open = false) => {
    for (const f of files) { const from = y; y = fileRow(c, y, f, v.cwd, { sel: v.sel === f.path, open }); if (!places.has(f.path)) places.set(f.path, [from, y]); }
  };
  const section = (/** @type {string} */ words) => { c.put(2, y, words, 'soft', { b: true }); y += 1; };
  if (v.hits) {
    if (v.hits.length) list(v.hits.map((p) => ({ path: p }))); else c.put(2, 0, 'No file is called that.', 'soft');
  } else if (v.dir) {
    c.put(2, 0, look.i.back, 'teal');
    c.put(5, 0, cutPath(short(v.dir.path, v.cwd), cols - 8), 'white', { b: true });
    c.hit(0, 0, cols, 2, 'dir:..');
    y = 2;
    for (const e of v.dir.list) {
      const p = `${v.dir.path === '/' ? '' : v.dir.path}/${e.name}`;
      const [sign, fg] = e.dir ? ['folder', 'sky'] : signOf(e.name);
      c.put(4, y, look.i[sign], fg);
      c.put(8, y, cut(e.name, cols - 14), e.dir ? 'white' : 'text', { b: e.dir });
      if (e.dir) c.put(cols - 4, y, look.i.chev, 'dim');
      if (v.sel === p) c.put(0, y, '▌', 'teal');
      c.hit(0, y, cols, 2, `${e.dir ? 'dir' : 'file'}:${p}`);
      places.set(p, [y, y + 2]);
      y += 2;
    }
    if (!v.dir.list.length) c.put(4, y, 'Nothing is in it.', 'soft');
  } else {
    // each is there once: an open one among the open, with what was changed in it
    const rest = (/** @type {any[]} */ files) => files.filter((f) => !v.opened.includes(f.path));
    if (v.opened.length) { section('Open'); list([...v.opened].reverse().map((p) => [...v.changed, ...v.read].find((f) => f.path === p) || { path: p }), true); }
    if (rest(v.changed).length) { section('Changed here'); list(rest(v.changed)); }
    if (rest(v.read).length) { section('Read or named here'); list(rest(v.read)); }
    if (!v.changed.length && !v.read.length) { for (const l of fold('The agent has touched no files with its own tools yet.', cols - 4)) c.put(2, y++, l, 'soft'); y += 1; }
    if (v.cwd) { c.put(2, y, look.i.folder, 'teal'); c.put(6, y, 'Browse the project', 'teal', { b: true }); c.put(cols - 4, y, look.i.chev, 'dim'); c.hit(0, y, cols, 2, `dir:${v.cwd}`); }
  }
  const foot = v.note ? panel(cols, look) : new Canvas(cols, 1, look);
  const fy = notes(foot, 1, v.note, null);
  const box = field(foot, fy, v.find, { hint: 'Find a file by its name', most: 1, sign: look.i.search, ground: 'up' });
  return { ...compose(rows, head, c.rows, foot.rows, { scroll: v.scroll, blank: blankOf(cols, look), cursor: box.cursor }), places };
}

/**
 * A file, open. A tap in its lower half goes a page on, in its upper half a page back.
 * @param {{cols: number, rows: number, look: Look, path: string, body: import('./files').Body|null, error: string, part: string, others: number,
 *   scroll: number, bare: boolean, note: string, busy: boolean, pills: Pill[], pull: Pull|null}} v `part`: how far it is read; `others`: how many more are open; `bare`: with
 *   nothing at its foot, as while it is read on @returns {Page}
 */
function filePage(v) {
  const { cols, rows, look } = v;
  const { i } = look;
  const head = bar(cols, look);
  head.put(2, 0, i.back, 'teal', { b: true });
  head.put(cols - 4, 0, i.more, 'soft', { b: true });
  let right = cols - 7;
  if (v.others) { const t = `+${v.others}`; right = right - width(t); head.put(right, 0, t, 'soft'); head.hit(right - 2, 0, width(t) + 3, 2, 'nextfile'); right -= 3; }
  if (v.busy) { right -= 1; head.put(right, 0, i.spin, 'sky'); right -= 2; }
  right -= width(v.part);
  head.put(right, 0, v.part, 'dim');
  const [sign, fg] = signOf(v.path);
  head.put(5, 0, i[sign], fg);
  head.put(8, 0, cut(v.path.slice(v.path.lastIndexOf('/') + 1), right - 10), 'white', { b: true });
  head.hit(0, 0, right - 2, 2, 'back');
  head.hit(cols - 6, 0, 6, 2, 'filemenu');
  let body = v.body;
  if (!body) { const c = new Canvas(cols, 1, look); fold(v.error, cols - 4).forEach((l, k) => c.put(2, k, l, 'rose')); const r = c.rows; body = { length: r.length, row: (n) => r[n] }; }
  /** @type {Row[]} */ let foot = [];
  if (v.note || !v.bare) {
    const c = panel(cols, look);
    const y = notes(c, 1, v.note, null);
    if (!v.bare) pills(c, y, v.pills, { above: 1 });
    foot = c.rows;
  }
  const page = compose(rows, head.rows, body, foot, { scroll: v.scroll, blank: blankOf(cols, look) });
  return v.pull ? over(page, 2, pullRow(cols, look, v.pull, 'down')) : page;
}

/** The agent's own screen: all of the page but its bar. @param {{cols: number, rows: number, look: Look, s: Session, screen: Row[], up: number, note: string}} v @returns {Page} */
function screenPage(v) {
  const { cols, rows, look } = v;
  const { i } = look;
  const head = bar(cols, look);
  head.put(2, 0, i.back, 'teal', { b: true });
  const x = head.put(5, 0, cut(v.s.name, 16), 'white', { b: true });
  head.put(x + 1, 0, 'its own screen', 'dim', { to: cols - 24 });
  head.hit(0, 0, x + 14, 2, 'back');
  const t = ` ${i.desk}  Real terminal `;
  head.pill(cols - width(t) - 3, 0, t, 'soft', 'up');
  head.hit(cols - width(t) - 4, 0, width(t) + 4, 2, 'terminal');
  return compose(rows, head.rows, v.screen, v.note ? notePanel(cols, look, v.note) : [], { scroll: v.up, last: true, blank: blankOf(cols, look) });
}

// ---- a new one

/**
 * @param {{cols: number, rows: number, look: Look, agent: string, folder: Text, name: Text, message: Text, on: string, lately: {path: string, at: number}[],
 *          busy: boolean, note: string, now: number}} v @returns {Page}
 */
function createPage(v) {
  const { cols, rows, look } = v;
  const { i } = look;
  const head = bar(cols, look);
  head.put(2, 0, i.x, 'soft');
  head.put(5, 0, 'New session', 'white', { b: true });
  head.hit(0, 0, 18, 2, 'back');
  // which agent, in the bar
  let x = cols - 20;
  for (const a of ['claude', 'codex']) {
    const t = ` ${a === 'codex' ? 'Codex' : 'Claude'} `;
    const e = v.agent === a ? head.pill(x, 0, t, 'teal', 'up', { b: true }) : head.put(x + 1, 0, t, 'dim') + 1;
    head.hit(x, 0, e - x, 2, `agent:${a}`);
    x = e + 1;
  }
  const c = new Canvas(cols, 0, look);
  let y = 0;
  let cursor = null;
  let at = 0;
  const ask = (/** @type {string} */ id, /** @type {string} */ words, /** @type {Text} */ text, /** @type {string} */ hint, /** @type {number} */ most) => {
    const on = v.on === id;
    c.put(2, y, words, on ? 'teal' : 'soft', { b: true });
    const part = new Canvas(cols, 1, { ...look, c: { ...look.c, page: look.c.card, card: look.c.page } }, 'card');
    const box = field(part, 0, text, { hint, most });
    c.grow(y + 1 + part.h);
    part.rows.forEach((r, k) => { c.rows[y + 1 + k].cells = r.cells; });
    if (on) { cursor = { x: box.cursor.x, y: y + 1 + box.cursor.y }; at = y; }
    c.hit(0, y, cols, part.h + 1, `field:${id}`);
    y += part.h + 2;
  };
  ask('message', 'First message', v.message, 'What should it do? You can say it later too.', 5);
  ask('folder', 'Folder', v.folder, 'Where it works', 2);
  v.lately.forEach((f, k) => {
    const half = Math.floor((cols - 4) / 2);
    const x0 = 2 + (k % 2) * half;
    const row = y - 1 + Math.floor(k / 2) * 2;
    c.put(x0 + 1, row, i.folder, 'sky');
    c.put(x0 + 4, row, cut(f.path.slice(f.path.lastIndexOf('/') + 1), half - 6), 'text');
    c.hit(x0, row, half, 2, `folder:${f.path}`);
  });
  if (v.lately.length) y += Math.ceil(v.lately.length / 2) * 2;
  ask('name', 'Name', v.name, 'What to call it', 1);
  const foot = panel(cols, look);
  const fy = notes(foot, 1, v.note, null);
  button(foot, 2, fy, cols - 4, v.busy ? 'Starting…' : 'Start', 'create', 'main');
  // what is written in is what is shown
  const room = rows - head.h - foot.h;
  const from = Math.max(0, Math.min(at, c.h - room));
  const page = compose(rows, head.rows, c.rows, foot.rows, { scroll: from, blank: blankOf(cols, look) });
  const k = /** @type {{x: number, y: number}|null} */ (cursor);
  return { ...page, cursor: k && k.y - from < room ? { x: k.x, y: head.h + k.y - from } : null };
}

module.exports = { doing, sessionsPage, searchPage, talkPage, tilesPage, listPage, switchPage, filesPage, filePage, screenPage, createPage, toastOn, groupOf, brief, age, size };
