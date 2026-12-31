'use strict';
// @ts-check
/**
 * `ccs phone`: the pages of pages.js on the terminal, kept up to date, and what a tap, a gesture or a key does. Termius sends a tap as
 * a click, a swipe as the wheel, holding and dragging as the arrows, and a double tap as Tab; sideways swipes and long presses are
 * its own. In a terminal that sends no clicks everything has a key all the same: the arrows and Tab go from one thing to the next,
 * Enter does it, Esc goes back, digits answer, and typing looks for a session or a file, or writes a message. It is no terminal of
 * the session's: it asks the session what is on its screen, so the session keeps the size your desk gave it, on the page that shows
 * that screen too, where every key goes to the agent.
 */
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const sdk = require('../../../src/addon/sdk.js');
const P = require('./pages.js');
const { lookFor, held, lit, textOf, changeOf, touched, width } = require('./look.js');
const { Files, Reading, readText, changesBody, inFolder, short, size, MARKDOWN } = require('./files.js');
const { screenRows } = require('./screen.js');
const { Talk, brief, codeIn, sayable, translatable } = require('./talk.js');

const { parseInput, Draft } = sdk.ui;
const ENTER = '\x1b[?1049h\x1b[?2004h\x1b[?1000h\x1b[?1006h';
/** Asks the terminal its background, its name, whether it shows what state its programs are in, and, last, what every one answers. */
const ASK = '\x1b]11;?\x1b\\\x1b[>0q\x1b]7501;?\x1b\\\x1b[c';
const LEAVE = '\x1b[?1006l\x1b[?1000l\x1b[?2004l\x1b[0m\x1b[?25h\x1b[?1049l';
const LABEL = { label: 'phone' };
/** How often the list is read again, and from a session; a session looked at; its conversation, its screen, and an open file read. */
const EVERY = { list: 2000, others: 5000, look: 1000, talk: 400, screen: 700, file: 1500 };
const NOTE_MS = 6000;
/** The least time between two pages drawn, while they come fast, as in a swipe. */
const FRAME_MS = 40;
/** How long something has to have been there to be tapped: a button that has just come under a finger was not what it was for. */
const THERE_MS = 600;
/** So long after a tap that has another button come where it was, one more in the same place is not for that button. */
const SPOT_MS = 1200;
/** The time to undo what a single tap sends, in steps that are shown. */
const UNDO = { steps: 3, ms: 900 };
/** What the gestures and keys do, for the page that says so. @type {[string, string][]} */
const GESTURES = [['Swipe', 'scroll'], ['Tap a message', 'copy or quote it, or see the original'], ['Double tap', 'translate what you wrote, or else the page'], ['Tap Use', 'put the grey suggestion in the box'],
  ['esc', 'back'], ['/', 'commands'], ['^C, twice', 'stop the agent'], ['^Z', 'leave ccs; your sessions go on']];
/** How much of the agent's screen and what scrolled off it can be scrolled through. */
const SCREEN_ROWS = 150;
/** The most a terminal is given for its clipboard. */
const COPY_MOST = 200 * 1024;
const REPLIES = ['Continue', 'Run the tests', 'Commit it'];
const HAN = /\p{Script=Han}/u;
/** What is offered to say to a question that ends an answer, when the agent suggests nothing. */
const YES = 'Yes, go ahead.';
/** What the dot of something at work goes through, how fast, and for how long after you did something: a phone's radio is not to be kept awake. */
const TURNS = { signs: ['●', '●', '•', '·', '•'], ms: 300, idle: 20000 };
/** What is not done at once shows that it was tapped. */
const SLOW = /^(?:short|cmd|mode|stop|reply|answer|refuse|send|typed|create|start|halt|nudge|copy|copyfile|copypath|code|terminal|screen|restart|kill|remove)(?::|$)/;
const PRESSED_MS = 140;
/** After so long with nothing written what comes is of another turn. */
const IDLE_MS = 30 * 60000;
/** How long after the connection was lost it goes on where it was. */
const AGAIN_MS = 60 * 60000;
/** One of these is at the foot of the list, the first few times. */
const TIPS = ['Double tap: translate', 'Tap a message to copy or quote it', 'Tap the name in a conversation to switch'];
/** So long a key that has to be pressed twice is waited for. */
const TWICE_MS = 4000;
/** Terminals that draw a Nerd Font's icons whatever font they are set to. */
const HAS_ICONS = /ghostty|wezterm|kitty|termius/i;
/** Terminals of phones, where Tab is a double tap from the start. */
const TOUCHED = /^(?:libghostty|termius)\b/i;

/** @typedef {import('../../../src/addon/sdk').Session} Session */
/** @typedef {import('../../../src/addon/sdk').Question} Question */
/** @typedef {{mode: 'text'|'source'|'changes', scroll: number, text: string|null, bytes: number, whole: boolean, at: number, error: string, zh: boolean, bare: boolean,
 *             body: (import('./files').Body & {wanted?: any})|null, key: string, heads: {words: string, level: number, row: number}[]}} Shown
 *           an open file; `zh`: it is read in Chinese; `bare`: with nothing at its foot */
/** @typedef {{s: Session, conv: sdk.Conversation, talk: Talk, files: Files, up: number, was: number, news: number, question: Question|null, busy: boolean, mode: string|null,
 *             tab: string, from: string, opened: string[], shown: Map<string, Shown>, dir: any, find: Draft, hits: string[]|null, fileScroll: number, fileSel: string|null,
 *             sheet: string|null, sheetScroll: number, typed: Draft|null, screen: string|null, line: string, ran: boolean, menu: boolean, rest: number, brought: boolean, anew: boolean, hint: string|null, pillsFrom: number, pillsNext: number, promptAt: number, lastAt: number, read: boolean, turned?: boolean, free?: boolean, suggested?: string|null, turned?: {zh: string, en: string}}} Open
 *           `tab`: chat, files, or a file's path, which was opened `from` one of these; `up`: how far it is scrolled up, `was` before the end was gone to, and `news`: what
 *           has been said since; `turned`: what is written, as it was and in English; `free`: the agent waits for what you say; `suggested`: what the agent suggests to say next; `typed`: what a command is looked for with; `screen`: what is on the agent's, while that is shown, `line` what was
 *           typed there, `ran` a command, which brought a `menu`, and `rest` how often its input was seen empty since; `brought`: a command
 *           sent from the conversation led there, and nothing was pressed there yet; `anew`: another conversation is to begin */

/** The first line of a text, as a list shows it: without what lays it out. @param {string} s */
const oneLine = (s) => (s.split('\n').find((l) => l.trim() && !/^\s*(?:```|\|?[-:| ]+\|?$)/.test(l)) || '').replace(/^[\s#>*-]+|[*`_]{1,3}(?=\S)|(?<=\S)[*`_]{1,3}/g, '').trim();

/**
 * What scrolls the rows that are still there to where they are now, and tells `drawn` so: the terminal has them already, and a
 * swipe is then a row or two to send, not the page. Nothing when it would save little.
 * @param {string[]} drawn @param {string[]} next @returns {string}
 */
function moved(drawn, next) {
  if (drawn.length !== next.length) return '';
  let best = { by: 0, from: 0, to: 0, gain: 3 };
  for (let by = -20; by <= 20; by++) {
    if (!by) continue;
    for (let i = 0; i < next.length;) {
      let k = i;
      let gain = 0;
      while (k < next.length && k + by >= 0 && k + by < next.length && next[k] === drawn[k + by]) { if (next[k] !== drawn[k]) gain++; k++; }
      if (gain > best.gain) best = { by, from: i, to: k - 1, gain };
      i = Math.max(k, i + 1);
    }
  }
  const { by, from, to } = best;
  if (!by) return '';
  // the region has where they were and where they go
  const top = Math.min(from, from + by);
  const bottom = Math.max(to, to + by);
  const part = drawn.slice(top, bottom + 1);
  const empty = Array.from({ length: Math.abs(by) }, () => '');
  drawn.splice(top, part.length, ...(by > 0 ? [...part.slice(by), ...empty] : [...empty, ...part.slice(0, by)]));
  return `\x1b[0m\x1b[${top + 1};${bottom + 1}r\x1b[${Math.abs(by)}${by > 0 ? 'S' : 'T'}\x1b[r`;
}

class App {
  /** @param {{inp: any, out: any, env: Record<string, string|undefined>, section?: any}} io `section`: the add-on's configuration */
  constructor({ inp, out, env, section = {} }) {
    this.inp = inp;
    this.out = out;
    this.env = env;
    this.section = section;
    this.look = lookFor(null, section.icons === true);
    /** What was said of the terminal. @type {{bg: [number, number, number]|null, name: string}} */ this.term = { bg: null, name: '' };
    this.zh = false;
    /** @type {Session[]} */ this.all = [];
    /** @type {Map<string, P.Item>} */ this.items = new Map();
    /** @type {Record<string, string>|null} the last thing you have seen in each session */ this.seen = null;
    /** @type {'sessions'|'search'|'create'} */ this.page = 'sessions';
    /** @type {string|null} */ this.sel = null;
    this.scroll = 0;
    this.stopped = false;
    /** Which sessions the list has. */ this.only = 'all';
    this.help = false;
    this.find = new Draft();
    /** @type {{said: P.Item[], looking: boolean, token: object}} */ this.search = { said: [], looking: false, token: {} };
    /** @type {any} */ this.form = null;
    /** @type {Open|null} */ this.open = null;
    /** @type {Map<string, Draft>} */ this.drafts = new Map();
    /** @type {string|null} */ this.focus = null;
    /** @type {string|null} what is done at a second tap */ this.sure = null;
    this.note = '';
    /** What a tap has sent and can still be undone. @type {{words: string, left: number, go: () => Promise<unknown>}|null} */ this.pending = null;
    /** @type {{original?: boolean, visits?: Record<string, number>, runs?: number, drafts?: Record<string, string>, last?: {id: string, at: number}|null}} what is kept from one time to
     *  the next: `original`, whether answers are read as they were written, once that was chosen; `visits`, when you were in each session here; `drafts`, what is written and not sent; `last`, the session that was open when the connection was lost */ this.prefs = {};
    /** What was tapped and is being done. @type {string|null} */ this.pressed = null;
    this.listed = false;
    this.turn = 0;
    /** @type {P.Item[]} the sessions there are to switch to, while they are shown */ this.others = [];
    /** What has been put in Chinese, and what is being. @type {Map<string, string>} */ this.known = new Map();
    /** What you wrote in Chinese, in English. @type {Map<string, {en: string, error: string, asked: Promise<string>}>} */ this.inEnglish = new Map();
    /** @type {Set<string>} */ this.asked = new Set();
    /** @type {ReturnType<typeof sdk.translator>|null} */ this.translator = null;
    /** The terminal sends taps, so that Tab is a double one. */ this.touch = false;
    this.paste = { inPaste: false };
    /** The start of a terminal's answer that has not all come. */ this.half = '';
    /** @type {string|null} what the terminal was last told of the sessions, null while it has not said that it shows that */ this.told = null;
    /** @type {string[]} */ this.drawn = [];
    /** The rows that were drawn, by what was sent for them. @type {Map<string, import('./look').Row>} */ this.rowsDrawn = new Map();
    this.drawnAt = 0;
    /** Pages that something other than you changed, with when: what was there before. @type {{rows: import('./look').Row[], until: number}[]} */ this.gone = [];
    this.handAt = 0;
    /** When what the agent asks came up, and when it was told to stop. */ this.askedAt = 0;
    /** The last tap that had another button come where it was. */ this.tapped = { x: 0, y: 0, at: 0, act: '' };
    /** What a key was pressed for once. */ this.asking = { act: '', at: 0 };
    /** @type {P.Page & {places?: Map<string, [number, number]>}} */ this.view = { rows: [], cursor: null, maxScroll: 0 };
    /** @type {Record<string, ReturnType<typeof setTimeout>|undefined>} */ this.timers = {};
    /** @type {Record<string, object|null>} which run of each is the one that goes on */ this.runs = {};
    /** @type {Promise<void>|null} */ this.pressing = null;
    this.ready = false;
    this.lent = false;
    this.over = false;
    /** @type {(code: number) => void} */ this.finish = () => {};
  }

  size() { return { cols: Math.max(30, this.out.columns || 80), rows: Math.max(8, this.out.rows || 24) }; }

  draft() {
    const { id } = /** @type {Open} */ (this.open).s;
    if (!this.drafts.has(id)) this.drafts.set(id, new Draft((this.prefs.drafts || {})[id] || ''));
    return /** @type {Draft} */ (this.drafts.get(id));
  }

  // ---- the screen

  /** The page as it is now. @returns {P.Page} */
  compose() {
    const { cols, rows } = this.size();
    const { look, note } = this;
    const now = Date.now();
    const o = this.open;
    const pending = this.pending && { words: this.pending.words, left: this.pending.left };
    // a few words are over the page and move nothing; more have a place of their own
    const long = width(note) > cols - 8;
    if (!o) {
      let page;
      if (this.page === 'create') page = P.createPage({ cols, rows, look, ...this.form, note, now });
      else if (this.page === 'search') {
        const what = this.find.text().trim().toLowerCase();
        const names = [...this.items.values()].filter((it) => what && it.s.name.toLowerCase().includes(what)).sort((a, b) => b.at - a.at);
        page = P.searchPage({ cols, rows, look, find: this.find, names, said: this.search.said, looking: this.search.looking, sel: this.sel, scroll: this.scroll, now });
      } else {
        page = P.sessionsPage({ cols, rows, look, items: this.sorted(), host: os.hostname().split('.')[0], only: this.only, stopped: this.stopped, sel: this.sel,
          scroll: this.scroll, note: long ? note : '', pending, now, reading: !this.listed, tip: (this.prefs.runs || 0) <= TIPS.length ? TIPS[Math.max(0, (this.prefs.runs || 1) - 1) % TIPS.length] : '' });
      }
      if (note && !long && this.page !== 'create') page = P.toastOn(page, note, look);
      return this.help ? this.helpOver(page) : page;
    }
    const working = o.s.state === 'working';
    const zh = this.zh ? this.inChinese() : null;
    const v = { cols, rows, look, s: o.s, note: long ? note : '', files: o.files.list(true).length, zh };
    let page;
    if (o.screen !== null) page = P.screenPage({ ...v, screen: screenRows(o.screen, cols, look), up: o.up });
    else if (o.tab === 'files') {
      page = P.filesPage({ ...v, opened: o.opened, changed: o.files.list(true), read: o.files.list(false), cwd: o.s.cwd, dir: o.dir, find: o.find, hits: o.hits, sel: o.fileSel, scroll: o.fileScroll });
    } else if (o.tab !== 'chat') {
      const f = this.shown(o.tab);
      const { room = rows } = this.view;
      const most = f.body ? Math.max(0, f.body.length - room) : 0;
      const part = most > 0 ? `${Math.round((Math.min(f.scroll, most) / most) * 100)}%` : '';
      page = P.filePage({ ...v, path: o.tab, body: f.body, error: f.error, part, others: o.opened.length - 1, scroll: f.scroll, bare: f.bare, busy: f.zh && this.asked.size > 0, pills: this.filePills(f) });
    } else {
      const waiting = this.all.find((s) => s.state === 'needs' && s.id !== o.s.id);
      const agent = o.s.agent === 'codex' ? 'Codex' : 'Claude';
      page = P.talkPage({ ...v, talk: o.talk.rows(cols, look, { zh, clock: this.clock }), ghost: this.suggestion(), up: o.up, news: o.news, draft: this.draft(), question: o.question, busy: o.busy, reading: !o.read, thinking: working && o.read && !o.up && !o.talk.busy(), pills: this.chatPills(), from: o.pillsFrom,
        hint: o.s.state === 'starting' ? 'It is starting…' : o.hint || (working ? `Message ${agent} while it works` : `Message ${agent}`), waiting: waiting && !o.question ? waiting.name : null, pending });
      o.pillsNext = page.shown || 0;
    }
    if (note && !long) page = P.toastOn(page, note, look);
    return this.help ? this.helpOver(page) : o.sheet ? this.sheetOver(page, o) : page;
  }

  /** For how long a session has worked, or has not. @param {Open} o */
  since(o) {
    const from = o.s.state === 'working' ? o.promptAt : o.lastAt;
    return !from || o.s.state === 'starting' || Date.now() - from < 60000 ? '' : P.age(Date.now() - from);
  }

  /** How a time is said in a conversation. */
  clock = (/** @type {number} */ ms) => sdk.clock(ms, this.env);

  /** @param {string} text @returns {Promise<string>} */
  toEnglish(text) {
    const known = this.inEnglish.get(text);
    if (known && !known.error) return known.asked;
    if (!this.translator) this.translator = sdk.translator({ env: this.env });
    /** @type {{en: string, error: string, asked: Promise<string>}} */ const it = { en: '', error: '', asked: Promise.resolve('') };
    it.asked = this.translator.translate(text, 'en').then((en) => { it.en = en.trim(); this.keepChinese(it.en, text); this.draw(); return it.en; },
      (e) => { it.error = e.message || String(e); this.draw(); throw e; });
    if (this.inEnglish.size > 40) this.inEnglish.clear();
    this.inEnglish.set(text, it);
    return it.asked;
  }

  /** What is written, when it is in Chinese, in English in its place, and as it was at another double tap. What is in the box is what goes out, always.
   *  @returns {boolean} whether there was something to turn */
  turnDraft() {
    const o = this.open;
    if (!o || !this.zh || o.question || o.busy) return false;
    const text = this.draft().text();
    if (o.turned && text === o.turned.en) { this.drafts.set(o.s.id, new Draft(o.turned.zh)); this.draw(); return true; }
    if (!HAN.test(text)) return false;
    this.say('In English…');
    this.toEnglish(text.trim()).then((en) => {
      if (this.open !== o || this.draft().text() !== text) return;           // you went on writing
      o.turned = { zh: text, en };
      this.drafts.set(o.s.id, new Draft(en));
      this.note = '';
      this.draw();
    }, (e) => this.say(`Not translated: ${e.message}`));
    return true;
  }

  /** What the agent suggests to say next, for an empty box, '' when it suggests nothing. */
  suggestion() {
    const o = this.open;
    if (!o || o.hint || o.question || this.draft().text() || o.busy) return '';
    return o.suggested || (o.free && o.talk.asksYes() ? YES : '');
  }

  /** Puts it in the box, to be changed or sent: only a tap on its button does. */
  takeSuggestion() {
    const it = this.suggestion();
    if (!it || !this.open) return;
    this.drafts.set(this.open.s.id, new Draft(it));
    this.draw();
  }

  /** @param {P.Page} page */
  helpOver(page) {
    const { cols, rows } = this.size();
    return P.listPage(page, { cols, rows, look: this.look, title: 'Gestures and keys', list: GESTURES.map(([words, beside]) => ({ words, beside })), scroll: this.open ? this.open.sheetScroll : 0 });
  }

  /** @param {P.Page} page @param {Open} o @returns {P.Page} */
  sheetOver(page, o) {
    const { cols, rows } = this.size();
    const { look } = this;
    if (o.sheet === 'contents') {
      const { heads, scroll } = this.shown(o.tab);
      const here = heads.reduce((n, h, k) => (h.row <= scroll + 2 ? k : n), 0);
      return P.listPage(page, { cols, rows, look, title: 'Contents', scroll: o.sheetScroll,
        list: heads.map((h, k) => ({ words: `${'  '.repeat(Math.max(0, h.level - 1))}${h.words}`, fg: k === here ? 'teal' : h.level < 3 ? 'white' : 'text', act: `goto:${h.row}` })) });
    }
    if (o.sheet === 'switch') return P.switchPage(page, { cols, rows, look, items: this.others, now: Date.now() });
    if (o.sheet === 'file') return P.tilesPage(page, { cols, look, title: path.basename(o.tab), sub: short(path.dirname(o.tab), o.s.cwd), list: this.fileList() });
    if (o.sheet === 'menu') return P.tilesPage(page, { cols, look, title: o.s.name, sub: `${P.doing(o.s, this.since(o))} · ${short(o.s.cwd || '', null)}`, list: this.menuList() });
    return P.tilesPage(page, { cols, look, title: 'Commands', list: this.commandList(), find: o.typed || new Draft() });
  }

  /** Draws the page, now or, when one was drawn just before, once for all that comes until its time. */
  draw() {
    if (this.lent || this.over || !this.ready || this.timers.frame) return;
    const wait = this.drawnAt + FRAME_MS - Date.now();
    if (wait <= 0) this.paint();
    else this.timers.frame = setTimeout(() => { this.timers.frame = undefined; this.paint(); }, wait);
  }

  /** The page as it is now, which a tap and a scroll go by. */
  settle() {
    const page = this.compose();
    this.view = page;
    this.keepScroll(page.maxScroll);
    return page;
  }

  paint() {
    if (this.lent || this.over || !this.ready) return;
    this.drawnAt = Date.now();
    const { rows: before } = this.view;
    const page = this.settle();
    this.gone = this.gone.filter((g) => g.until > this.drawnAt - THERE_MS);
    if (before.length && this.drawnAt - this.handAt > 100) this.gone.push({ rows: before, until: this.drawnAt });
    const on = this.pressed || this.focus;
    const rows = on ? page.rows.map((r) => (this.pressed ? held : lit)(r, on, this.look)) : page.rows;
    // only the rows that changed, and all at once where the terminal can: a phone's line is slow
    const texts = rows.map(textOf);
    let s = moved(this.drawn, texts);
    texts.forEach((t, i) => {
      if (this.drawn[i] === t) return;
      const was = this.rowsDrawn.get(this.drawn[i]);
      s += was ? changeOf(was, rows[i], i) : `\x1b[${i + 1};1H${t}`;
    });
    this.drawn = texts;
    this.rowsDrawn = new Map(texts.map((t, i) => [t, rows[i]]));
    this.out.write(`\x1b[?2026h\x1b[?25l${s}${page.cursor && !this.focus ? `\x1b[${page.cursor.y + 1};${page.cursor.x + 1}H\x1b[?25h` : ''}\x1b[?2026l`);
    this.wantChinese();
    this.turnSign();
  }

  /** While something is at work and you are there, its sign turns. */
  turnSign() {
    if (this.timers.turn || Date.now() - this.handAt > TURNS.idle) return;
    const o = this.open;
    if (!(o ? o.s.state === 'working' || o.s.state === 'starting' : this.page === 'sessions' && [...this.items.values()].some((it) => it.kind === 'working'))) return;
    this.timers.turn = setTimeout(() => {
      this.timers.turn = undefined;
      this.turn += 1;
      this.look.i.spin = TURNS.signs[this.turn % TURNS.signs.length];
      const hand = this.handAt;
      this.handAt = Date.now();   // only its sign changes: nothing comes under a finger by it
      this.paint();
      this.handAt = hand;
    }, TURNS.ms);
  }

  /** Which scroll is the page's. @param {(n: number) => number} f */
  setScroll(f) {
    const o = this.open;
    if (o && (o.sheet || this.help)) o.sheetScroll = f(o.sheetScroll);
    else if (!o) this.scroll = f(this.scroll);
    else if (o.screen !== null || o.tab === 'chat') { o.up = f(o.up); if (!o.up) o.news = 0; }
    else if (o.tab === 'files') o.fileScroll = f(o.fileScroll);
    else { const v = this.shown(o.tab); v.scroll = f(v.scroll); }
  }

  /** @param {number} most */
  keepScroll(most) { this.setScroll((n) => Math.max(0, Math.min(most, n))); }

  /** Tells the terminal, one that shows it, who is waiting or at work: Termius has it beside the connection's name. */
  tell() {
    if (this.told === null || this.lent) return;
    const all = this.open ? [this.open.s, ...this.all.filter((x) => this.open && x.id !== this.open.s.id)] : this.all;
    const s = all.find((x) => x.state === 'needs') || all.find((x) => x.state === 'working');
    const kind = s && s.state === 'needs' ? `:kind=${s.question ? 'question' : 'permission'}` : '';
    const title = s ? `:title=${Buffer.from(s.name).toString('base64')}` : '';
    const now = `state=${s ? (s.state === 'needs' ? 'blocked' : 'working') : 'idle'}${kind}:app=ccs${title}`;
    if (now === this.told) return;
    this.told = now;
    this.out.write(`\x1b]7501;${now}\x1b\\`);
  }

  /** @param {string} text */
  say(text) {
    this.note = text;
    clearTimeout(this.timers.note);
    if (text) this.timers.note = setTimeout(() => { this.note = ''; this.draw(); }, NOTE_MS);
    this.draw();
  }

  // ---- the list

  sorted() { return [...this.items.values()].sort((a, b) => b.at - a.at || a.s.name.localeCompare(b.s.name)); }

  /** @param {Session} s @param {Question|null} [asks] @returns {P.Item} */
  itemOf(s, asks) {
    const said = sdk.lastSaid(s, { env: this.env });
    const seen = this.seen || {};
    if (said && !(s.id in seen)) seen[s.id] = said.key;   // a list seen for the first time is not all news
    const kind = P.groupOf(/** @type {any} */ ({ s }));
    let line = said ? (said.kind === 'tool' ? brief(said.text).replace(/^(\w+) (?:~?\/\S*\/)([^/\s]+)$/, '$1 $2') : oneLine(said.text)) : 'Nothing has been said yet';
    if (said && said.kind === 'prompt') line = `You: ${line}`;
    if (s.state === 'needs') line = asks ? asks.question : s.question ? 'It has a question' : 'It asks for your permission';
    else if (s.state === 'trouble') line = s.text;
    else if (s.state === 'starting') line = 'Starting…';
    const fresh = !!said && said.kind === 'text' && kind === 'recent' && seen[s.id] !== said.key;
    return { s, line, kind, at: said ? said.at : s.usedAtMs, fresh, asks: s.state === 'needs' ? asks : null };
  }

  /** The last thing in a session has been seen. @param {Session} s */
  see(s) {
    const said = sdk.lastSaid(s, { env: this.env });
    if (!this.seen || !said || this.seen[s.id] === said.key) return;
    this.seen[s.id] = said.key;
    this.keepSeen();
  }

  seenFile() { return path.join(sdk.stateDir('phone', this.env), 'seen.json'); }

  keepSeen() { try { fs.writeFileSync(this.seenFile(), JSON.stringify(this.seen), { mode: 0o600 }); } catch { /* it is news again next time */ } }

  async readList() {
    if (!this.seen) {
      let seen = {};
      try { seen = JSON.parse(fs.readFileSync(this.seenFile(), 'utf8')); } catch { /* the first time */ }
      this.seen = seen && typeof seen === 'object' && !Array.isArray(seen) ? seen : {};
    }
    const all = await sdk.sessions({ env: this.env });
    this.listed = true;
    if (this.lent) return;
    /** @type {Map<string, Question>} */ const asks = new Map();
    await Promise.all(all.filter((s) => s.state === 'needs' || (s.state === 'working' && !sdk.saysItWaits(s))).map(async (s) => {
      const q = await sdk.question(s, LABEL).catch(() => null);
      if (q) { asks.set(s.id, q); s.state = 'needs'; }
    }));
    const known = Object.keys(this.seen).length;
    this.all = all;
    if (!this.open) this.items = new Map(all.map((s) => [s.id, this.itemOf(s, asks.get(s.id))]));
    if (Object.keys(this.seen).length !== known) this.keepSeen();
    this.tell();
    this.draw();
  }

  /** What was said in any conversation is looked for once typing rests, one session after another. */
  look4() {
    clearTimeout(this.timers.search);
    const token = {};
    const what = this.find.text().trim();
    this.search = { said: [], looking: what.length > 1, token };
    if (what.length < 2) return;
    this.timers.search = setTimeout(async () => {
      for (const it of this.sorted()) {
        const hit = sdk.lastSaying(it.s, what, { env: this.env });
        await new Promise((r) => setImmediate(r));   // a key typed meanwhile comes first
        if (this.over || this.search.token !== token) return;
        if (hit && this.search.said.length < 30) { this.search.said.push({ ...it, line: hit.text.replace(/[*`|#]+/g, ' ').replace(/ {2,}/g, ' '), at: hit.at, fresh: false, kind: 'recent' }); this.draw(); }
      }
      this.search.looking = false;
      this.draw();
    }, 400);
  }

  // ---- what is read, again and again

  /**
   * Does `what` now, and again `ms` after it is done.
   * @param {string} name @param {number} ms @param {() => Promise<void>|void} what
   */
  every(name, ms, what) {
    const token = {};
    this.runs[name] = token;
    const turn = async () => {
      try { await what(); } catch { /* the session went away, or is being replaced: the next turn says */ }
      if (this.over || this.runs[name] !== token) return;
      this.timers[name] = setTimeout(turn, ms);
    };
    clearTimeout(this.timers[name]);
    return turn();
  }

  /** @param {string} name */
  stop(name) {
    clearTimeout(this.timers[name]);
    this.runs[name] = null;
  }

  async readSession() {
    const o = this.open;
    if (!o || this.lent) return;
    this.keepDraft();
    const s = await sdk.look(o.s, { env: this.env });
    // Claude says when it waits for an answer; an agent that does not is asked for what is on its screen
    const asks = s && s.live && !s.ended && (s.state === 'needs' || s.state === 'running' || !sdk.saysItWaits(s));
    const q = asks ? await sdk.question(s, LABEL).catch(() => null) : null;
    const free = s && s.live && !s.ended && !q && s.state !== 'working';
    const suggested = !free ? null : this.draft().text() ? o.suggested : await sdk.suggestionOf(s, LABEL).catch(() => null);
    const mode = s && s.live && !q ? await sdk.modeOf(s, LABEL).catch(() => null) : o.mode;
    if (this.open !== o) return;
    if (!s) { this.home(); this.say(`${o.s.name} is not there any more`); return; }
    if (JSON.stringify(q) !== JSON.stringify(o.question)) { this.focus = null; this.askedAt = Date.now(); }
    if (o.s.state === 'working' && s.state !== 'working') o.talk.settle();
    o.s = q && s.state !== 'needs' ? { ...s, state: 'needs' } : s;
    o.question = q;
    o.mode = mode;
    o.free = !!free;
    o.suggested = suggested;
    if (s.ended && o.screen !== null) { this.stop('screen'); o.screen = null; o.up = 0; }   // it has none any more
    if (this.asksLate(o)) this.leaveScreen(o);
    this.tell();
    this.draw();
  }

  async readScreen() {
    const o = this.open;
    if (!o || this.lent || o.screen === null) return;
    const text = await sdk.screen(o.s, SCREEN_ROWS, LABEL);
    if (this.open !== o || o.screen === null) return;
    if (this.menuDone(o, text)) { this.leaveScreen(o); return; }
    if (o.screen === text) return;
    o.screen = text;
    this.draw();
  }

  readTalk() {
    const o = this.open;
    if (!o || this.lent) return;
    const before = o.conv.id;
    const { anew, events, files } = o.conv.read(o.s.sessionId);
    const first = !o.read;
    o.read = true;
    if (!first && !anew && !events.length && !files.length) return;
    if (anew) { o.talk.clear(); o.files.clear(); o.promptAt = 0; o.lastAt = 0; }
    if (anew && !first && before && o.screen !== null) this.leaveScreen(o);   // another conversation has begun there
    this.keepPlace(o, () => o.talk.take(events));
    o.files.take(files, o.s.cwd);
    o.files.name(o.talk.named());
    for (const e of events) {
      // a turn begins with what you say, or with whatever else has the agent begin again after its last one
      if (e.kind === 'prompt' || o.turned || e.at - o.lastAt > IDLE_MS) o.promptAt = e.at;
      o.turned = e.kind === 'turn_end';
      o.lastAt = Math.max(o.lastAt, e.at);
    }
    if (o.up) o.news += events.filter((e) => e.kind === 'text').length;
    if (first) this.toNews(o);
    if (o.tab === 'chat') this.see(o.s);
    this.draw();
  }

  /** A conversation with something new opens where that begins, not at its end: an answer is read from its first line. @param {Open} o */
  toNews(o) {
    if (!o.talk.firstNew()) return;
    this.settle();
    const { p } = /** @type {any} */ (o.talk.spans.find((x) => x.p === o.talk.firstNew()) || {});
    if (p) this.toRow(o, /** @type {any} */ (o.talk.spans.find((x) => x.p === p)).from - 2);
  }

  /** A row of the conversation is at the top of the page, or as far up as there is something below it. @param {Open} o @param {number} row */
  toRow(o, row) {
    // as the page itself counts, for there may be more on it than what was said
    o.up = 0;
    if (this.settle().maxScroll <= row) return;
    o.up = 1;                                     // further up the page has more room
    o.up = Math.max(0, this.settle().maxScroll - row);
  }

  /** Something in the conversation gets longer or shorter, as an answer does in Chinese: what is at the top of the page stays there,
   *  and of the piece that changed the same part of it. @param {Open} o @param {() => void} change */
  keepPlace(o, change) {
    if (o !== this.open || !o.up || o.tab !== 'chat' || o.screen !== null) { change(); return; }
    const { view } = this;                        // what is seen, and tapped, until the next is drawn
    const { sheet } = o;
    const { help } = this;
    Object.assign(o, { sheet: null });
    this.help = false;
    const top = this.settle().maxScroll - o.up;
    const was = o.talk.spans.find((x) => x.to > top);
    change();
    this.settle();
    const now = was && o.talk.spans.find((x) => x.p === was.p);
    if (was && now) {
      const into = top - was.from;
      const part = into > 0 ? (now.to - now.from) / Math.max(1, was.to - was.from) : 1;
      this.toRow(o, now.from + Math.round(into * part));
    }
    o.sheet = sheet;
    this.help = help;
    this.view = view;
  }

  // ---- going from page to page

  /** @param {Session} s */
  async show(s) {
    this.stop('list');
    if (this.open) { this.visit(this.open.s); this.keepDraft(); for (const name of ['look', 'talk', 'screen', 'file']) this.stop(name); }
    this.visit(s);
    const talk = new Talk(s.cwd);
    const known = this.seen && this.seen[s.id];
    const said = sdk.lastSaid(s, { env: this.env });
    if (known && said && said.key !== known) talk.seen = known;
    this.open = { s, conv: new sdk.Conversation(s, { env: this.env }), talk, files: new Files(), up: 0, was: 0, news: 0, question: null, busy: false,
      mode: sdk.hasMode(s) ? '' : null, tab: 'chat', from: 'files', opened: [], shown: new Map(), dir: null, find: new Draft(), hits: null, fileScroll: 0, fileSel: null, sheet: null, sheetScroll: 0,
      typed: null, screen: null, line: '', ran: false, menu: false, rest: 0, brought: false, anew: false, hint: null, pillsFrom: 0, pillsNext: 0, promptAt: 0, lastAt: 0, read: false };
    this.focus = null;
    this.sure = null;
    this.note = '';
    const o = this.open;
    this.paint();   // the page is there at once; a long conversation takes a moment to read
    void this.every('look', EVERY.look, () => this.readSession());
    setTimeout(() => { if (this.open === o && !this.over) void this.every('talk', EVERY.talk, () => this.readTalk()); }, 20);
    void this.every('others', EVERY.others, () => this.readList());
  }

  /** The sessions you were in last, at a desk or here, the last first, without the one that is open. @returns {Session[]} */
  lately() {
    const visits = this.prefs.visits || {};
    const here = this.open && this.open.s.id;
    const at = (/** @type {Session} */ s) => Math.max(visits[s.id] || 0, s.attached ? Date.now() : s.usedAtMs);
    return this.all.filter((s) => s.id !== here && !s.ended).sort((a, b) => at(b) - at(a) || a.name.localeCompare(b.name));
  }

  /** What is written and not sent is kept, for when the connection is lost. */
  keepDraft() {
    if (!this.open) return;
    const { id } = this.open.s;
    const text = this.draft().text();
    if ((this.prefs.drafts || {})[id] === (text || undefined)) return;
    const drafts = { ...this.prefs.drafts, [id]: text };
    if (!text) delete drafts[id];
    this.prefs.drafts = drafts;
    this.keepPrefs();
  }

  /** What is kept is written down. */
  keepPrefs() { try { fs.writeFileSync(this.prefsFile(), JSON.stringify(this.prefs), { mode: 0o600 }); } catch { /* until it is left */ } }

  /** You are in a session, or were until now. @param {Session} s */
  visit(s) {
    const visits = Object.entries({ ...this.prefs.visits, [s.id]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, 50);
    this.prefs.visits = Object.fromEntries(visits);
    this.keepPrefs();
  }

  /** To the list. */
  home() {
    if (this.open) { this.sel = this.sel && this.open.s.id; this.see(this.open.s); this.visit(this.open.s); this.keepDraft(); }
    this.open = null;
    this.page = 'sessions';
    this.help = false;
    this.focus = null;
    this.sure = null;
    for (const name of ['look', 'talk', 'screen', 'file', 'others']) this.stop(name);
    for (const s of this.all) this.items.set(s.id, this.itemOf(s));
    this.draw();
    void this.every('list', EVERY.list, () => this.readList());
  }

  /** Back from where you are: what is over the page, the agent's screen, a folder, a file, the files, the conversation. */
  back() {
    const o = this.open;
    this.focus = null;
    this.sure = null;
    if (this.help) { this.help = false; if (o) o.sheetScroll = 0; return this.draw(); }
    if (!o) { if (this.page === 'sessions') this.only = 'all'; this.page = 'sessions'; this.scroll = 0; return this.draw(); }
    if (o.sheet) { o.sheet = null; o.typed = null; }
    else if (o.screen !== null) { this.stop('screen'); o.screen = null; o.up = 0; }
    else if (o.tab === 'files' && (o.hits || o.dir)) { o.hits = null; o.dir = null; o.find = new Draft(); o.fileScroll = 0; }
    else if (o.tab === 'files') o.tab = 'chat';
    else if (o.tab !== 'chat') return this.toTab(o.from === 'chat' ? 'chat' : 'files');
    else return this.home();
    return this.draw();
  }

  /** @param {string} tab */
  toTab(tab) {
    const o = this.open;
    if (!o) return;
    this.stop('file');
    this.focus = null;
    o.tab = tab;
    if (tab !== 'chat' && tab !== 'files') void this.every('file', EVERY.file, () => this.readFile(tab));
    this.draw();
  }

  /** The agent's screen. @param {boolean} [ran] for a menu, or what it asks there: with that done the conversation is back
   *  @param {boolean} [brought] nobody asked for it: it is for what a command may have put there */
  async showScreen(ran = false, brought = false) {
    const o = this.open;
    if (!o) return;
    const text = await sdk.screen(o.s, SCREEN_ROWS, LABEL);
    if (this.open !== o || (brought && o.question)) return;
    Object.assign(o, { screen: text, up: 0, sheet: null, typed: null, line: '', ran, menu: false, rest: 0, brought });
    this.draw();
    void this.every('screen', EVERY.screen, () => this.readScreen());
  }

  /** The conversation, in place of the agent's own screen. @param {Open} o */
  leaveScreen(o) {
    this.stop('screen');
    Object.assign(o, { screen: null, up: 0, ran: false, brought: false });
    this.draw();
  }

  /** Whether a command that led to the agent's screen asks something after all, which a tap answers in the conversation. @param {Open} o */
  asksLate(o) { return o.screen !== null && o.brought && !!o.question && !o.question.terminal; }

  /** Whether what was opened or run on the agent's screen is over: a menu was in place of its input, and that is empty again. What only prints
   *  something is there to be read. @param {Open} o @param {string} text */
  menuDone(o, text) {
    if (!o.ran) return false;
    const typed = sdk.typedOn(o.s, text);
    if (typed === null || (typed && !typed.startsWith('/'))) o.menu = true;
    o.rest = typed === '' ? o.rest + 1 : 0;
    return o.menu && o.rest > 1;                        // twice, for it may only be drawing
  }

  /** Presses keys in the agent, and shows what they did. @param {string} keys */
  press(keys) {
    const o = this.open;
    if (!o || !keys) return;
    o.up = 0;
    o.brought = false;
    const line = this.entered(o, keys);
    if (line !== null) Object.assign(o, { ran: sdk.isCommand(line), menu: false, rest: 0 });
    else if (!o.menu && /^[^\x00-\x1f\x7f]/.test(keys)) o.ran = false;         // something else is being written
    this.pressing = (this.pressing || Promise.resolve()).then(() => sdk.press(o.s, keys, LABEL))   // one after another, as they came
      .then(() => {
        if (line !== null && sdk.beginsAnew(o.s, line) && this.open === o && o.screen !== null) { this.leaveScreen(o); return this.anew(o); }
        setTimeout(() => { void this.readScreen().catch(() => {}); }, 80);
        return undefined;
      }).catch((e) => this.say(e.message));
  }

  /** What an Enter among these keys sends, null with none. The keys say it before the screen does; what they do not, it has. @param {Open} o @param {string} keys */
  entered(o, keys) {
    for (const ch of keys.replace(/\x1b\[20[01]~/g, '')) {
      if (ch === '\r') { const line = o.line || sdk.typedOn(o.s, o.screen || '') || ''; o.line = ''; return line.trim(); }
      if (ch === '\x7f') o.line = [...o.line].slice(0, -1).join('');
      else if (ch < ' ') { o.line = ''; return null; }   // it was gone about in, or completed, or cleared
      else o.line += ch;
    }
    return null;
  }

  /** Lends the terminal to `ccs attach`, which gives it back when it is left. */
  async terminal() {
    const o = this.open;
    if (!o) return;
    if (this.told !== null) { this.out.write('\x1b]7501;state=clear\x1b\\'); this.told = ''; }
    this.lent = true;
    this.out.write(LEAVE);
    this.inp.setRawMode(false);
    this.inp.pause();
    const [file, ...args] = sdk.attachArgv(o.s);
    const code = await new Promise((resolve) => {
      const child = spawn(file, args, { stdio: 'inherit', env: /** @type {any} */ (this.env) });
      child.on('error', () => resolve(1));
      child.on('close', (c) => resolve(c));
    });
    this.lent = false;
    if (this.over) return;
    this.inp.setRawMode(true);
    this.inp.resume();
    this.drawn = [];
    this.out.write(ENTER);
    if (code) this.say(`The terminal ended (${code})`); else this.draw();
  }

  // ---- files

  /** @param {string} file @returns {Shown} */
  shown(file) {
    const o = /** @type {Open} */ (this.open);
    let v = o.shown.get(file);
    if (!v) {
      const touched = o.files.all.get(file);
      v = { mode: touched && touched.hunks.length && !MARKDOWN.test(file) ? 'changes' : 'text', scroll: 0, text: null, bytes: 0, whole: true, at: 0, error: '',
        zh: this.zh && this.inChinese(), bare: false, body: null, key: '', heads: [] };
      o.shown.set(file, v);
      this.readFile(file);
    }
    const { cols } = this.size();
    const touched = o.files.all.get(file);
    const key = `${cols} ${this.look.c.page} ${v.mode} ${v.zh} ${v.at} ${touched ? touched.hunks.length : 0}`;
    if (key !== v.key) {
      v.key = key;
      const name = short(file, o.s.cwd);
      if (v.mode === 'changes' && touched) { v.body = changesBody(touched, cols, this.look, name); v.heads = []; } else if (v.text === null) v.body = null;
      else {
        const body = new Reading({ text: v.text, file, name, beside: v.whole ? size(v.bytes) : `the first of ${size(v.bytes)}`, cols, look: this.look, source: v.mode === 'source',
          zh: v.zh ? (src) => this.known.get(src) : null });
        v.body = body;
        v.heads = body.heads();
      }
    }
    return v;
  }

  /** Reads an open file, when it is not as it was. @param {string} file */
  readFile(file) {
    const o = this.open;
    const v = o && o.shown.get(file);
    if (!o || !v || this.lent) return;
    let at = 0;
    try { at = fs.statSync(file).mtimeMs; } catch { /* readText says */ }
    if (at && at === v.at) return;
    try {
      const f = readText(file);
      Object.assign(v, { text: f.text, bytes: f.size, whole: f.whole, at: f.at, error: '' });
    } catch (e) { Object.assign(v, { text: null, at: 0, error: /** @type {Error} */ (e).message }); }
    if (o.tab === file) this.draw();
  }

  /** @param {string} file */
  openFile(file) {
    const o = this.open;
    if (!o) return;
    o.from = o.tab === 'chat' ? 'chat' : 'files';
    o.opened = [...o.opened.filter((f) => f !== file), file];
    if (o.opened.length > 8) o.shown.delete(/** @type {string} */ (o.opened.shift()));
    o.sheet = null;
    this.toTab(file);
  }

  /** @param {Shown} v @returns {P.Pill[]} */
  filePills(v) {
    const o = /** @type {Open} */ (this.open);
    const { i } = this.look;
    const touched = o.files.all.get(o.tab);
    /** @type {P.Pill[]} */ const out = [];
    if (this.zh && v.text !== null && v.mode !== 'changes') out.push([i.lang, v.zh ? 'Original' : '中文', 'teal', 'filezh']);
    if (v.heads.length > 1) out.push([i.doc, 'Contents', 'sky', 'contents']);
    if (v.mode !== 'text' && v.text !== null) out.push([i.doc, MARKDOWN.test(o.tab) ? 'Read it' : 'Whole file', 'teal', 'view:text']);
    if (touched && touched.hunks.length && v.mode !== 'changes') out.push([i.diff, 'Changes', 'amber', 'view:changes']);
    out.push([i.reply, 'Ask', 'indigo', 'ask']);
    return out;
  }

  /** The rest of what can be done with a file. @returns {P.Tile[]} */
  fileList() {
    const o = /** @type {Open} */ (this.open);
    const v = this.shown(o.tab);
    const { i } = this.look;
    /** @type {P.Tile[]} */ const out = [];
    if (v.text !== null) out.push([i.copy, 'Copy it', size(v.bytes), 'sky', 'copyfile']);
    out.push([i.copy, 'Copy its path', '', 'sky', 'copypath'], [i.reply, 'Ask about it', 'in a message', 'indigo', 'ask']);
    if (MARKDOWN.test(o.tab) && v.text !== null) out.push(v.mode === 'source' ? [i.doc, 'Read it', 'laid out', 'teal', 'view:text'] : [i.code, 'Its source', 'as it is written', 'soft', 'view:source']);
    out.push([i.x, 'Close it', '', 'rose', `close:${o.tab}`], [i.ask, 'Gestures', 'and keys', 'soft', 'help']);
    return out;
  }

  // ---- Chinese

  zhFile(/** @type {string} */ src) { return path.join(sdk.stateDir('phone', this.env), 'zh', crypto.createHash('sha256').update(src).digest('hex').slice(0, 32)); }

  /** Asks for the Chinese of what is on the page, and a little after it, when it is to be read so. */
  wantChinese() {
    const o = this.open;
    if (!o || !this.zh || this.lent || o.screen !== null) return;
    const { room = 20 } = this.view;
    if (o.tab === 'chat') {
      const all = o.talk.spans.length ? o.talk.spans[o.talk.spans.length - 1].to : 0;
      const [from, to] = [all - o.up - room - 10, all - o.up + 2];
      for (const { p, from: a, to: b } of [...o.talk.spans]) {
        if (p.other || b < from || a > to || this.inChinese() === p.turned || !translatable(p)) continue;
        this.chinese(p.kind === 'you' ? p.text.trim() : p.text, (zh, failed) => this.keepPlace(o, () => { p.other = { text: zh, failed }; p.laid = null; }));
      }
      return;
    }
    const v = o.shown.get(o.tab);
    if (!v || !v.zh || !v.body || !v.body.wanted) return;
    for (const src of v.body.wanted(v.scroll, v.scroll + 2 * room)) {
      this.chinese(src, (zh, failed) => {
        if (failed) { if (v.zh) { v.zh = false; this.say(`Not translated: ${zh}`); } return; }
        if (v.body && 'put' in v.body) { v.scroll = /** @type {any} */ (v.body).put(src, zh, v.scroll); v.heads = /** @type {any} */ (v.body).heads(); }
      });
    }
  }

  /** A text in Chinese: from what was put so before, or asked for, once. @param {string} src @param {(zh: string, failed: boolean) => void} then */
  chinese(src, then) {
    const known = this.known.get(src);
    if (known !== undefined) { then(known, false); this.draw(); return; }
    if (this.asked.has(src)) return;
    this.asked.add(src);
    const done = (/** @type {string} */ zh, /** @type {boolean} */ failed) => {
      this.asked.delete(src);
      if (this.over) return;
      if (!failed) this.known.set(src, zh);
      then(zh, failed);
      this.draw();
    };
    fs.promises.readFile(this.zhFile(src), 'utf8').then((zh) => done(zh, false), () => {
      if (!this.translator) this.translator = sdk.translator({ env: this.env });
      this.translator.translate(src, 'zh').then((zh) => {
        try { const f = this.zhFile(src); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, zh, { mode: 0o600 }); } catch { /* for now only */ }
        done(zh, false);
      }, (e) => done(e.message, true));
    });
  }

  /** What you wrote in Chinese is what its English is in Chinese: your message is shown in your own words. @param {string} en @param {string} zh */
  keepChinese(en, zh) {
    const [src, own] = [en.trim(), zh.trim()];
    this.known.set(src, own);
    try { const f = this.zhFile(src); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, own, { mode: 0o600 }); } catch { /* for now only */ }
  }

  prefsFile() { return path.join(sdk.stateDir('phone', this.env), 'prefs.json'); }

  // ---- files

  /** @param {string} dir */
  openDir(dir) {
    const o = this.open;
    if (!o) return;
    const to = dir === '..' ? path.dirname(o.dir.path) : dir;
    if (dir === '..' && o.dir.path === o.s.cwd) { o.dir = null; o.fileScroll = 0; return; }
    try { o.dir = { path: to, list: inFolder(to) }; } catch { this.say('This folder cannot be read'); return; }
    Object.assign(o, { hits: null, find: new Draft(), fileScroll: 0, fileSel: null });
  }

  /** Finds files by name: those of the conversation, then the project's. */
  async findFiles() {
    const o = this.open;
    if (!o) return;
    const what = o.find.text().trim().toLowerCase();
    o.fileScroll = 0;
    o.fileSel = null;
    if (!what) { o.hits = null; return; }
    const hit = (/** @type {string} */ f) => (o.s.cwd ? short(f, o.s.cwd) : f).toLowerCase().includes(what);
    const mine = [...o.files.list(true), ...o.files.list(false)].map((f) => f.path).filter(hit);
    o.hits = mine;
    this.draw();
    const all = await this.projectFiles();
    if (this.open !== o || o.find.text().trim().toLowerCase() !== what) return;
    // a name that begins so comes before one that only has it
    const rest = all.filter((f) => hit(f) && !mine.includes(f));
    const first = (/** @type {string} */ f) => (path.basename(f).toLowerCase().startsWith(what) ? 0 : path.basename(f).toLowerCase().includes(what) ? 1 : 2);
    o.hits = [...mine, ...rest.sort((a, b) => first(a) - first(b) || a.length - b.length)].slice(0, 60);
    this.draw();
  }

  /** The files of the project a session works in, as git has them, or what is in its folder. @returns {Promise<string[]>} */
  projectFiles() {
    const { cwd } = /** @type {Open} */ (this.open).s;
    if (!cwd) return Promise.resolve([]);
    if (this.project && this.project.cwd === cwd && Date.now() - this.project.at < 30000) return this.project.files;
    const files = new Promise((/** @type {(v: string[]) => void} */ resolve) => {
      execFile('git', ['-C', cwd, 'ls-files', '-co', '--exclude-standard'], { maxBuffer: 32 * 1024 * 1024, timeout: 8000 }, (e, out) => {
        if (!e) return resolve(out.split('\n').filter(Boolean).slice(0, 50000).map((f) => path.join(cwd, f)));
        try { return resolve(inFolder(cwd).filter((f) => !f.dir).map((f) => path.join(cwd, f.name))); } catch { return resolve([]); }
      });
    });
    this.project = { cwd, at: Date.now(), files };
    return files;
  }

  // ---- what there is to tap

  /** The short replies there are. @returns {string[]} */
  replies() { return (Array.isArray(this.section.replies) ? this.section.replies : REPLIES).filter((/** @type {unknown} */ r) => typeof r === 'string' && r.trim()).slice(0, 12); }

  /** @returns {P.Pill[]} */
  chatPills() {
    if (this.section.buttons !== true) return [];
    const o = /** @type {Open} */ (this.open);
    const { i } = this.look;
    /** @type {P.Pill[]} */ const out = [];
    if (o.s.state === 'working') out.push([i.stop, 'Stop', 'rose', 'stop']);
    out.push(['/', 'Commands', 'indigo', 'commands']);
    if (o.mode !== null) out.push([i.bolt, o.mode ? o.mode[0].toUpperCase() + o.mode.slice(1) : 'Mode', 'amber', 'mode']);
    if (o.s.state === 'working') out.push([i.term, 'Screen', 'sky', 'screen']);
    this.replies().forEach((r, n) => out.push(['', r, 'teal', `short:${n}`]));
    return out;
  }

  /** @returns {P.Tile[]} */
  commandList() {
    const o = /** @type {Open} */ (this.open);
    const { i } = this.look;
    /** @type {Record<string, [string, string]>} */
    const signs = { continue: ['play', 'teal'], '/model': ['chip', 'indigo'], '/compact': ['zip', 'sky'], '/clear': ['edit', 'sky'], '/new': ['edit', 'sky'] };
    /** @type {P.Tile[]} */
    const all = [...sdk.commandsOf(o.s).map((c, n) => {
      const [sign, fg] = signs[c.say] || ['play', 'sky'];
      return /** @type {P.Tile} */ ([i[sign], c.name, c.say, fg, `cmd:${n}`]);
    }),
    ...(o.mode !== null ? [/** @type {P.Tile} */ ([i.bolt, 'Change the mode', o.mode && `now ${o.mode}`, 'amber', 'mode'])] : []),
    ...this.replies().map((r, n) => /** @type {P.Tile} */ ([i.send, r, 'sends it', 'teal', `short:${n}`])).filter(([, r]) => r.toLowerCase() !== 'continue'),
    [i.term, 'Its own screen', 'for its menus', 'sky', 'screen']];
    const what = o.typed ? o.typed.text().trim().toLowerCase() : '';
    if (!what || what === '/') return all;
    const found = all.filter(([, words, beside]) => words.toLowerCase().includes(what.replace(/^\//, '')) || beside.toLowerCase().startsWith(what));
    // a command that has no tile is sent as it is typed
    return what.startsWith('/') ? [...found, [i.send, `Send ${/** @type {Draft} */ (o.typed).text().trim()}`, 'as it is', 'teal', 'typed']] : found;
  }

  /** @returns {P.Tile[]} */
  menuList() {
    const o = /** @type {Open} */ (this.open);
    const { i } = this.look;
    const twice = (/** @type {string} */ act, /** @type {string} */ words) => (this.sure === act ? 'tap again to do it' : words);
    if (o.s.ended) return [[i.play, 'Start it again', 'it goes on from here', 'teal', 'start'], [i.x, 'Remove it', twice('remove', 'its talk is kept'), 'rose', 'remove']];
    return [...(o.s.state === 'working' ? [/** @type {P.Tile} */ ([i.stop, 'Stop its work', 'the session stays', 'rose', 'stop'])] : []), ['/', 'Commands', 'and replies', 'indigo', 'commands'], ...(o.mode !== null ? [/** @type {P.Tile} */ ([i.bolt, 'Change the mode', o.mode && `now ${o.mode}`, 'amber', 'mode'])] : []),
      [i.term, 'Its own screen', 'for its menus', 'sky', 'screen'], [i.desk, 'Real terminal', o.s.attached ? `${o.s.attached} attached now` : 'narrows your desktop', 'soft', 'terminal'],
      ...(this.zh ? [/** @type {P.Tile} */ ([i.lang, this.inChinese() ? 'Read as written' : 'Read in Chinese', 'every answer', 'teal', 'chinese'])] : []),
      [i.redo, 'Restart', twice('restart', 'it goes on from here'), 'amber', 'restart'], [i.power, 'Stop the session', twice('kill', 'and its agent'), 'rose', 'kill'], [i.ask, 'Gestures', 'and keys', 'soft', 'help']];
  }

  // ---- what a tap or a key does

  /** @param {string} act */
  async act(act) {
    if (!SLOW.test(act)) return this.does(act);
    const at = Date.now();
    this.pressed = act;
    this.paint();
    try { return await this.does(act); } finally {
      const off = () => { if (this.pressed === act) { this.pressed = null; this.draw(); } };
      if (Date.now() - at >= PRESSED_MS) off(); else this.timers.pressed = setTimeout(off, PRESSED_MS - (Date.now() - at));
    }
  }

  /** @param {string} act */
  async does(act) {
    const o = this.open;
    const [verb, arg = ''] = act.split(/:(.*)/s);
    this.focus = null;
    if (this.sure && this.sure !== verb) this.sure = null;   // a second tap is of the same button
    if (verb === 'undo') { if (this.pending) { this.pending = null; clearTimeout(this.timers.pending); this.say('Not sent'); } return undefined; }
    if (verb === 'help') { this.help = true; if (o) Object.assign(o, { sheet: null, typed: null, sheetScroll: 0 }); return this.draw(); }
    if (verb === 'shut') { this.help = false; if (o) Object.assign(o, { sheet: null, typed: null, sheetScroll: 0 }); return this.draw(); }
    if (verb === 'open') { const it = this.items.get(arg); const s = (it && it.s) || this.all.find((x) => x.id === arg); if (s) await this.show(s); return undefined; }
    if (verb === 'back') return this.back();
    if (!o) return this.actOnList(verb, arg);
    if (verb === 'waiting') { const s = this.all.find((x) => x.state === 'needs' && x.id !== o.s.id); if (s) await this.show(s); return undefined; }
    if (verb === 'later') return this.home();
    if (verb === 'end') { o.up = 0; o.news = 0; return this.draw(); }
    if (verb === 'more') { o.pillsFrom = o.pillsNext >= this.chatPills().length ? 0 : o.pillsNext; return this.draw(); }
    if (verb === 'commands' || verb === 'menu' || verb === 'contents') { Object.assign(o, { sheet: verb, sheetScroll: 0, typed: verb === 'commands' ? new Draft() : null }); return this.draw(); }
    if (verb === 'switch') {
      this.others = this.lately().slice(0, 12).map((s) => this.itemOf(s));
      Object.assign(o, { sheet: 'switch', sheetScroll: 0, typed: null });
      return this.draw();
    }
    if (verb === 'filemenu') { Object.assign(o, { sheet: 'file', sheetScroll: 0 }); return this.draw(); }
    if (verb === 'goto') { o.sheet = null; Object.assign(this.shown(o.tab), { scroll: Number(arg), bare: false }); return this.draw(); }
    if (verb === 'nextfile') { const [first, ...rest] = o.opened; o.opened = [...rest, first]; o.tab = first; return this.toTab(first); }
    if (verb === 'chinese') return this.turnChinese();
    if (verb === 'suggest') return void this.takeSuggestion();
    if (verb === 'filezh') { const f = this.shown(o.tab); f.zh = !f.zh; return this.draw(); }
    if (verb === 'tab') return this.toTab(arg);
    if (verb === 'file') return this.openFile(arg);
    if (verb === 'close') {
      o.opened = o.opened.filter((f) => f !== arg);
      o.shown.delete(arg);
      o.sheet = null;
      return o.tab === arg ? this.toTab(o.from === 'chat' ? 'chat' : 'files') : this.draw();
    }
    if (verb === 'dir') { this.openDir(arg); return this.draw(); }
    if (verb === 'view') { o.sheet = null; Object.assign(this.shown(o.tab), { mode: arg, scroll: 0, bare: false }); return this.draw(); }
    if (verb === 'copypath') { o.sheet = null; return this.copy(o.tab); }
    if (verb === 'copyfile') { o.sheet = null; const v = this.shown(o.tab); return this.copy(v.text || '', o.tab); }
    if (verb === 'ask') {
      const about = o.s.cwd ? short(o.tab, o.s.cwd) : o.tab;
      o.sheet = null;
      this.toTab('chat');
      this.draft().insert(`${this.draft().text() ? ' ' : ''}About ${about}: `);
      return this.draw();
    }
    const piece = /^(?:piece|steps|whole|copy|zh|quote|code)$/.test(verb) ? o.talk.piece(Number(arg)) : null;
    if (piece) return this.actOnPiece(verb, piece);
    if (o.busy) return undefined;
    try { await this.actOnSession(verb, arg, o); } catch (e) { this.say(/** @type {any} */ (e).message || String(e)); }
    return undefined;
  }

  /** @param {string} verb @param {string} arg */
  async actOnList(verb, arg) {
    const s = this.all.find((x) => x.id === arg.split(':')[0]);
    if (verb === 'search') { this.page = 'search'; this.find = new Draft(); this.scroll = 0; this.sel = null; this.look4(); }
    else if (verb === 'only') { this.only = arg; this.scroll = 0; }
    else if (verb === 'reply' && s) return this.fromList(arg.slice(s.id.length + 1), s);
    else if (verb === 'stopped') this.stopped = !this.stopped;
    else if (verb === 'new') this.newForm();
    else if (verb === 'agent') this.form.agent = arg;
    else if (verb === 'field') this.form.on = arg;
    else if (verb === 'folder') { this.form.folder = new Draft(short(arg, null)); this.nameIt(); this.form.on = 'message'; }
    else if (verb === 'create') return this.create();
    return this.draw();
  }

  /** An answer from the list, which can be undone for a moment. @param {string} key @param {Session} s */
  fromList(key, s) {
    const it = this.items.get(s.id);
    const q = it && it.asks;
    const choice = q && q.options.find((x) => x.key === key);
    if (q && choice) this.soon(`${choice.label} → ${s.name}`, async () => { await sdk.answer(s, q, key, LABEL); this.say(`${s.name}: ${choice.label}`); });
  }

  /** Does something in a moment, which a tap can still undo until then. @param {string} words @param {() => Promise<unknown>} go */
  soon(words, go) {
    const run = async (/** @type {() => Promise<unknown>} */ f) => { try { await f(); } catch (e) { this.say(/** @type {Error} */ (e).message || String(e)); } this.draw(); };
    if (this.pending) { const { go: first } = this.pending; void run(first); }   // the one before it is not undone by it
    clearTimeout(this.timers.pending);
    const mine = { words, left: UNDO.steps, go };
    this.pending = mine;
    const step = () => {
      if (this.over || this.pending !== mine) return;
      mine.left -= 1;
      if (mine.left > 0) { this.timers.pending = setTimeout(step, UNDO.ms); this.draw(); return; }
      this.pending = null;
      void run(go);
    };
    this.timers.pending = setTimeout(step, UNDO.ms);
    this.draw();
  }

  /** Whether answers are read in Chinese: as it was chosen last with a tap, and until then as the configuration says. */
  inChinese() { return this.prefs.original === undefined ? this.section.chinese !== false : !this.prefs.original; }

  /** All answers in Chinese, or as they were. */
  turnChinese() {
    if (this.open) this.open.sheet = null;
    const o = this.open;
    const turn = () => { this.prefs.original = this.inChinese(); if (o) for (const p of o.talk.pieces) p.turned = false; };
    if (o) this.keepPlace(o, turn); else turn();
    this.keepPrefs();
    if (o) for (const f of o.shown.values()) f.zh = this.inChinese();
    this.say(this.inChinese() ? 'Answers are read in Chinese' : 'Answers are read as they were written');
  }

  /** @param {string} verb @param {import('./talk').Piece} p */
  async actOnPiece(verb, p) {
    const o = /** @type {Open} */ (this.open);
    if (verb === 'steps' || verb === 'whole') { this.keepPlace(o, () => { p.open = !p.open; p.laid = null; }); return this.draw(); }
    if (verb === 'piece') { this.keepPlace(o, () => { o.talk.chosen = o.talk.chosen === p.n ? null : p.n; }); return this.draw(); }
    if (verb === 'copy') return this.copy(this.inChinese() !== p.turned && this.zh && p.other && !p.other.failed ? p.other.text : p.text);
    if (verb === 'code') return this.copy(codeIn(p.text));
    if (verb === 'quote') {
      const lines = p.text.trim().split('\n');
      this.draft().insert(`${this.draft().text() ? '\n' : ''}${lines.slice(0, 6).map((l) => `> ${l}`).join('\n')}${lines.length > 6 ? '\n> …' : ''}\n`);
      o.talk.chosen = null;
      return this.draw();
    }
    this.keepPlace(o, () => {
      if (p.other && p.other.failed) p.other = null; else p.turned = !p.turned;   // one that failed is asked for again
      p.laid = null;
    });
    return this.draw();
  }

  /** @param {string} verb @param {string} arg @param {Open} o */
  async actOnSession(verb, arg, o) {
    const busy = async (/** @type {() => Promise<unknown>} */ what) => { o.busy = true; this.draw(); try { return await what(); } finally { o.busy = false; } };
    if (verb !== 'restart' && verb !== 'kill' && verb !== 'remove') o.sheet = null;
    if (verb === 'terminal') await this.terminal();
    else if (verb === 'screen') { await this.showScreen(!!o.question); return; }
    else if (verb === 'stop') { await sdk.interrupt(o.s, LABEL); this.say('Told it to stop'); }
    else if (verb === 'mode') { o.mode = await sdk.nextMode(o.s, LABEL); this.say(o.mode ? `Its mode is ${o.mode} now` : 'Changed: its screen says to what'); }
    else if (verb === 'cmd') {
      const c = sdk.commandsOf(o.s)[Number(arg)];
      if (!c) return;
      await this.alone(o.s);
      await busy(() => sdk.say(o.s, c.say, LABEL));
      if (sdk.beginsAnew(o.s, c.say)) return this.anew(o);
      if (c.screen) { await new Promise((r) => setTimeout(r, 500)); await this.showScreen(true); return; }
      this.say(`Sent ${c.say}`);
    } else if (verb === 'typed') {
      const text = o.typed ? o.typed.text().trim() : '';
      o.typed = null;
      if (!text) return;
      await this.alone(o.s);
      await busy(() => sdk.say(o.s, text, LABEL));
      if (text.startsWith('/')) return this.commanded(o, text);
      o.talk.sending(text);
    } else if (verb === 'short') {
      const text = this.replies()[Number(arg)];
      if (o.s.state === 'starting') throw new Error('It is still starting: send it in a moment');
      this.soon(text, async () => { await this.alone(o.s); await sdk.say(o.s, text, LABEL); o.talk.sending(text); o.up = 0; });
      return;
    } else if ((verb === 'answer' || verb === 'refuse') && o.question) {
      const q = o.question;
      const choice = verb === 'answer' ? q.options.find((x) => x.key === arg) : q.options.find((x) => /^no\b/i.test(x.label));
      if (!choice) return;
      await busy(() => sdk.answer(o.s, q, choice.key, LABEL));
      o.question = null;
      o.talk.add('note', `You answered “${choice.label}” to: ${q.detail[1] || q.question}`);
      if (verb === 'refuse') o.hint = 'Say what to do instead';
      if (o.anew) this.begun(o);
      o.up = 0;
      this.draw();
    } else if (verb === 'leave' && o.question) {
      const q = o.question;
      await busy(() => sdk.leave(o.s, q, LABEL));
      Object.assign(o, { question: null, anew: false });
    } else if (verb === 'start') { await busy(() => sdk.start(o.s, { env: this.env })); }
    else if (verb === 'send') await this.send();
    else if (verb === 'restart' || verb === 'kill' || verb === 'remove') {
      if (this.sure !== verb) { this.sure = verb; this.draw(); return; }
      this.sure = null;
      o.sheet = null;
      this.say(verb === 'restart' ? 'Restarting it…' : verb === 'kill' ? 'Stopping it…' : 'Removing it…');
      const r = await sdk.ccs([verb === 'kill' ? 'stop' : verb === 'remove' ? 'rm' : 'restart', o.s.name], { env: this.env });
      if (r.code) throw new Error(r.err || r.out.trim());
      this.say(verb === 'restart' ? 'It runs again' : verb === 'kill' ? 'It has stopped' : 'It is removed');
      if (verb === 'remove') { this.items.delete(o.s.id); this.all = this.all.filter((s) => s.id !== o.s.id); this.home(); return; }
    }
    await this.readSession();
  }

  /** Whether a command that was just sent asks something, which it has a moment for. @param {Open} o @param {number} ms */
  async asksNow(o, ms) {
    for (const until = Date.now() + ms; this.open === o && Date.now() < until;) {
      await new Promise((r) => setTimeout(r, 150));
      await this.readSession();
      if (o.question) return true;
    }
    return false;
  }

  /** What a command brings: another conversation, a question, or something on the agent's screen. @param {Open} o @param {string} text */
  async commanded(o, text) {
    if (sdk.beginsAnew(o.s, text)) return this.anew(o);
    if (!await this.asksNow(o, 500) && this.open === o) await this.showScreen(true, true);
    return undefined;
  }

  /** Another conversation begins, once it is said where when the agent asks that. @param {Open} o */
  async anew(o) {
    const working = o.s.state === 'working';
    o.anew = true;
    if (await this.asksNow(o, 1200) || this.open !== o) return;
    if (working && await sdk.refused(o.s, LABEL).catch(() => false)) { o.anew = false; this.say('Not while it works: stop it first, with ^C'); return; }
    this.begun(o);
  }

  /** What was said is gone from here once ccs has seen that it is gone from the agent's screen. @param {Open} o */
  begun(o) {
    Object.assign(o, { anew: false, up: 0 });
    o.talk.add('note', 'A new conversation begins with your next message');
    this.draw();
  }

  /**
   * Text left unsent at a desk would go with what is sent from here. It is said first; a message is sent with it at a second tap,
   * and nothing else is. @param {Session} s @param {boolean} [again] whether a second tap does it
   */
  async alone(s, again = false) {
    const left = await sdk.draftOf(s, LABEL).catch(() => null);
    if (!left) return;
    if (again && this.sure === 'send') { this.sure = null; return; }
    const what = left.length > 60 ? `${left.slice(0, 59)}…` : left;
    if (again) this.sure = 'send';
    throw new Error(`Unsent text is in its box: “${what}”. ${again ? 'Tap send again to send both.' : 'Send or clear it first, on its screen.'}`);
  }

  async send() {
    const o = this.open;
    if (!o || o.question) return;
    const d = this.draft();
    const written = d.text().trim();
    if (!written || o.busy) return;
    // an agent that is not reading yet would lose it
    if (o.s.state === 'starting') throw new Error('It is still starting: send it in a moment');
    await this.alone(o.s, true);
    const text = written;
    o.busy = true;
    this.drafts.set(o.s.id, new Draft());
    this.draw();
    try { await sdk.say(o.s, text, LABEL); } catch (e) {
      this.drafts.set(o.s.id, d);   // nothing was typed: it is still yours to send
      throw e;
    } finally { o.busy = false; }
    Object.assign(o, { suggested: null, hint: null, up: 0, pillsFrom: 0 });
    if (sdk.isCommand(text)) { await this.commanded(o, text); return; }
    o.talk.sending(text);
  }

  /** Puts a text in the phone's clipboard, by its terminal. @param {string} text @param {string} [file] what is copied instead when it is too much */
  copy(text, file) {
    const long = Buffer.byteLength(text) > COPY_MOST;
    if (long && !file) return this.say('This is too long to copy');
    this.out.write(`\x1b]52;c;${Buffer.from(long ? String(file) : text).toString('base64')}\x07`);
    return this.say(long ? 'It is too long to copy, so its path was' : 'Copied');
  }

  // ---- a new session

  newForm() {
    const seen = new Set();
    const lately = [];
    for (const it of this.sorted()) {
      if (!it.s.cwd || seen.has(it.s.cwd)) continue;
      seen.add(it.s.cwd);
      lately.push({ path: it.s.cwd, at: it.at });
      if (lately.length === 4) break;
    }
    this.form = { agent: 'claude', folder: new Draft(lately.length ? short(lately[0].path, null) : '~'), name: new Draft(), message: new Draft(), on: 'message', lately, busy: false };
    this.nameIt();
    this.page = 'create';
  }

  /** A name for it, from its folder, that no session has. */
  nameIt() {
    const base = path.basename(this.form.folder.text().trim()).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '') || 'session';
    const taken = new Set(this.all.map((s) => s.name));
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    this.form.name = new Draft(name);
  }

  async create() {
    const f = this.form;
    if (f.busy) return;
    const name = f.name.text().trim();
    const cwd = path.resolve(os.homedir(), f.folder.text().trim().replace(/^~(?=\/|$)/, os.homedir()));
    f.busy = true;
    this.say('');
    const r = await sdk.ccs(['new', ...(name ? [name] : []), '--cwd', cwd, '--agent', f.agent, '--no-attach'], { env: this.env });
    f.busy = false;
    if (this.over || this.form !== f) return;
    if (r.code) { this.say(r.err || 'It could not be started'); return; }
    this.form = null;
    this.page = 'sessions';
    await this.readList();
    const s = this.all.find((x) => x.name === name) || [...this.all].sort((a, b) => b.usedAtMs - a.usedAtMs)[0];
    if (!s) return;
    await this.show(s);
    const text = f.message.text().trim();
    if (!text) return;
    this.drafts.set(s.id, new Draft(text));
    this.draw();
    // it is sent once the agent reads what is typed; a screen that asks something first is yours to answer
    for (const until = Date.now() + 60000; Date.now() < until && !this.over && this.open && this.open.s.id === s.id;) {
      if (this.open.s.state === 'idle' || this.open.s.state === 'running') {
        if (this.draft().text().trim() === text) await this.act('send');
        return;
      }
      if (this.open.s.state === 'trouble') return;
      await new Promise((r2) => setTimeout(r2, 300));
    }
  }

  // ---- input

  /** @param {number} by rows towards the start when more than 0 */
  roll(by) {
    if (this.timers.frame) this.settle();   // how far it goes is by the page as it is, not as it was drawn
    const o = this.open;
    const over = this.help || (o && o.sheet);
    const fromEnd = o && !over && (o.screen !== null || o.tab === 'chat');
    let went = 0;
    this.setScroll((n) => { const to = Math.max(0, Math.min(this.view.maxScroll, n + (fromEnd ? by : -by))); went = to - n; return to; });
    // reading on hides the buttons of a file, and going back a little, or coming to its end, has them again
    if (o && !over && o.screen === null && o.tab !== 'chat' && o.tab !== 'files' && by) { const f = this.shown(o.tab); f.bare = by < 0 && f.scroll < this.view.maxScroll; }
    this.draw();
    return went;
  }

  /** @param {import('../../../src/addon/ui/keys').Mouse} m */
  mouse(m) {
    this.touch = true;
    if (m.b & 64) return m.up ? undefined : void this.roll(m.b & 1 ? -1 : 1);   // a finger sends one for each row it goes over
    if (m.up || m.b & 3 || m.b & 32) return undefined;
    const now = Date.now();
    const act = touched(this.view.rows, m.x - 1, m.y - 1);
    if (act) {
      // a page that changed by itself a moment ago may have moved another button there
      const same = (/** @type {{rows: import('./look').Row[], until: number}} */ g) => g.until <= now - THERE_MS || touched(g.rows, m.x - 1, m.y - 1) === act;
      const { x, y, at, act: before } = this.tapped;
      if (act !== before && now - at < SPOT_MS && Math.abs(m.x - x) <= 3 && Math.abs(m.y - y) <= 1) return undefined;
      if (!this.gone.every(same)) return undefined;
      if (act === 'suggest' || act.startsWith('piece:')) this.tapped = { x: m.x, y: m.y, at: now, act };
      return void this.act(act);
    }
    if (this.focus) { this.focus = null; this.draw(); }
    return undefined;
  }

  /** A double tap translates: what you wrote in Chinese, or else the conversation or the file, and back. With nothing that translates it goes to where the last answer begins, and to its end. */
  doubled() {
    const o = this.open;
    if (!o || o.sheet || this.help || o.screen !== null) return undefined;
    if (this.zh && o.tab === 'chat') return this.turnDraft() ? undefined : this.turnChinese();
    if (this.zh && o.tab !== 'files') return void this.act('filezh');
    if (o.tab !== 'chat' || o.question) return undefined;
    if (o.up) { o.up = 0; o.news = 0; return this.draw(); }
    const row = o.talk.lastAnswer();
    if (row !== null) this.toRow(o, row - 1);
    return o.up ? this.draw() : this.say('All of the last answer is here');
  }

  /** The next thing on the page that can be tapped has the focus, which Enter taps. @param {number} by */
  next(by) {
    const skip = /^(?:send|back|piece|tab|menu|shut|field|quick|only|more|page|switch)/;
    let acts = [...new Set(this.view.rows.flatMap((r) => r.hits.map((h) => h.act)))].filter((a) => !skip.test(a));
    // of a question, the answers
    if (this.open && this.open.question && !this.open.sheet) acts = acts.filter((a) => /^(?:answer|refuse)/.test(a)).sort().concat('screen', 'later');   // as they are numbered
    if (!acts.length) return;
    const at = this.focus === null ? (by > 0 ? -1 : 0) : acts.indexOf(this.focus);
    this.focus = acts[(at + by + acts.length) % acts.length];
    this.draw();
  }

  /** The next in a list is picked, and on the screen. @param {number} by */
  pick(by) {
    const places = this.view.places;
    if (!places || !places.size) return;
    const ids = [...places.keys()];
    const o = this.open;
    const at = ids.indexOf((o ? o.fileSel : this.sel) || '');
    const id = ids[Math.max(0, Math.min(ids.length - 1, at < 0 ? (by > 0 ? 0 : ids.length - 1) : at + by))];
    const [from, to] = /** @type {[number, number]} */ (places.get(id));
    if (o) o.fileSel = id; else this.sel = id;
    const room = Math.max(4, this.view.room || 10);
    this.setScroll((n) => Math.max(Math.min(n, from), to - room));
    this.draw();
  }

  /** @param {string} key */
  key(key) {
    if (key !== 'tab') this.tapped.at = 0;
    const o = this.open;
    const page = Math.max(3, this.size().rows - 8);
    if (key === 'leave') return this.leave();
    if (key === 'page-up' || key === 'page-down') return void this.roll(key === 'page-up' ? page : -page);
    if (this.help) return key === 'up' || key === 'down' ? void this.roll(key === 'up' ? 2 : -2) : this.back();
    if (key === 'cancel') {
      if (!o) return this.page !== 'sessions' ? this.back() : this.finish(0);
      if (o.sheet) return this.back();
      if (o.s.state !== 'working') return this.say('Nothing to stop: it is not working');
      return this.twice('stop', 'Press ^C again to stop its work');
    }
    if (key === 'escape') {
      if (this.focus) { this.focus = null; return this.draw(); }
      return o || this.page !== 'sessions' || this.only !== 'all' ? this.back() : this.finish(0);
    }
    if (key === 'back-tab') return o && o.mode !== null && !o.question && !o.sheet ? this.twice('mode', `${o.mode ? `Its mode is ${o.mode}. ` : ''}Press again to change it`) : undefined;
    // a phone sends Tab for a double tap, and does not say so: there it is never a key, and puts nothing in the box
    if (key === 'tab' && this.touch) return this.doubled();
    if (key === 'tab' && o && !o.sheet && o.tab === 'chat' && o.screen === null && !o.up && !this.focus && this.turnDraft()) return undefined;
    if (!o) return this.keyOnList(key);
    if (o.sheet === 'commands' && o.typed) {
      if (key === 'enter' && !this.focus) { const [first] = this.commandList(); return first && o.typed.text().trim() ? void this.act(first[4]) : undefined; }
      if (key !== 'up' && key !== 'down' && key !== 'newline' && o.typed.edit(key)) return o.typed.text() || key !== 'backspace' ? this.draw() : this.back();
    }
    if (o.sheet === 'contents' && (key === 'up' || key === 'down')) return void this.roll(key === 'up' ? 2 : -2);
    if (o.sheet || o.question || o.s.state === 'stopped' || o.s.state === 'trouble') {
      if (key === 'enter' && this.focus) return void this.act(this.focus);
      if (key === 'up' || key === 'down' || key === 'tab') return this.next(key === 'up' ? -1 : 1);
      return undefined;
    }
    if (key === 'tab') return this.next(1);
    if (key === 'enter' && this.focus) return void this.act(this.focus);
    if (o.tab === 'files') {
      if (key === 'up' || key === 'down') return this.pick(key === 'up' ? -1 : 1);
      if (key === 'enter') {
        const first = o.fileSel || (this.view.places && [...this.view.places.keys()][0]);
        if (!first) return undefined;
        const dir = o.dir && !o.hits && o.dir.list.some((/** @type {any} */ e) => e.dir && path.join(o.dir.path, e.name) === first);
        return void this.act(`${dir ? 'dir' : 'file'}:${first}`);
      }
      if (key !== 'newline' && o.find.edit(key)) void this.findFiles().then(() => this.draw());
      return undefined;
    }
    if (o.tab !== 'chat') return key === 'up' || key === 'down' ? void this.roll(key === 'up' ? 2 : -2) : undefined;
    if (key === 'enter') return void this.act('send');
    const d = this.draft();
    if ((key === 'up' || key === 'down') && d.lines.length === 1) return void this.roll(key === 'up' ? 2 : -2);
    if (d.edit(key)) this.draw();
    return undefined;
  }

  /** What a key does to the agent it does when it is pressed again, within a moment. @param {string} act @param {string} words */
  twice(act, words) {
    const { act: before, at } = this.asking;
    this.asking = { act, at: Date.now() };
    if (before !== act || Date.now() - at > TWICE_MS) return this.say(words);
    this.asking = { act: '', at: 0 };
    return void this.act(act);
  }

  /** Ctrl+Z, from wherever you are: as at a desk, the sessions go on, and what is written is kept. */
  leave() {
    this.keepDraft();
    if (this.open) this.visit(this.open.s);
    this.finish(0);
  }

  /** @param {string} key */
  keyOnList(key) {
    if (this.page === 'create') {
      const f = this.form;
      const order = ['folder', 'name', 'message'];
      if (key === 'tab' || (key === 'enter' && f.on !== 'message')) f.on = order[(order.indexOf(f.on) + 1) % 3];
      else if (key === 'enter') return void this.act('create');
      else f[f.on].edit(key === 'newline' && f.on !== 'message' ? '' : key);
      return this.draw();
    }
    if (key === 'up' || key === 'down' || key === 'tab') return this.pick(key === 'up' ? -1 : 1);
    if (key === 'enter') {
      const id = this.sel || (this.view.places && [...this.view.places.keys()][0]);
      return id ? void this.act(`open:${id}`) : undefined;
    }
    if (this.page === 'search' && key !== 'newline' && this.find.edit(key)) { this.sel = null; this.scroll = 0; this.look4(); this.draw(); }
    return undefined;
  }

  /** @param {string} text */
  text(text) {
    this.tapped.at = 0;                                   // what is typed is between two taps
    const o = this.open;
    this.focus = null;
    const line = text.replace(/\s+/g, ' ');
    if (!o) {
      if (this.page === 'create') { const f = this.form; f[f.on].insert(f.on === 'message' ? text : line); return this.draw(); }
      if (this.page === 'sessions' && (text === '?' || text === '？')) return void this.act('help');
      // typing on the list looks for a session
      if (this.page === 'sessions') { this.page = 'search'; this.find = new Draft(); this.scroll = 0; }
      this.find.insert(line);
      this.sel = null;
      this.look4();
      return this.draw();
    }
    if (this.help) return undefined;
    if (o.sheet === 'commands' && o.typed) {
      o.typed.insert(line);
      // no command has a second slash: it is a path, as Termius types that of a picture it has uploaded
      const said = o.typed.text();
      if (/^\/[^\s/]+\//.test(said)) { Object.assign(o, { sheet: null, typed: null }); this.draft().insert(said); }
      return this.draw();
    }
    if (o.sheet) return undefined;
    const q = o.question;
    if (q && o.tab === 'chat') {
      this.draft().insert(text);
      return this.say('Kept for your message, once it is answered');
    }
    if (o.tab === 'files') { o.find.insert(line); void this.findFiles().then(() => this.draw()); return this.draw(); }
    if (o.tab !== 'chat' || o.s.state === 'stopped' || o.s.state === 'trouble') return undefined;
    // a slash first is for a command
    if (text === '/' && !this.draft().text()) { Object.assign(o, { sheet: 'commands', sheetScroll: 0, typed: new Draft('/') }); return this.draw(); }
    this.draft().insert(text);
    return this.draw();
  }

  /** What the terminal says of itself is taken out of what is typed. @param {string} s */
  answers(s) {
    let all = this.half + s;
    this.half = '';
    all = all.replace(/\x1b\]([^\x07\x1b]*)(?:\x07|\x1b\\)/g, (_, said) => {
      const bg = /^11;rgba?:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(said);
      if (bg) this.term.bg = /** @type {any} */ (bg.slice(1, 4).map((h) => Math.round((parseInt(h, 16) / (16 ** h.length - 1)) * 255)));
      if (said.startsWith('7501;?')) { this.told = ''; this.tell(); }
      return '';
    }).replace(/\x1bP>\|([^\x1b]*)\x1b\\/g, (_, name) => { this.term.name = name; return ''; })
      .replace(/\x1b\[\?[\d;]*c/g, () => { this.begin(); return ''; });   // it has answered all it will
    const at = Math.max(all.lastIndexOf('\x1b]'), all.lastIndexOf('\x1bP'));
    if (at >= 0 && all.length - at < 400) { this.half = all.slice(at); all = all.slice(0, at); }
    return all;
  }

  /** The first page, once it is known what terminal this is. */
  begin() {
    const icons = typeof this.section.icons === 'boolean' ? this.section.icons : HAS_ICONS.test(this.term.name);
    this.look = lookFor(this.term.bg, icons);
    if (TOUCHED.test(this.term.name)) this.touch = true;
    this.ready = true;
    this.draw();
  }

  /** @param {string} typed */
  input(typed) {
    const s = this.answers(typed);
    if (s) this.handAt = Date.now();
    if (this.open && this.open.screen !== null && !this.open.sheet) {
      // every key is the agent's but ccs's own to leave, Ctrl+Z; a tap or a swipe is the page's
      for (const m of s.matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])|((?:(?!\x1b\[<\d+;\d+;\d+[Mm])[^])+)/g)) {
        if (m[5] === undefined) this.mouse({ b: Number(m[1]), x: Number(m[2]), y: Number(m[3]), up: m[4] === 'm' });
        else if (m[5].includes('\x1a')) return void this.back();
        else this.press(m[5]);
        if (this.over || !this.open || this.open.screen === null || this.open.sheet) return undefined;
      }
      return undefined;
    }
    for (const i of parseInput(s, this.paste)) {
      if ('mouse' in i) this.mouse(i.mouse);
      else if ('key' in i) this.key(i.key);
      else this.text(i.text);
      if (this.over) return undefined;
    }
    return undefined;
  }

  /** @param {string|null} name @returns {Promise<number>} */
  async main(name) {
    this.zh = sdk.addonOn('translate', this.env);
    try { this.prefs = JSON.parse(fs.readFileSync(this.prefsFile(), 'utf8')) || {}; } catch { this.prefs = {}; }
    if (name) {
      this.all = await sdk.sessions({ env: this.env });
      if (!this.all.some((s) => s.name === name)) { process.stderr.write(`ccs: no session called '${name}'\n`); return 1; }
    }
    const done = new Promise((resolve) => { this.finish = (code) => { this.over = true; resolve(code); }; });
    const decoder = new StringDecoder('utf8');
    const onData = (/** @type {Buffer} */ b) => { if (!this.lent) this.input(decoder.write(b)); };
    const onSize = () => { if (this.lent) return; this.drawn = []; this.out.write('\x1b[0m\x1b[2J'); this.draw(); };
    // what the program itself would say, as Node's warnings, waits until the page is off the screen
    const { write } = process.stderr;
    /** @type {string[]} */ const said = [];
    process.stderr.write = /** @type {any} */ ((/** @type {any} */ s) => { said.push(String(s)); return true; });
    this.inp.setRawMode(true);
    this.inp.on('data', onData);
    this.out.on('resize', onSize);
    this.out.write(ENTER + ASK);
    for (const sig of ['SIGTERM', 'SIGHUP']) {
      process.on(sig, () => {
        // a phone loses its connection: it goes on from here the next time
        this.keepDraft();
        this.prefs.last = this.open ? { id: this.open.s.id, at: Date.now() } : null;
        this.keepPrefs();
        this.finish(0);
      });
    }
    this.timers.begin = setTimeout(() => { if (!this.ready) this.begin(); }, 500);
    const { last } = this.prefs;
    this.prefs.runs = (this.prefs.runs || 0) + 1;
    this.prefs.last = null;
    this.keepPrefs();
    if (!name && last && Date.now() - last.at < AGAIN_MS) this.all = await sdk.sessions({ env: this.env });
    const s = this.all.find((x) => (name ? x.name === name : last && x.id === last.id && !x.ended));
    if (s) void this.show(s); else void this.every('list', EVERY.list, () => this.readList());
    // whatever goes wrong, the terminal is given back as it was
    const wrong = (/** @type {any} */ e) => { said.push(`ccs phone: ${e && e.stack ? e.stack : e}\n`); this.finish(1); };
    process.on('uncaughtException', wrong);
    process.on('unhandledRejection', wrong);
    const code = await done;
    // what was tapped and not undone goes, though you did not wait for it
    const { pending } = this;
    this.pending = null;
    if (pending) await pending.go().catch((e) => { said.push(`ccs phone: ${pending.words} was not sent: ${e.message}\n`); });
    process.off('uncaughtException', wrong);
    process.off('unhandledRejection', wrong);
    for (const t of Object.values(this.timers)) clearTimeout(t);
    if (this.translator) this.translator.close();
    this.inp.off('data', onData);
    this.out.off('resize', onSize);
    if (this.told !== null) this.out.write('\x1b]7501;state=clear\x1b\\');
    if (!this.lent) this.out.write(LEAVE);
    this.inp.setRawMode(false);
    this.inp.pause();
    process.stderr.write = write;
    if (said.length) process.stderr.write(said.join(''));
    if (code === 0) this.out.write('\x1b[2m── ccs · your sessions keep running · ccs ──\x1b[0m\n');
    return /** @type {number} */ (code);
  }
}

/** @param {string[]} args @returns {Promise<number>} */
async function run(args) {
  if (args.length > 1 || (args[0] || '').startsWith('-')) { process.stderr.write('usage: ccs phone [NAME]\n'); return 2; }
  if (!process.stdin.isTTY || !process.stdout.isTTY) { process.stderr.write('ccs: phone needs a terminal\n'); return 2; }
  sdk.noSqliteWarning();
  return new App({ inp: process.stdin, out: process.stdout, env: process.env, section: sdk.addonConfig('phone').section }).main(args[0] || null);
}

module.exports = { run, App, moved };
