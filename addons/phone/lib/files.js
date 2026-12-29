'use strict';
// @ts-check
/**
 * Files on a phone: those a conversation is about, and one of them to read. Only text is shown: Markdown laid out, code in
 * colours with the numbers of its lines, and what the agent changed as the lines that went and came.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { render, S } = require('../../../src/addon/sdk.js').ui;
const { Canvas, cut, cutPath, fold, width } = require('./look.js');

/** @typedef {import('./look').Row} Row */
/** @typedef {import('./look').Look} Look */
/** @typedef {import('../../../src/agents/transcript/events').FileEvent} FileEvent */
/** @typedef {{path: string, did: 'new'|'changed'|'read'|'named'|'gone', plus: number, minus: number, hunks: import('../../../src/agents/transcript/events').Hunk[]}} Touched */

/** How much of a file is read, and how many lines of it are shown. */
const MOST = 1024 * 1024;
const LINES = 20000;
const MARKDOWN = /\.(?:md|markdown|mdx)$/i;

/** Home, by its name and by where it really is. @type {string[]} */
let homes = [];

/** Where files are whose directory is reached by a link, as /tmp is one on macOS. @type {Map<string, string>} */
const placed = new Map();

/** @param {string} file @returns {string} `file` in its directory's own place, and a directory in its own. */
function inPlace(file) {
  let at = placed.get(file);
  if (at === undefined) {
    if (placed.size > 2000) placed.clear();
    at = file;
    try { at = path.join(fs.realpathSync(path.dirname(file)), path.basename(file)); if (fs.statSync(at).isDirectory()) at = fs.realpathSync(at); } catch { /* it is gone: its name is what there is */ }
    placed.set(file, at);
  }
  return at;
}

/** What a path is to a person: from the project, or from home. @param {string} file @param {string|null} cwd */
function short(file, cwd) {
  if (cwd) {
    // an agent says where it is by the directory's own place, and names files as it was told of them, or the other way round
    for (const [f, dir] of [[file, cwd], ...(path.isAbsolute(file) && !file.startsWith(`${cwd}/`) ? [[inPlace(file), inPlace(cwd)]] : [])]) {
      if (f === dir || f.startsWith(`${dir}/`)) return path.relative(dir, f) || '.';
    }
  }
  if (!homes.length) { const home = os.homedir(); homes = [home]; try { homes.push(fs.realpathSync(home)); } catch { /* there is none */ } }
  const home = homes.find((h) => file === h || file.startsWith(`${h}/`));
  return home ? `~${file.slice(home.length)}` : file;
}

/** @param {number} n */
const size = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** The sign for a file, and its colour. @param {string} file @returns {[string, string]} */
const signOf = (file) => (MARKDOWN.test(file) || /\.(?:txt|rst|log)$/i.test(file) ? ['doc', 'teal'] : /\.[ct]sv$/i.test(file) ? ['table', 'green'] : ['code', 'violet']);

/**
 * What a file holds, when it is text: UTF-8, with nothing in it that no text has.
 * @param {string} file @returns {{text: string, size: number, whole: boolean, at: number}} throws what a person is told
 */
function readText(file) {
  let st;
  try { st = fs.statSync(file); } catch { throw new Error('This file is not there any more'); }
  if (!st.isFile()) throw new Error('This is not a file to read');
  let buf;
  try {
    const fd = fs.openSync(file, 'r');
    try { buf = Buffer.alloc(Math.min(st.size, MOST)); fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
  } catch { throw new Error('You may not read this file'); }
  const whole = buf.length === st.size;
  if (!whole) { let end = buf.length; while (end > 0 && buf[end - 1] !== 0x0a) end--; if (end) buf = buf.subarray(0, end); }
  if (buf.includes(0)) throw new Error('This is not a text file, so it has no preview');
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), size: st.size, whole, at: st.mtimeMs }; } catch {
    throw new Error('This is not a text file, so it has no preview');
  }
}

/** What each word of a line of code is, for a family of languages. */
const WORDS = 'as|async|await|break|case|catch|class|const|continue|def|del|do|elif|else|enum|except|export|extends|false|finally|fn|for|from|func|function|if|impl|import|in'
  + '|interface|is|lambda|let|loop|match|mod|mut|new|nil|None|not|null|or|and|pass|pub|raise|return|self|Self|static|struct|super|switch|this|throw|trait|true|True|False'
  + '|try|type|undefined|use|var|void|where|while|with|yield';
const CODE = (/** @type {string} */ comment) => new RegExp(`(${comment})|("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|\\b(${WORDS})\\b|\\b(\\d[\\w.]*)|([A-Za-z_$][\\w$]*)(?=\\()|([A-Za-z_$][\\w$]*)|([^])`, 'gu');
const KINDS = [null, 'dim', 'green', 'violet', 'amber', 'sky', 'text', 'text'];
const HASHED = /\.(?:py|sh|bash|zsh|rb|ya?ml|toml|r|pl|conf|cfg|ini|mk|env)$|(?:^|\/)(?:Makefile|Dockerfile|\.\w+rc)$/i;
const PLAIN = /\.(?:txt|log|[ct]sv|rst)$/i;

/** Whether each line begins inside a comment of the kind that ends with a star and a slash. @param {string[]} lines @param {string} file @returns {boolean[]} */
function insideComment(lines, file) {
  if (PLAIN.test(file) || MARKDOWN.test(file) || HASHED.test(file)) return [];
  let inside = false;
  return lines.map((line) => {
    const was = inside;
    const [open, shut] = [line.lastIndexOf('/*'), line.lastIndexOf('*/')];
    if (inside ? shut >= 0 : open >= 0) inside = open > shut;
    return was;
  });
}

/** The colour of each character of a line. @param {string} text @param {string} file @param {boolean} [inside] it begins in a comment @returns {{ch: string, fg: string}[]} */
function coloured(text, file, inside = false) {
  if (PLAIN.test(file) || text.length > 2000) return [...text].map((ch) => ({ ch, fg: 'text' }));
  const end = inside ? text.indexOf('*/') : 0;
  const said = inside ? (end < 0 ? text : text.slice(0, end + 2)) : '';
  const line = text.slice(said.length);
  const out = [...said].map((ch) => ({ ch, fg: 'dim' }));
  for (const m of line.matchAll(CODE(HASHED.test(file) ? '#.*' : /\.(?:sql|lua|hs)$/i.test(file) ? '--.*' : '\\/\\/.*|\\/\\*.*?(?:\\*\\/|$)'))) {
    const fg = /** @type {string} */ (KINDS[m.findIndex((g, i) => i && g !== undefined)]);
    for (const ch of m[0]) out.push({ ch, fg });
  }
  return out;
}

/** Rows that are drawn when they are looked at: a file has more of them than a screen. @typedef {{length: number, row: (i: number) => Row}} Body */

/** @param {number} length @param {(i: number) => Row} make @returns {Body} */
function lazily(length, make) {
  /** @type {Map<number, Row>} */ const made = new Map();
  return { length, row(i) { let r = made.get(i); if (!r) { r = make(i); made.set(i, r); } return r; } };
}

/**
 * Lines of code, each folded under itself, with its number, and its sign when it is of a change.
 * @param {{n: string, sign: string, text: string, head?: boolean, fg?: string}[]} lines `fg`: the colour of all of it @param {string} file @param {number} cols @param {Look} look
 * @param {{numbers?: number, inside?: boolean[]}} [o] the width of the numbers, and which lines begin in a comment, when these are part of a file @returns {Body}
 */
function codeBody(lines, file, cols, look, { numbers = 3, inside = insideComment(lines.map((l) => (l.sign === '-' ? '' : l.text)), file) } = {}) {
  const nw = lines.reduce((n, l) => Math.max(n, l.n.length), numbers);
  const signs = lines.some((l) => l.sign);
  const x = 1 + nw + 1 + (signs ? 2 : 1);
  const room = Math.max(8, cols - x - 1);
  /** @type {{line: number, from: number, to: number}[]} */ const at = [];
  lines.forEach((l, line) => {
    const n = [...l.text.replace(/\t/g, '    ')];
    if (l.head || width(l.text) <= room) { at.push({ line, from: 0, to: n.length }); return; }
    // code is folded where it fills the row: a break at a word would hide its indent
    let from = 0;
    let used = 0;
    n.forEach((ch, i) => { const w = width(ch); if (used + w > room) { at.push({ line, from, to: i }); from = i; used = 0; } used += w; });
    at.push({ line, from, to: n.length });
  });
  return lazily(at.length, (i) => {
    const { line, from, to } = at[i];
    const l = lines[line];
    const c = new Canvas(cols, 1, look);
    if (l.head) { c.put(1, 0, cut(l.text, cols - 2), 'sky'); return c.rows[0]; }
    const bg = l.sign === '+' ? 'plus' : l.sign === '-' ? 'minus' : null;
    if (bg) c.rect(1, 0, cols - 2, 1, bg);
    c.right(nw, 0, from ? '·' : l.n, 'dim');
    if (!from && l.sign.trim()) c.put(nw + 2, 0, l.sign, l.sign === '+' ? 'green' : 'rose');
    let col = x;
    const text = l.text.replace(/\t/g, '    ');
    for (const k of (l.fg ? [...text].map((ch) => ({ ch, fg: /** @type {string} */ (l.fg) })) : coloured(text, file, inside[line])).slice(from, to)) col = c.put(col, 0, k.ch, k.fg);
    return c.rows[0];
  });
}

/** Markdown, laid out. @param {string} text @param {number} cols @param {Look} look @param {{x?: number, bg?: string}} [o] @returns {Row[]} */
function markdownRows(text, cols, look, { x = 2, bg = 'page' } = {}) {
  /** @type {[number, string][]} */
  const LOOKS = [[S.HEAD, 'teal'], [S.CODE, 'indigo'], [S.LINK, 'sky'], [S.DIM, 'dim'], [S.BOLD, 'white']];
  return render(text, Math.max(10, cols - 2 * x)).rows.map((r) => {
    const c = new Canvas(cols, 1, look, bg);
    let col = x;
    for (const k of r.cells) {
      const [, fg] = LOOKS.find(([bit]) => k.style & bit) || [0, 'text'];
      col = c.put(col, 0, k.ch, fg, { b: !!(k.style & (S.BOLD | S.HEAD)), i: !!(k.style & S.ITALIC), u: !!(k.style & S.LINK) });
    }
    return c.rows[0];
  });
}

/** What was changed in a file, the last change first. @param {Touched} f @param {number} cols @param {Look} look @param {string} [name] what it says above it @returns {Body} */
function changesBody(f, cols, look, name = '') {
  const lines = [...f.hunks].reverse().flatMap((h, i) => {
    let [o, n] = [h.oldStart, h.newStart];
    const out = h.lines.filter((l) => l[0] !== '\\').map((l) => {
      const sign = l[0] === '+' || l[0] === '-' ? l[0] : ' ';
      const num = sign === '-' ? '' : String(n);
      if (sign !== '-') n++;
      if (sign !== '+') o++;
      return { n: num, sign, text: l.slice(1) };
    });
    return [...(i ? [{ n: '', sign: ' ', text: '', head: true }] : []), { n: '', sign: ' ', text: `⋯ line ${h.newStart}`, head: true }, ...out];
  });
  const body = codeBody(lines, f.path, cols, look);
  if (!name) return body;
  const top = new Canvas(cols, 2, look);
  top.right(cols - 3, 0, 'what changed', 'dim');
  top.put(2, 0, cutPath(name, cols - 18), 'dim');
  return { length: body.length + 2, row: (i) => (i < 2 ? top.rows[i] : body.row(i - 2)) };
}

// ---- a file as parts, each of which can be put in Chinese

const HAN = /\p{Script=Han}/gu;
/** Prose without a mark-up of its own: it is folded at words, and its lines need no numbers. */
const PROSE = /\.(?:txt|rst|text)$|(?:^|\/)(?:README|LICENSE|NOTICE|CHANGELOG|AUTHORS)$/i;
/** About how much is translated at once: enough for its sense, little enough to be there soon. */
const PART = 900;

/** Whether there is something to translate in a text: words, and not Chinese ones. @param {string} s */
const foreign = (s) => /[A-Za-z]{2,}/.test(s) && (s.match(HAN) || []).length < (s.match(/[A-Za-z]+/g) || []).length;

/** Markdown in parts: a heading begins one, a block of code is one, and the rest goes by paragraphs. @param {string} text @returns {{src: string, code: boolean, head: string, level: number}[]} */
function markdownParts(text) {
  /** @type {{src: string, code: boolean, head: string, level: number}[]} */ const out = [];
  /** @type {string[]} */ let now = [];
  let fence = '';
  const end = (code = false) => {
    const src = now.join('\n').replace(/^\n+|\s+$/g, '');
    now = [];
    if (!src) return;
    const h = code ? null : /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t#]*$/m.exec(src.split('\n')[0]);
    out.push({ src, code, head: h ? h[2].replace(/[*`_]|\]\([^)]*\)|\[/g, '') : '', level: h ? h[1].length : 0 });
  };
  for (const line of text.split(/\r?\n/)) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { now.push(line); if (f && line.trim().startsWith(fence) && !line.trim().slice(fence.length).trim()) { fence = ''; end(true); } continue; }
    if (f) { end(); fence = f[1]; now.push(line); continue; }
    if (/^ {0,3}#{1,6}[ \t]/.test(line)) end();
    // a list or a table is not cut in two
    else if (!line.trim() && now.join('\n').length > PART && !/^\s*(?:[-*+]|\d+[.)]|\|)/.test(now[now.length - 1] || '')) end();
    now.push(line);
  }
  end(!!fence);
  return out;
}

/** The whole-line comments of code, and what is between them. @param {string[]} lines @param {string} file @returns {{from: number, to: number, comment: {indent: string, mark: string, text: string}|null}[]} */
function commentRuns(lines, file) {
  const hash = HASHED.test(file);
  const inside = insideComment(lines, file);
  const mark = hash ? '#' : /\.(?:sql|lua|hs)$/i.test(file) ? '--' : '//';
  const kind = (/** @type {number} */ i) => {
    const t = lines[i].trim();
    if (!hash && (inside[i] || t.startsWith('/*')) && (inside[i] || t.indexOf('*/') === -1 || t.endsWith('*/'))) return 'block';
    return t.startsWith(mark) && !(i === 0 && t.startsWith('#!')) ? 'line' : '';
  };
  /** @type {{from: number, to: number, comment: any}[]} */ const out = [];
  for (let i = 0; i < lines.length;) {
    const k = kind(i);
    let to = i + 1;
    while (to < lines.length && kind(to) === k && !(k === 'block' && lines[to].trim().startsWith('/*'))) to++;
    const text = lines.slice(i, to).map((l) => l.trim().replace(/^(?:\/\*+!?|\*+\/|\*|\/{2,}!?|#+|--+)\s?/, '').replace(/\s*\*+\/$/, '')).join('\n').trim();
    out.push({ from: i, to, comment: k && !text.startsWith('@') && foreign(text) && /[A-Za-z]{2,}\s+\S*[A-Za-z]{2,}/.test(text) ? { indent: (/^\s*/.exec(lines[i]) || [''])[0], mark, text } : null });
    i = to;
  }
  return out;
}

/**
 * A file to read: its rows, its headings, and its parts in Chinese as far as they are. Only what is looked at is asked for.
 */
class Reading {
  /**
   * @param {{text: string, file: string, name: string, beside: string, cols: number, look: Look, source: boolean, zh: ((src: string) => string|undefined)|null}} o
   *   `name` and `beside`: what it says above it; `zh`: what a part is in Chinese, undefined while that is not known, or null to read it as it is
   */
  constructor({ text, file, name, beside, cols, look, source, zh }) {
    this.zh = zh;
    const top = new Canvas(cols, 2, look);
    top.right(cols - 3, 0, beside, 'dim');
    top.put(2, 0, cutPath(name, cols - 6 - width(beside)), 'dim');
    const gap = top.rows[1];
    const rowsBody = (/** @type {Row[]} */ rows) => ({ length: rows.length, row: (/** @type {number} */ i) => rows[i] });
    /** @type {{src: string|null, make: (zh: string|null) => Body, body: Body, head: string, level: number}[]} */ this.parts = [];
    const add = (/** @type {string|null} */ src, /** @type {(zh: string|null) => Body} */ make, head = '', level = 0) => {
      const known = src !== null && zh ? zh(src) : undefined;
      this.parts.push({ src: src !== null && known === undefined ? src : null, make, body: make(known === undefined ? null : known), head, level });
    };
    add(null, () => rowsBody(top.rows));
    if (MARKDOWN.test(file) && !source) {
      for (const p of markdownParts(text)) {
        add(p.code || !foreign(p.src) ? null : p.src, (t) => rowsBody([...markdownRows(t === null ? p.src : t, cols, look), gap]), p.head, p.level);
      }
    } else if (PROSE.test(file)) {
      let now = '';
      const end = () => {
        const src = now.replace(/\n$/, '');
        now = '';
        if (!src) return;
        add(foreign(src) ? src : null, (t) => { const c = new Canvas(cols, 0, look); fold(t === null ? src : t, cols - 4).forEach((l, i) => c.put(2, i, l || ' ')); return rowsBody(c.rows); });
      };
      for (const line of text.replace(/\n$/, '').split(/\r?\n/)) { now += `${line}\n`; if (now.length > PART || (!line.trim() && now.length > PART / 2)) end(); }
      end();
    } else {
      const all = text.replace(/\n$/, '').split(/\r?\n/);
      const lines = all.slice(0, LINES);
      const numbers = Math.max(3, String(lines.length).length);
      const inside = insideComment(lines, file);
      const plain = PLAIN.test(file);
      const line = (/** @type {number} */ i) => ({ n: String(i + 1), sign: '', text: lines[i] });
      /** @type {{from: number, to: number, comment: any}[]} */ const runs = [];
      if (!zh || MARKDOWN.test(file)) runs.push({ from: 0, to: lines.length, comment: null });
      else if (plain) for (let i = 0; i < lines.length; i += 20) runs.push({ from: i, to: Math.min(lines.length, i + 20), comment: null });
      else runs.push(...commentRuns(lines, file));
      for (const { from, to, comment } of runs) {
        const asIs = () => codeBody(Array.from({ length: to - from }, (_, k) => line(from + k)), file, cols, look, { numbers, inside: inside.slice(from, to) });
        if (comment) {
          add(comment.text, (t) => {
            if (t === null) return asIs();
            const room = Math.max(12, cols - numbers - 5 - comment.indent.length - comment.mark.length - 1);
            return codeBody(fold(t, room).map((l, k) => ({ n: k ? '' : String(from + 1), sign: '', text: `${comment.indent}${comment.mark} ${l}`, fg: 'soft' })), file, cols, look, { numbers, inside: [] });
          });
        } else if (plain && zh) {
          const src = lines.slice(from, to).join('\n');
          add(foreign(src) ? src : null, (t) => (t === null ? asIs() : codeBody(t.split('\n').map((l, k) => ({ n: k < to - from ? String(from + k + 1) : '', sign: '', text: l })), file, cols, look, { numbers })));
        } else add(null, asIs);
      }
      if (all.length > LINES) add(null, () => codeBody([{ n: '', sign: '', text: `… ${all.length - LINES} more lines`, head: true }], file, cols, look));
    }
    this.lay();
  }

  lay() {
    /** @type {number[]} */ this.starts = [];
    this.length = 0;
    for (const p of this.parts) { this.starts.push(this.length); this.length += p.body.length; }
  }

  /** @param {number} i the part a row is in */
  partAt(i) {
    let [a, b] = [0, this.parts.length - 1];
    while (a < b) { const m = Math.ceil((a + b) / 2); if (this.starts[m] <= i) a = m; else b = m - 1; }
    return a;
  }

  /** @param {number} i @returns {Row} */
  row(i) { const k = this.partAt(i); return this.parts[k].body.row(i - this.starts[k]); }

  /** What is still to be translated of these rows. @param {number} from @param {number} to @returns {string[]} */
  wanted(from, to) {
    const out = [];
    for (let k = this.partAt(Math.max(0, from)); k < this.parts.length && this.starts[k] < to; k++) { const { src } = this.parts[k]; if (src !== null) out.push(src); }
    return out;
  }

  /** A part is known in Chinese now. @param {string} src @param {string} zh @param {number} at the first row that is shown @returns {number} where that is now */
  put(src, zh, at) {
    let to = at;
    this.parts.forEach((p, k) => {
      if (p.src !== src) return;
      const was = p.body.length;
      p.src = null;
      p.body = p.make(zh);
      if (this.starts[k] + was <= at) to += p.body.length - was;
    });
    this.lay();
    return to;
  }

  /** Its headings, and the row each is on. @returns {{words: string, level: number, row: number}[]} */
  heads() { return this.parts.flatMap((p, k) => (p.head ? [{ words: p.head, level: p.level, row: this.starts[k] }] : [])); }
}

/** The files of a conversation, by path. */
class Files {
  constructor() { this.clear(); }

  clear() { /** @type {Map<string, Touched>} the last touched last */ this.all = new Map(); }

  /** @param {FileEvent[]} events @param {string|null} cwd */
  take(events, cwd) {
    for (const e of events) {
      const file = path.resolve(cwd || '/', e.path);
      const f = this.all.get(file) || { path: file, did: 'read', plus: 0, minus: 0, hunks: [] };
      this.all.delete(file);
      if (e.did !== 'read' && !(f.did === 'new' && e.did === 'changed')) f.did = e.did;
      f.plus += e.plus;
      f.minus += e.minus;
      f.hunks.push(...e.hunks);
      this.all.set(file, f);
    }
  }

  /** The files an answer names. @param {string[]} files */
  name(files) { for (const f of files) if (!this.all.has(f)) this.all.set(f, { path: f, did: 'named', plus: 0, minus: 0, hunks: [] }); }

  /** @param {boolean} changed those that were, or only read @returns {Touched[]} the last first */
  list(changed) { return [...this.all.values()].reverse().filter((f) => (f.did === 'read' || f.did === 'named') !== changed); }
}

const NAMED = /(?:^|[\s`"'(\[<*])((?:~\/|\.{0,2}\/)?(?:[\w.@+-]+\/)*[\w@+-][\w.@+-]*\.[A-Za-z][A-Za-z0-9]{0,8})(?=$|[\s`"')\]>*,;:.!?])/g;

/** The files a text names that are there, three at most. @param {string} text @param {string|null} cwd @returns {string[]} */
function namedIn(text, cwd) {
  const out = new Set();
  let looked = 0;
  for (const m of text.matchAll(NAMED)) {
    if (looked++ > 40 || out.size >= 3) break;
    const file = path.resolve(cwd || '/', m[1].replace(/^~(?=\/)/, os.homedir()));
    try { if (!out.has(file) && fs.statSync(file).isFile()) out.add(file); } catch { /* a name of something else */ }
  }
  return [...out];
}

/** What is in a folder, folders first. @param {string} dir @returns {{name: string, dir: boolean}[]} */
function inFolder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.name !== '.git' && e.name !== 'node_modules')
    .map((e) => {
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) { try { isDir = fs.statSync(path.join(dir, e.name)).isDirectory(); } catch { /* it leads nowhere */ } }
      return { name: e.name, dir: isDir };
    })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

module.exports = { Files, Reading, foreign, readText, changesBody, markdownRows, namedIn, inFolder, short, size, signOf, MARKDOWN };
