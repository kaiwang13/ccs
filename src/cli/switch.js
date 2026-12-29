'use strict';
// @ts-check
/**
 * `ccs __switch`: the other sessions, over the one a terminal is attached to, to go on in one of them without leaving first. Alt+S and
 * the bar's button run it: the attach client lends it the terminal (`actions` in src/cli/attach.js) and tells it which session that is,
 * NMUX_SOCK, and where to name the client that is to have the terminal next, NMUX_NEXT. What is written there is how this release
 * attaches to the one that was picked, as `ccs __attach-plan` says it; with nothing there the terminal goes back to its session.
 *
 * First is the one this terminal came from, so that the key and Enter go back and forth, and then as `ccs ls` has them.
 */
const fs = require('node:fs');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const sdk = require('../addon/sdk.js');
const { formatAge } = require('./ls.js');
const { attachPlan } = require('./attach.js');
const { width, charWidth } = sdk.ui;

/** @typedef {import('../addon/sdk').Session} Session */
/** @typedef {{s: Session, line: string}} Item  a session, and what was last said in it */

const LIST_MS = 2000;
const OFF = '\x1b[0m';
/** The mouse, moving too, and what is pasted as text; and all of that off, the cursor there again. */
const ENTER = '\x1b[?25l\x1b[?1003h\x1b[?1006h\x1b[?2004h';
const LEAVE = `\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h${OFF}`;

/** The bar's colours, as RGB and the nearest of 256; what is not on its slate is in the terminal's own. @type {Record<string, [string, string]>} */
const RGB = { slate: ['30;41;59', '236'], row: ['51;63;82', '238'], teal: ['20;184;166', '37'], ink: ['15;23;42', '234'], white: ['248;250;252', '231'],
  soft: ['148;163;184', '246'], sky: ['56;152;219', '68'], amber: ['217;140;16', '172'], rose: ['225;72;98', '167'], green: ['34;160;107', '35'] };

/** How a state is said. @type {Record<string, [string, string, string]>} */
const STATES = { needs: ['!', 'amber', 'needs you'], working: ['●', 'sky', 'working'], idle: ['·', '', 'idle'], running: ['·', '', 'running'],
  starting: ['●', 'sky', 'starting'], trouble: ['×', 'rose', 'needs a look'], stopped: ['·', '', 'stopped'] };

/** @param {string} s @param {number} cols */
function cut(s, cols) {
  if (width(s) <= cols) return s;
  let out = '';
  let used = 0;
  for (const ch of s) { const w = charWidth(ch); if (used + w > cols - 1) break; out += ch; used += w; }
  return cols > 0 ? `${out}…` : '';
}
/** @param {string} s @param {number} cols */
const pad = (s, cols) => { const t = cut(s, cols); return t + ' '.repeat(Math.max(0, cols - width(t))); };

/**
 * The page, as rows for a terminal, and which item each has.
 * @param {{cols: number, rows: number, items: Item[], sel: number, find: string, from: string, note: string, reading: boolean, truecolor: boolean, now: number}} v
 * @returns {{rows: string[], at: (number|null)[]}}
 */
function switchPage({ cols, rows, items, sel, find, from, note, reading, truecolor, now }) {
  const colour = (/** @type {string} */ name, /** @type {38|48} */ of = 38) => (name ? `\x1b[${of};${truecolor ? `2;${RGB[name][0]}` : `5;${RGB[name][1]}`}m` : '');
  /** @type {string[]} */ const out = [];
  /** @type {(number|null)[]} */ const at = [];
  const put = (/** @type {string} */ row, /** @type {number|null} */ item = null) => { out.push(row + OFF); at.push(item); };
  // as the bar at the foot of a session is
  const words = find ? ` ${find}` : ' Go on in another session';
  const here = from ? `from ${from} ` : '';
  const free = Math.max(0, cols - 5 - width(words) - (cols >= 60 ? width(here) : 0));
  put(`${colour('teal', 48)}${colour('white')}\x1b[1m ccs ${OFF}${colour('slate', 48)}${colour('white')}${find ? '' : '\x1b[1m'}${cut(words, cols - 5)}${find ? '\x1b[7m \x1b[27m' : ''}\x1b[22m${' '.repeat(Math.max(0, free - (find ? 1 : 0)))}${colour('soft')}${cols >= 60 ? here : ''}`);
  put('');
  const room = Math.max(1, rows - 4);
  const first = Math.max(0, Math.min(sel - Math.floor(room / 2), items.length - room));
  // in a narrow terminal a state is its sign, and the name has the rest
  const stateW = cols < 56 ? 0 : 12;
  const nameW = Math.min(cols < 56 ? cols - 19 : 24, Math.max(6, ...items.map((it) => width(it.s.name))));
  items.slice(first, first + room).forEach(({ s, line }, k) => {
    const n = first + k;
    const on = n === sel;
    const [sign, fg, state] = STATES[s.state] || STATES.running;
    const base = on ? `${colour('row', 48)}${colour('white')}` : '';
    const dim = on ? colour('soft') : '\x1b[2m';
    const plain = `${OFF}${base}`;
    const age = s.attached ? 'attached' : s.usedAtMs ? formatAge(now - s.usedAtMs) : '';
    const said = cols - (8 + nameW + stateW) - 11;
    put(`${base}${on ? `${colour('teal')}▌${plain}` : ' '}${dim}${!find && n < 9 ? n + 1 : ' '}${plain}  ${on ? '\x1b[1m' : ''}${pad(s.name, nameW)}${plain}  ${colour(fg) || dim}${sign} ${pad(state, stateW)}${plain}`
      + `${said >= 12 ? `${dim}${pad(s.agent === 'claude' ? line : `${s.agent}${line ? ` · ${line}` : ''}`, said)}${plain}` : ' '.repeat(Math.max(0, said))}  ${dim}${age.padStart(8)} `, n);
  });
  if (!items.length) put(`  \x1b[2m${reading ? 'Reading your sessions…' : find ? 'No session is called that.' : 'There is no other session running.'}`);
  while (out.length < rows - 1) put('');
  const keys = cols < 60 ? '⏎ go  1–9  esc stay' : '↑↓ choose   ⏎ go   1–9 at once   type to find   esc stay';
  put(note ? ` ${colour('amber')}${cut(note, cols - 2)}` : ` \x1b[2m${cut(keys, cols - 2)}`);
  return { rows: out.slice(0, rows), at: at.slice(0, rows) };
}

/** Which session each terminal's client came from: the client stays the same process from one session to the next. */
class CameFrom {
  /** @param {string} dir @param {number} client its process */
  constructor(dir, client) { this.dir = path.join(dir, 'switch'); this.file = path.join(this.dir, String(client)); }

  /** @returns {string|null} */
  get() { try { return fs.readFileSync(this.file, 'utf8').trim() || null; } catch { return null; } }

  /** @param {string} id */
  set(id) {
    try {
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      for (const pid of fs.readdirSync(this.dir)) { try { process.kill(Number(pid), 0); } catch { fs.rmSync(path.join(this.dir, pid), { force: true }); } }
      fs.writeFileSync(this.file, id, { mode: 0o600 });
    } catch { /* the list is in its usual order then */ }
  }
}

class Switcher {
  /** @param {{ctx: any, sock: string, next: string, client?: number}} o */
  constructor({ ctx, sock, next, client = process.ppid }) {
    this.ctx = ctx;
    this.next = next;
    this.here = path.basename(path.dirname(sock));
    this.came = new CameFrom(ctx.paths.runtimeDir, client);
    /** @type {Session[]} */ this.all = [];
    /** What was last said, by session, read once. @type {Map<string, string>} */ this.lines = new Map();
    this.from = ctx.env.NMUX_SESSION || '';
    this.find = '';
    /** @type {string|null} */ this.sel = null;
    this.note = '';
    this.reading = true;
    this.over = false;
    /** @type {(number|null)[]} */ this.at = [];
    /** @type {string[]} */ this.drawn = [];
    this.input = { inPaste: false };
    /** @type {(code: number) => void} */ this.finish = () => {};
  }

  /** The other sessions that run, by name where one is looked for. @returns {Item[]} */
  items() {
    const back = this.came.get();
    const what = this.find.trim().toLowerCase();
    const list = this.all.filter((s) => s.id !== this.here && s.live && !s.ended && (!what || s.name.toLowerCase().includes(what)));
    list.sort((a, b) => Number(b.id === back) - Number(a.id === back));      // the rest stay as they came
    return list.map((s) => ({ s, line: this.lines.get(s.id) || '' }));
  }

  draw() {
    if (this.over) return;
    const { out, env } = this.ctx;
    const [cols, rows] = [out.columns || 80, out.rows || 24];
    const items = this.items();
    const sel = Math.max(0, items.findIndex((it) => it.s.id === this.sel));
    const page = switchPage({ cols, rows, items, sel, find: this.find, from: this.from, note: this.note, reading: this.reading, truecolor: /^(?:truecolor|24bit)$/i.test(env.COLORTERM || ''), now: Date.now() });
    this.at = page.at;
    out.write(page.rows.map((r, i) => (this.drawn[i] === r ? '' : `\x1b[${i + 1};1H\x1b[2K${r}`)).join(''));
    this.drawn = page.rows;
  }

  async read() {
    this.all = await sdk.sessions({ env: this.ctx.env }).catch(() => this.all);
    this.reading = false;
    const here = this.all.find((s) => s.id === this.here);
    if (here) this.from = here.name;
    this.draw();
    // what was said last is in files, some of them large: one after another, once the list is there
    for (const { s } of this.items()) {
      if (this.over) return;
      if (this.lines.has(s.id)) continue;
      const said = sdk.lastSaid(s, { env: this.ctx.env });
      this.lines.set(s.id, said ? `${said.kind === 'prompt' ? 'You: ' : ''}${said.text.replace(/\s+/g, ' ').trim()}` : '');
      this.draw();
      await new Promise((r) => { setImmediate(r); });
    }
  }

  /** @param {number} by */
  move(by) {
    const items = this.items();
    if (!items.length) return;
    const n = Math.max(0, items.findIndex((it) => it.s.id === this.sel));
    this.sel = items[(n + by + items.length) % items.length].s.id;
    this.note = '';
    this.draw();
  }

  /** @param {number} n */
  async go(n) {
    const it = this.items()[n];
    if (!it || this.over || this.going) return;
    this.sel = it.s.id;
    if (it.s.setup) { this.note = `${it.s.name} shows a setup screen: ccs a ${it.s.name} --allow-setup`; this.draw(); return; }
    this.going = true;
    this.note = `Going to ${it.s.name}…`;
    this.draw();
    const plan = await attachPlan(this.ctx, it.s.id).catch(() => null);
    this.going = false;
    if (!plan || !this.next) { this.note = `Could not go on in ${it.s.name}: detach, then ccs a ${it.s.name}`; this.draw(); return; }
    fs.writeFileSync(this.next, JSON.stringify(plan), { mode: 0o600 });
    this.came.set(this.here);
    this.finish(0);
  }

  /** @param {string} s */
  typed(s) {
    // the key that opened this goes on through the list, as one that goes through windows does
    if (s === '\x1bs' || s === 'ß') return this.move(1);
    for (const i of sdk.ui.parseInput(s, this.input)) {
      if (this.over) return undefined;
      if ('mouse' in i) this.mouse(i.mouse);
      else if ('key' in i) this.key(i.key);
      else if (!this.find && /^[1-9]$/.test(i.text)) void this.go(Number(i.text) - 1);
      else { this.find += i.text.replace(/[\r\n\t]/g, ''); this.sel = null; this.note = ''; this.draw(); }
    }
    return undefined;
  }

  /** @param {string} key */
  key(key) {
    if (key === 'escape' && this.find) { this.find = ''; this.sel = null; return this.draw(); }
    if (key === 'escape' || key === 'cancel') return this.finish(0);
    if (key === 'enter') return void this.go(Math.max(0, this.items().findIndex((it) => it.s.id === this.sel)));
    if (key === 'up' || key === 'back-tab') return this.move(-1);
    if (key === 'down' || key === 'tab') return this.move(1);
    if (key === 'backspace' && this.find) { this.find = [...this.find].slice(0, -1).join(''); this.sel = null; return this.draw(); }
    return undefined;
  }

  /** @param {{b: number, y: number, up: boolean}} m */
  mouse({ b, y, up }) {
    if (b === 64 || b === 65) return this.move(b === 64 ? -1 : 1);
    const n = this.at[y - 1];
    if (n === null || n === undefined) return undefined;
    if (b === 0 && up) return void this.go(n);
    const it = this.items()[n];
    if (it && it.s.id !== this.sel && !this.going) { this.sel = it.s.id; this.note = ''; this.draw(); }
    return undefined;
  }

  /** @returns {Promise<number>} */
  async run() {
    const { stdin, out } = this.ctx;
    const done = new Promise((resolve) => { this.finish = (code) => { this.over = true; resolve(code); }; });
    const decoder = new StringDecoder('utf8');
    const onData = (/** @type {Buffer} */ b) => this.typed(decoder.write(b));
    const onSize = () => { this.drawn = []; out.write(`${OFF}\x1b[2J`); this.draw(); };
    stdin.setRawMode(true);
    stdin.on('data', onData);
    stdin.resume();
    out.on('resize', onSize);
    for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => this.finish(1));
    out.write(ENTER);
    this.draw();
    void this.read();
    const timer = setInterval(() => void this.read(), LIST_MS);
    try { return /** @type {number} */ (await done); } finally {
      clearInterval(timer);
      stdin.off('data', onData);
      out.off('resize', onSize);
      out.write(LEAVE);
      try { stdin.setRawMode(false); } catch { /* it has gone */ }
      stdin.pause();
    }
  }
}

/** @param {any} ctx @returns {Promise<number>} */
async function runSwitch(ctx) {
  const { NMUX_SOCK: sock, NMUX_NEXT: next } = ctx.env;
  if (!sock || !next || !ctx.stdin.isTTY || !ctx.out.isTTY) {
    ctx.err.write('ccs: __switch is run by an attached terminal, from its key or its button\n');
    return 2;
  }
  return new Switcher({ ctx, sock, next }).run();
}

module.exports = { runSwitch, switchPage, Switcher, CameFrom };
