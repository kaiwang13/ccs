'use strict';
// @ts-check
/**
 * A conversation as a messenger shows it: what you wrote in a bubble at the right, the agent's answers as Markdown across the
 * width, and what it did in between folded into a line, which a tap opens. A file an answer names has a line to read it. Each
 * piece keeps its rows until it or the width changes.
 */
const fs = require('node:fs');
const { Canvas, cut, cutPath, fold, pills, width } = require('./look.js');
const { foreign, markdownRows, namedIn, short, size } = require('./files.js');

/** @typedef {import('./look').Row} Row */
/** @typedef {import('./look').Look} Look */
/** @typedef {{id: string, verb: string, what: string, file: string|null, done: boolean, failed: boolean}} Step */
/** @typedef {{n: number, key: string, at: number, kind: 'you'|'agent'|'said'|'steps'|'note', text: string, steps: Step[], open: boolean, files: string[],
 *             other: {text: string, failed: boolean}|null, turned: boolean, laid: {key: string, rows: Row[]}|null}} Piece
 *             `other`: in Chinese; `turned`: it is shown the other way than the rest, in Chinese or as it was */

/** What is kept of a conversation, the rows a long message of yours has, and the steps an opened run shows. */
const KEPT = 200;
/** So long without a word, and the time is said before the next. */
const PAUSE_MS = 30 * 60000;
const YOURS = 12;
const STEPS = 40;

/** A tool's name as what it does. @type {Record<string, string>} */
const VERBS = { Read: 'Read', NotebookRead: 'Read', Grep: 'Search', Glob: 'Search', WebSearch: 'Search', Edit: 'Edit', MultiEdit: 'Edit', Write: 'Write', NotebookEdit: 'Edit',
  edit: 'Edit', Bash: 'Run', shell: 'Run', WebFetch: 'Fetch', Agent: 'Agent', Task: 'Agent' };

/** The last part of a path, or a command's first line, after where it goes first. @param {string} s */
const brief = (s) => {
  const line = (s.split('\n').find((l) => l.trim()) || '').trim().replace(/^cd (?:"[^"]*"|\S+?)\s*(?:&&|;)\s*(?=\S)/, '');
  return /^(\/|~\/)\S+$/.test(line) ? line.slice(line.lastIndexOf('/') + 1) : line;
};

/** The blocks of code in an answer, as they would be copied. @param {string} text */
const codeIn = (text) => [...text.matchAll(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([^]*?)^ {0,3}\1[ \t]*$/gm)].map((m) => m[2]).join('\n').trimEnd();

const some = (/** @type {number} */ n, /** @type {string} */ what) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Whether an answer has something to put in Chinese: what it says, not its code, and not when that is Chinese already. @param {string} text */
const sayable = (text) => foreign(text.replace(/```[^]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' '));

/** Whether a message of yours is one to put in Chinese, and not a command. @param {Piece} p */
const mine = (p) => p.kind === 'you' && !/^[/!]/.test(p.text) && sayable(p.text);

/** Whether a piece is said in Chinese, when that is what is read. @param {Piece} p */
const translatable = (p) => mine(p) || (p.kind === 'agent' && sayable(p.text));

/** @param {Piece} p @param {number} cols @param {Look} look @param {{cwd: string|null, chosen: boolean, zh: boolean|null, sent: boolean}} o `sent`: the agent has not read it yet @returns {Row[]} */
function lay(p, cols, look, { cwd, chosen, zh, sent }) {
  const { i } = look;
  const c = new Canvas(cols, 0, look);
  if (p.kind === 'you') {
    const able = zh !== null && mine(p);
    const said = able && zh !== p.turned && p.other && !p.other.failed ? p.other.text : p.text;
    const all = fold(said.trim(), Math.min(cols - 8, Math.max(20, Math.floor(cols * 0.72))));
    const long = all.length > YOURS;
    const rows = long && !p.open ? [...all.slice(0, YOURS - 1), `${i.down}  ${all.length - YOURS + 1} more lines`] : all;
    const w = Math.max(...rows.map(width)) + 4;
    const [x, last] = [cols - 2 - w, rows.length - 1];
    if (rows.length === 1) c.pill(x, 0, ` ${rows[0]} `, 'meText', 'me');
    else {
      c.rect(x, 0, w, rows.length, 'me');
      rows.forEach((r, y) => c.put(x + 2, y, r, long && !p.open && y === last ? 'teal' : 'meText'));
    }
    c.hit(x, 0, w, c.h, `piece:${p.n}`);
    if (long && !p.open) c.hit(x, last, w, 1, `whole:${p.n}`);
    if (sent) c.right(cols - 3, c.h, `${i.check} sent, not read yet`, 'dim');
    if (chosen) pills(c, c.h + 1, [[i.copy, 'Copy', 'soft', `copy:${p.n}`], ...(able ? [/** @type {[string, string, string, string]} */ ([i.lang, zh !== p.turned ? 'Original' : '中文', 'teal', `zh:${p.n}`])] : []), [i.reply, 'Quote', 'soft', `quote:${p.n}`]], { above: 1, below: 1 });
    return c.rows;
  }
  if (p.kind === 'said') {
    const rows = fold(p.text.trim(), cols - 6);
    [...rows.slice(0, 6), ...(rows.length > 6 ? ['…'] : [])].forEach((r, y) => { c.put(2, y, '│', 'line'); c.put(4, y, r, 'soft'); });
    return c.rows;
  }
  if (p.kind === 'note') {
    fold(p.text, cols - 7).forEach((r, y) => { if (!y) c.put(2, y, i.shield, 'teal'); c.put(5, y, r, 'soft'); });
    return c.rows;
  }
  if (p.kind === 'steps') {
    const failed = p.steps.filter((s) => s.failed).length;
    const now = p.steps.find((s) => !s.done);
    const act = `steps:${p.n}`;
    if (now && !p.open) {
      c.put(2, 0, i.spin, 'sky');
      c.put(5, 0, cut(now.what, cols - 10 - String(p.steps.length).length), 'soft');
      c.right(cols - 3, 0, p.steps.length > 1 ? `${p.steps.length} ${i.chev}` : i.chev, 'dim');
    } else {
      c.put(2, 0, now ? i.spin : i.check, now ? 'sky' : 'green');
      let x = c.put(5, 0, some(p.steps.length, 'step'), p.open ? 'white' : 'soft', { b: true });
      const changed = new Set(p.steps.filter((s) => (s.verb === 'Edit' || s.verb === 'Write') && !s.failed).map((s) => s.file || s.what)).size;
      if (!p.open && changed) x = c.put(x, 0, ` · ${some(changed, 'file')} changed`, 'dim', { to: cols - 4 });
      if (!p.open && failed) c.put(x, 0, ` · ${failed} failed`, 'rose', { to: cols - 4 });
      c.right(cols - 3, 0, p.open ? i.up : i.chev, 'dim');
    }
    c.hit(0, 0, cols, 1, act);
    if (!p.open) return c.rows;
    const shown = p.steps.slice(-STEPS);
    if (shown.length < p.steps.length) { c.put(3, c.h, '│', 'line'); c.put(5, c.h - 1, `${p.steps.length - shown.length} before these`, 'dim'); }
    for (const s of shown) {
      const y = c.h;
      c.put(3, y, '│', 'line');
      c.put(5, y, s.verb, s.failed ? 'rose' : 'soft', { to: 12 });
      c.put(13, y, cut(s.what, cols - 16), s.failed ? 'rose' : s.file ? 'sky' : 'text', { u: !!s.file });
      if (s.file) c.hit(0, y, cols, 1, `file:${s.file}`);
    }
    return c.rows;
  }
  const able = zh !== null && sayable(p.text);
  const inZh = able && zh !== p.turned;
  const shown = inZh && p.other && !p.other.failed ? p.other.text : p.text;
  c.rows.push(...markdownRows(shown.trim(), cols, look));
  if (chosen) {
    const y = c.h + 1;
    pills(c, y, [[i.copy, 'Copy', 'soft', `copy:${p.n}`], ...(able ? [/** @type {[string, string, string, string]} */ ([i.lang, inZh && !(p.other && p.other.failed) ? 'Original' : '中文', 'teal', `zh:${p.n}`])] : []),
      [i.reply, 'Quote', 'soft', `quote:${p.n}`], ...(codeIn(p.text) ? [/** @type {[string, string, string, string]} */ ([i.code, 'Code', 'soft', `code:${p.n}`])] : [])], { above: 1, below: 1 });
  }
  if (inZh && (!p.other || p.other.failed)) {
    c.grow(c.h + 1);
    c.put(2, c.h - 1, i.lang, p.other ? 'rose' : 'teal');
    c.put(5, c.h - 1, cut(p.other ? p.other.text : 'Translating…', cols - 8), p.other ? 'rose' : 'dim');
  }
  p.files.forEach((file, n) => {
    if (!n) c.grow(c.h + 1);
    const y = c.h;
    let bytes = '';
    try { bytes = size(fs.statSync(file).size); } catch { /* it has gone */ }
    c.put(2, y, i.doc, 'sky');
    const x = c.put(5, y, cutPath(short(file, cwd), cols - 28), 'sky', { u: true });
    c.put(x + 2, y, bytes, 'dim');
    c.right(cols - 3, y, `${i.eye}  Preview`, 'teal');
    c.hit(0, y, cols, 1, `file:${file}`);
  });
  // a tap anywhere else on an answer chooses it
  for (const r of c.rows) if (!r.hits.length) r.hits.push({ from: 0, to: cols - 1, act: `piece:${p.n}` });
  return c.rows;
}

class Talk {
  /** @param {string|null} [cwd] */
  constructor(cwd = null) {
    this.cwd = cwd;
    this.n = 0;
    this.clear();
  }

  clear() {
    /** @type {Piece[]} */ this.pieces = [];
    /** @type {Map<string, {step: Step, piece: Piece}>} */ this.steps = new Map();
    /** @type {number|null} the answer that was tapped */ this.chosen = null;
    /** @type {Piece[]} what you sent that the conversation does not have yet */ this.sent = [];
    /** @type {{p: Piece, from: number, to: number}[]} the rows of each piece, when they were last laid out */ this.spans = [];
    /** @type {string|null} what you had seen last: a line is drawn after it */ this.seen = null;
  }

  /** @param {Piece['kind']} kind @param {string} text @param {{key?: string, at?: number}} [from] what says so @returns {Piece} */
  add(kind, text, { key = '', at = 0 } = {}) {
    const p = { n: this.n++, key, at, kind, text, steps: [], open: false, files: kind === 'agent' ? namedIn(text, this.cwd) : [], other: null, turned: false, laid: null };
    this.pieces.push(p);
    return p;
  }

  /** A message that is on its way: it is shown until the conversation has it. @param {string} text */
  sending(text) { this.sent.push({ ...this.add('you', text), text: text.trim() }); this.pieces.pop(); }

  /** @param {number} n */
  piece(n) { return this.pieces.find((p) => p.n === n) || null; }

  /** The first answer after what you had seen last, null with none. @returns {Piece|null} */
  firstNew() {
    if (!this.seen) return null;
    const at = this.pieces.findIndex((p) => p.key === this.seen);
    return at < 0 ? null : this.pieces.slice(at + 1).find((p) => p.kind === 'agent') || null;
  }

  /** Whether the last thing said ends in a question that a yes answers, and not one of which or how. */
  asksYes() {
    const p = this.pieces[this.pieces.length - 1];
    if (!p || p.kind !== 'agent' || this.sent.length) return false;
    const last = (p.text.trim().split(/\n/).pop() || '').replace(/[*_`"'”’)\]\s]+$/, '').split(/(?<=[.!?。？！])\s*/).filter(Boolean).pop() || '';
    if (/[？?]$/.test(last) && /[吗么][？?]$/.test(last)) return !/还是/.test(last);
    return /^\W*(?:shall|should|do you|would you|can i|may i|want|ready|ok)\b.*\?\W*$/i.test(last) && !/\bor\b/i.test(last);
  }

  /** Whether a step goes on, which says itself what is being done. */
  busy() { const p = this.pieces[this.pieces.length - 1]; return !!p && p.kind === 'steps' && p.steps.some((s) => !s.done); }

  /** Where the last answer begins: after what you said last. @returns {number|null} its row */
  lastAnswer() {
    const you = this.spans.findLastIndex((x) => x.p.kind === 'you' && !this.sent.includes(x.p));
    const s = this.spans.slice(you + 1).find((x) => x.p.kind === 'agent');
    return s ? s.from : null;
  }

  /** @param {(import('../../../src/agents/transcript/events').TEvent & {at?: number})[]} events */
  take(events) {
    for (const e of events) {
      if (e.kind === 'prompt' || e.kind === 'command') {
        const said = (e.kind === 'prompt' ? e.text : `${e.name} ${e.args}`).trim();
        const at = this.sent.findIndex((p) => p.text === said);
        if (at >= 0) this.sent.splice(0, at + 1);
      }
      if (e.kind === 'prompt') this.add('you', e.text, e);
      else if (e.kind === 'command') this.add('you', `${e.name} ${e.args}`.trim(), e);
      else if (e.kind === 'shell') this.add('you', `! ${e.command}`, e);
      else if (e.kind === 'text') this.add('agent', e.text, e);
      else if (e.kind === 'command_output' || e.kind === 'shell_output') {
        if (e.text.trim()) this.add('said', e.text.replace(/\x1b\[[\d;]*m/g, ''), e);
      } else if (e.kind === 'tool') {
        const last = this.pieces[this.pieces.length - 1];
        const piece = last && last.kind === 'steps' ? last : this.add('steps', '', e);
        piece.key = e.key;
        const verb = VERBS[e.name] || cut(e.name.replace(/^mcp__/, ''), 7);
        const file = /^(?:Read|Edit|Write)$/.test(verb) && e.input.startsWith('/') ? e.input.split('\n')[0] : null;
        const step = { id: e.toolId, verb, what: e.about || brief(e.input) || e.name, file, done: false, failed: false };
        piece.steps.push(step);
        piece.laid = null;
        this.steps.set(e.toolId, { step, piece });
      } else if (e.kind === 'tool_result') {
        const at = this.steps.get(e.toolId);
        if (!at) continue;
        at.step.done = true;
        at.step.failed = e.isError;
        at.piece.laid = null;
        this.steps.delete(e.toolId);
      } else if (e.kind === 'turn_end') this.settle();
    }
    if (this.pieces.length > KEPT) this.pieces.splice(0, this.pieces.length - KEPT);
  }

  /** Nothing is being done any more, whatever did not say that it ended. */
  settle() {
    for (const { step, piece } of this.steps.values()) { step.done = true; piece.laid = null; }
    this.steps.clear();
  }

  /** The files its answers name. */
  named() { return this.pieces.flatMap((p) => p.files); }

  /** Its rows, a blank one between two pieces. @param {number} cols @param {Look} look @param {{zh?: boolean|null, clock?: (ms: number) => string}} [o] whether answers are
   *  shown in Chinese, null with nothing that translates, and how a time is said @returns {Row[]} */
  rows(cols, look, { zh = null, clock } = {}) {
    const gap = new Canvas(cols, 1, look).rows[0];
    /** A word in the middle of a line. */
    const mark = (/** @type {string} */ words, /** @type {string} */ fg, /** @type {boolean} */ ruled) => {
      const c = new Canvas(cols, 1, look);
      if (ruled) c.put(2, 0, '─'.repeat(cols - 4), 'line');
      c.mid(0, cols, 0, ruled ? `  ${words}  ` : words, fg);
      return c.rows[0];
    };
    const fresh = this.firstNew();
    this.spans = [];
    let y = 0;
    let last = 0;
    return [...this.pieces, ...this.sent].flatMap((p, n) => {
      const chosen = this.chosen === p.n;
      const key = `${cols} ${look.c.page} ${look.round[0]} ${chosen} ${zh}`;
      if (!p.laid || p.laid.key !== key) p.laid = { key, rows: lay(p, cols, look, { cwd: this.cwd, chosen, zh, sent: this.sent.includes(p) }) };
      /** @type {Row[]} */ const before = n ? [gap] : [];
      if (clock && p.at && p.at - last > PAUSE_MS) before.push(mark(clock(p.at), 'dim', false), gap);
      if (p === fresh) before.push(mark('New', 'teal', true), gap);
      if (p.at) last = p.at;
      const from = y + before.length;
      y = from + p.laid.rows.length;
      this.spans.push({ p, from, to: y });
      return [...before, ...p.laid.rows];
    });
  }
}

module.exports = { Talk, brief, codeIn, sayable, translatable };
