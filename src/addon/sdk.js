'use strict';
// @ts-check
/**
 * What an add-on reaches ccs with (src/addon/host.js says what an add-on is). It is the one file of ccs an add-on loads: a
 * bundled add-on by its path. Everything here runs in the add-on's own process.
 */
const fs = require('node:fs');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { loadConfig } = require('../common/config.js');
const { resolvePaths } = require('../common/paths.js');
const { applyProxyEnv } = require('../common/proxy.js');
const { sectionOf, enabledAddons } = require('./host.js');
const { createRegistry } = require('../common/registry.js');
const { parseClaudeRecord, claudeQueued, claudeFiles, findClaudeTranscript } = require('../agents/transcript/claude.js');
const { parseCodexRecord, codexTurn, codexFiles, codexRollouts } = require('../agents/transcript/codex.js');
const { TranscriptTail } = require('../agents/transcript/tail.js');
const { parseClaudePrompt, parseCodexPrompt, parseCodexList, inputBox, TYPED_OPTION_RE } = require('../agents/prompts.js');
const { getAgent } = require('../agents/index.js');
const { suppressExperimentalSqliteWarning } = require('../common/warnings.js');
const { zoneOf } = require('../cli/history.js');
const { collectSessions, sessionRow } = require('../cli/ls.js');
const { restartOne } = require('../cli/commands/restart.js');
const { isLocked } = require('nmux/platform/locks');
const { controlRequest } = require('nmux/sdk');
const ui = { ...require('./ui/keys.js'), ...require('./ui/markdown.js'), ...require('./ui/width.js') };

const CCS = path.join(__dirname, '..', '..', 'bin', 'ccs.js');
/** How much of the end of a transcript is read for its turns. */
const TURNS_READ = 4 * 1024 * 1024;

/**
 * ccs's configuration, from the file CCS_CONFIG names or ccs's own, and the add-on's section of it ({} when there is none).
 * @param {string} name @param {Record<string, string|undefined>} [env]
 */
function addonConfig(name, env = process.env) {
  const config = loadConfig(resolvePaths(env).configFile);
  return { config, section: sectionOf(config, name) };
}

/**
 * A directory of the add-on's own for what lasts until the machine restarts, only this user's: in ccs's runtime directory.
 * @param {string} name @param {Record<string, string|undefined>} [env]
 */
function stateDir(name, env = process.env) {
  const dir = path.join(resolvePaths(env).runtimeDir, 'addons', name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * The session an action was run from, as nmux's attach client tells it; null outside one.
 * @param {Record<string, string|undefined>} [env] @returns {{name: string, sock: string}|null}
 */
function currentSession(env = process.env) {
  return env.NMUX_SOCK ? { name: env.NMUX_SESSION || '', sock: env.NMUX_SOCK } : null;
}

/**
 * Puts text in the agent's input as if it were typed, a paste when it has more than one line, and with `submit` sends it.
 * @param {{sock: string}} session @param {string} text @param {{submit?: boolean, label?: string}} [o]
 */
async function insert(session, text, { submit = false, label = 'addon' } = {}) {
  const r = await controlRequest(session.sock, 'SEND', { text, enter: submit }, { label });
  if (!r.ok) throw new Error(`the session did not take it (${r.error})`);
}

/** The registry's record of a session, by its socket's directory. @param {{sock: string}} session @param {any} paths */
const recordOf = (session, paths) => createRegistry(paths, { nfsTimeoutMs: loadConfig(paths.configFile).registry.nfsTimeoutMs })
  .get(path.basename(path.dirname(session.sock)));

/**
 * Opens what is in the agent's input in its editor for a draft, as the agent's own key for that does (VISUAL, which ccs
 * points at an add-on's draftEditor while one is on).
 * @param {{sock: string}} session @param {{label?: string, env?: Record<string, string|undefined>}} [o]
 */
async function editDraft(session, { label = 'addon', env = process.env } = {}) {
  const rec = await recordOf(session, resolvePaths(env));
  if (!rec) throw new Error('the session is not one of ccs\'s');
  const r = await controlRequest(session.sock, 'SEND', { text: getAgent(rec.intent.agent).draftKey, enter: false }, { label });
  if (!r.ok) throw new Error(`the session did not take it (${r.error})`);
}

/**
 * The turns of a session's agent, from its transcript, the newest last: each the prompt that began it and what the agent
 * wrote in answer, its tools and thinking left out. Only those in the last few MiB of the transcript, and none before the
 * agent has written one.
 * @param {{sock: string}} session @param {{last?: number, env?: Record<string, string|undefined>}} [o]
 * @returns {Promise<{prompt: string, text: string, done: boolean}[]>}
 */
async function turns(session, { last = 50, env = process.env } = {}) {
  const paths = resolvePaths(env);
  const rec = await recordOf(session, paths);
  if (!rec) return [];
  const id = (rec.state && rec.state.lastSessionId) || rec.intent.initialSessionId;
  const [file] = transcriptsOf(paths, rec.intent.agent, id);
  if (!file) return [];
  let text;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - TURNS_READ);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString('utf8');
      if (start > 0) text = text.slice(text.indexOf('\n') + 1);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
  const parse = rec.intent.agent === 'codex' ? parseCodexRecord : parseClaudeRecord;
  /** @type {{prompt: string, text: string, done: boolean}[]} */
  const out = [];
  const seen = new Set();
  let turn = null;
  for (const line of text.split('\n')) {
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    for (const ev of parse(r)) {
      if (seen.has(ev.key)) continue;
      seen.add(ev.key);
      if (ev.kind === 'prompt') { turn = { prompt: ev.text, text: '', done: false }; out.push(turn); }
      else if (ev.kind === 'text') {
        if (!turn) { turn = { prompt: '', text: '', done: false }; out.push(turn); }
        turn.text += (turn.text ? '\n\n' : '') + ev.text;
      } else if (ev.kind === 'turn_end' && turn) turn.done = true;
    }
  }
  return out.filter((t) => t.text).slice(-last);
}

/**
 * A session as an add-on sees it, whichever its agent. `state` is one of: 'needs' (it waits for an answer), 'working',
 * 'idle', 'running' (an agent that does not say what it does), 'starting', 'trouble' (`text` says what to do) and 'stopped'.
 * @typedef {{id: string, name: string, agent: string, sock: string, cwd: string|null, live: boolean, state: string,
 *            text: string, question: boolean, attached: number, usedAtMs: number, sessionId: string|null, ended: boolean,
 *            setup: boolean}} Session `ended`: `start` starts it again; `setup`: it shows a setup screen, which takes a terminal;
 *            `sessionId` is null while nothing was said in the conversation it is in
 */

const STARTING = new Set(['PREFLIGHT', 'STARTING', 'STARTING_SLOW', 'RECOVERING', 'BACKOFF']);
const ENDED_BADLY = new Set(['BLOCKED', 'FAILED']);

/** @param {any} row what `ccs ls` shows of a session @param {any} paths @returns {Session} */
function sessionOf(row, paths) {
  let state = 'trouble';
  if (!row.live) state = ENDED_BADLY.has(row.lifecycle) ? 'trouble' : 'stopped';
  else if (row.lifecycle === 'STOPPED' || row.lifecycle === 'STOPPING') state = 'stopped';
  else if (STARTING.has(row.lifecycle)) state = 'starting';
  else if (row.lifecycle === 'RUNNING' && !row.blocked) {
    state = row.needsYou ? 'needs' : row.status === 'busy' ? 'working' : row.status === 'idle' ? 'idle' : 'running';
  }
  const ended = !row.live || row.lifecycle === 'EXITED' || ENDED_BADLY.has(row.lifecycle);
  const fresh = row.fresh && !ended;
  if (fresh && state === 'running') state = 'idle';
  return { id: row.id, name: row.name, agent: row.agent, sock: paths.ctlSock(row.id), cwd: row.cwd, live: row.live, state, ended,
    setup: row.lifecycle === 'SETUP_GATED',
    text: row.text, question: row.waitingFor === 'input needed', attached: row.clients,
    usedAtMs: Date.parse(row.lastDetachedAt || row.createdAt || '') || 0, sessionId: fresh ? null : row.sessionId };
}

/** How long a turn that nothing is written of is still taken to go on: the agent may have been ended in the middle of it. */
const TURN_MS = 30 * 60000;

/** A session whose agent says nothing of its state, by what it keeps of its turns: at work in one, or idle after it. @param {Session} s @param {Record<string, string|undefined>} env @returns {Session} */
function atWork(s, env) {
  if (s.state !== 'running' || getAgent(s.agent).capabilities.liveStatus) return s;
  try {
    const [file] = filesOf(s, resolvePaths(env));
    if (!file) return s;
    const turn = lastTurn(file);
    if (turn) return { ...s, state: turn === 'begun' && Date.now() - fs.statSync(file).mtimeMs < TURN_MS ? 'working' : 'idle', text: turn === 'begun' ? 'working' : 'idle' };
  } catch { /* it says nothing then */ }
  return s;
}

/** Every session there is. @param {{env?: Record<string, string|undefined>}} [o] @returns {Promise<Session[]>} */
async function sessions({ env = process.env } = {}) {
  const paths = resolvePaths(env);
  const registry = createRegistry(paths, { nfsTimeoutMs: loadConfig(paths.configFile).registry.nfsTimeoutMs });
  const { rows } = await collectSessions({ paths, registry });
  return rows.map((r) => atWork(sessionOf(r, paths), env));
}

/**
 * One session as it is now, null when there is none such any more.
 * @param {{sock: string}} session @param {{env?: Record<string, string|undefined>}} [o]
 */
async function look(session, { env = process.env } = {}) {
  const paths = resolvePaths(env);
  const id = path.basename(path.dirname(session.sock));
  const rec = await recordOf(session, paths);
  const live = isLocked(paths.sessiondLock(id));
  if (!rec && !live) return null;
  const r = live ? await controlRequest(session.sock, 'STATUS', {}, { timeoutMs: 2000, label: 'addon' }).catch(() => null) : null;
  const status = r && r.ok ? r.data : null;
  const s = sessionOf(sessionRow({ id, rec, live, status }), paths);
  return atWork(status && status.claude && status.claude.sessionId && !status.claude.fresh ? { ...s, sessionId: status.claude.sessionId } : s, env);
}

/**
 * Starts a session whose agent is not running, as `ccs restart` does, and waits until it is.
 * @param {{sock: string}} session @param {{env?: Record<string, string|undefined>}} [o]
 */
async function start(session, { env = process.env } = {}) {
  const paths = resolvePaths(env);
  const config = loadConfig(paths.configFile);
  const registry = createRegistry(paths, { nfsTimeoutMs: config.registry.nfsTimeoutMs });
  const [rec, now] = await Promise.all([recordOf(session, paths), look(session, { env })]);
  if (!rec || !now) throw new Error('there is no such session any more');
  if (!now.ended) return;   // someone else has started it
  let said = '';
  const err = { write: (/** @type {string} */ s) => { said += s; } };
  if (await restartOne({ paths, registry, config, env, err, out: { write: () => {} } }, rec, {}) !== 0) throw new Error(said.replace(/^ccs: /gm, '').trim() || 'it could not be started');
}

/** A message, or one of a few keys, for the agent. @param {{sock: string}} session @param {object} what @param {string} label */
async function input(session, what, label) {
  const r = await controlRequest(session.sock, 'INPUT', what, { label });
  if (!r.ok) throw new Error(`the session did not take it (${r.error})`);
}

/** Sends the agent a message, of any number of lines. @param {{sock: string}} session @param {string} text @param {{label?: string}} [o] */
const say = (session, text, { label = 'addon' } = {}) => input(session, { text }, label);

/** Stops what the agent is doing, as its Esc does. @param {{sock: string}} session @param {{label?: string}} [o] */
const interrupt = (session, { label = 'addon' } = {}) => input(session, { key: 'esc' }, label);

/**
 * Puts the agent in its next permission mode, as its own key does, and says which one that is, '' when its screen does not.
 * @param {{sock: string, agent: string}} session @param {{label?: string}} [o] @returns {Promise<string>}
 */
async function nextMode(session, { label = 'addon' } = {}) {
  const { mode } = getAgent(session.agent);
  if (!mode) throw new Error('this agent has no key for its mode');
  await press(session, mode.key, { label });
  await new Promise((resolve) => setTimeout(resolve, 400));   // until it has drawn that
  return /** @type {Promise<string>} */ (modeOf(session, { label }));
}

/** The permission mode the agent says it is in, '' when its screen does not say, null for an agent that has none to go through.
 *  @param {{sock: string, agent: string}} session @param {{label?: string}} [o] @returns {Promise<string|null>} */
async function modeOf(session, { label = 'addon' } = {}) {
  const { mode } = getAgent(session.agent);
  if (!mode) return null;
  const seen = await controlRequest(session.sock, 'PEEK', { lines: 6 }, { timeoutMs: 2000, label });
  const said = seen.ok ? seen.data.lines.join('\n') : '';
  const m = mode.shown.exec(said);
  return m ? m[1].trim() : mode.plain.test(said) ? 'default' : '';
}

/**
 * What the agent asks on its screen, null when it asks nothing: the question, what it is about (`detail`: a command and what
 * it is for, say), and the answers a key gives, each with what it says of it. With `terminal` it can only be answered there:
 * it takes more than one answer, or the agent's answers have no keys. An answer with `typed` goes on to ask for text.
 * @typedef {{key: string, label: string, about: string, typed: boolean}} Choice
 * `leaves`: it is one you came to with a command, and can go back from without an answer.
 * @typedef {{question: string, detail: string[], options: Choice[], terminal: boolean, leaves?: boolean}} Question
 * @param {{sock: string, agent?: string}} session @param {{label?: string}} [o] @returns {Promise<Question|null>}
 */
async function question(session, { label = 'addon' } = {}) {
  const r = await controlRequest(session.sock, 'PEEK', { lines: 50 }, { timeoutMs: 2000, label });
  if (!r.ok) return null;
  if (session.agent === 'codex') {
    const c = parseCodexPrompt(r.data.lines);
    const list = c ? null : parseCodexList(r.data.lines);
    if (list) return { question: list.question, detail: [], options: list.options.map((label, i) => ({ key: String(i + 1), label, about: list.abouts[i], typed: false })), terminal: false, leaves: true };
    if (!c) return null;
    const options = c.options.map((label, i) => ({ key: String(i + 1), label, about: '', typed: false }));
    return { question: c.question, detail: c.detail, options, terminal: options.length < 2 || c.at < 0 };
  }
  const p = parseClaudePrompt(r.data.lines);
  if (!p) return null;
  const options = p.options.map((o) => {
    const head = p.heads[o.key] || o.label;
    return { key: o.key, label: head, about: o.label.slice(head.length).trim(), typed: TYPED_OPTION_RE.test(o.label) };
  });
  // the question is the line above the answers, and what it is about all of the dialog above that, which a rule begins
  const lines = r.data.lines.map((/** @type {string} */ l) => String(l).trim());
  const asks = p.question.split('\n').pop() || '';
  const at = lines.lastIndexOf(asks);
  /** @type {string[]} */ let detail = [];
  let begun = false;
  for (let k = at - 1; asks && k >= 0 && !begun; k--) {
    begun = /^[─━═╌┄▔]{8,}/.test(lines[k]) || /^[●⏺]/.test(lines[k]);
    if (!begun) detail.unshift(lines[k].replace(/^[│┃]\s*|\s*[│┃]$/g, ''));
  }
  // with no beginning on the screen, only what is right above the question is surely about it
  if (!begun && lines.length < 50) detail = p.question.split('\n').slice(0, -1);
  return { question: asks, detail, options, terminal: p.more || p.multi };
}

/** How long an agent has to show that a key moved its choice, and how often that is looked for. */
const MOVED = { ms: 1500, every: 60 };

/**
 * Gives an answer, if the question is still the one on the agent's screen: a key pressed for one that has gone would answer
 * the next. Where answers have no keys the choice is moved to it with the arrows, each seen to have moved it, and is only then
 * confirmed.
 * @param {{sock: string, agent?: string}} session @param {Question} asked @param {string} key @param {{label?: string}} [o]
 */
async function answer(session, asked, key, { label = 'addon' } = {}) {
  const same = (/** @type {Question|null} */ q) => !!q && JSON.stringify(q) === JSON.stringify(asked);
  const changed = () => new Error('the question has changed: look again');
  if (!same(await question(session, { label }))) throw changed();
  if (session.agent !== 'codex') { await input(session, { key }, label); return; }
  const to = asked.options.findIndex((o) => o.key === key);
  const where = async () => {
    const r = await controlRequest(session.sock, 'PEEK', { lines: 50 }, { timeoutMs: 2000, label });
    const c = r.ok ? parseCodexPrompt(r.data.lines) || parseCodexList(r.data.lines) : null;
    if (!c || c.question !== asked.question || c.options.join('\n') !== asked.options.map((o) => o.label).join('\n')) throw changed();
    return c.at;
  };
  let at = await where();
  while (at !== to) {
    if (at < 0 || to < 0) throw changed();
    await press(session, at < to ? '\x1b[B' : '\x1b[A', { label });
    const was = at;
    for (const until = Date.now() + MOVED.ms; at === was;) {
      if (Date.now() > until) throw new Error('its answers could not be gone through: answer on its screen');
      await new Promise((resolve) => setTimeout(resolve, MOVED.every));
      at = await where();
    }
  }
  await input(session, { key: 'enter' }, label);
}

/** Goes back from a question that a command brought, if it is still the one there: Esc at any other time stops the agent's work.
 * @param {{sock: string, agent?: string}} session @param {Question} asked @param {{label?: string}} [o] */
async function leave(session, asked, { label = 'addon' } = {}) {
  const now = await question(session, { label });
  if (!now || !asked.leaves || JSON.stringify(now) !== JSON.stringify(asked)) throw new Error('the question has changed: look again');
  await input(session, { key: 'esc' }, label);
}

/** What reads an agent's records: for Claude, what you said while it was at work too. @param {{agent: string}} session @returns {(r: any) => import('../agents/transcript/events').TEvent[]} */
const parserOf = (session) => (session.agent === 'codex' ? parseCodexRecord : (r) => [...parseClaudeRecord(r), ...claudeQueued(r)].map(notYours));

/** What Claude is told of its own background work comes as if you had said it: it is what a command said. @param {import('../agents/transcript/events').TEvent} e @returns {import('../agents/transcript/events').TEvent} */
function notYours(e) {
  if (e.kind !== 'prompt' || !/^\s*<(?:task-notification|system-reminder)>/.test(e.text)) return e;
  const said = /<summary>([^]*?)<\/summary>/.exec(e.text);
  return { kind: 'command_output', key: e.key, text: said ? said[1].trim() : '' };
}

/** The files a conversation is in, the newest first: Codex goes on in another each time a session is opened again.
 *  @param {any} paths @param {string} agent @param {string|null} id @returns {string[]} */
function transcriptsOf(paths, agent, id) {
  if (!id) return [];
  if (agent === 'codex') return codexRollouts(path.join(paths.codexHome, 'sessions'), id);
  const file = findClaudeTranscript(paths.claudeProjectsDir, id);
  return file ? [file] : [];
}

/** The last `bytes` of a file as whole lines, and how long it is. @param {string} file @param {number} bytes @returns {{lines: string[], size: number}} */
function linesAtEnd(file, bytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const buf = Buffer.alloc(Math.min(size, bytes));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    const lines = buf.toString('utf8').split('\n');
    return { lines: buf.length < size ? lines.slice(1) : lines, size };
  } finally { fs.closeSync(fd); }
}

/** How much of a conversation is enough to begin with: so many records with something said, or so much of the file. */
const ENOUGH = { said: 40, bytes: 64 * 1024 * 1024 };
/** A record longer than this is a picture or a long output: what it says is not read, only which step it ends. */
const LONG = 256 * 1024;
const SAYS = /"type":"text"|"queued_command"|"type":"(?:Agent|User)Message"|"role":"user","content":"/;

/** The end of a conversation: as much as has enough said in it, since a few pictures can be longer than all that. @param {string} file @returns {{lines: string[], size: number, enough: boolean}} */
function endOf(file) {
  for (let bytes = TURNS_READ; ; bytes *= 4) {
    const end = linesAtEnd(file, Math.min(bytes, ENOUGH.bytes));
    const enough = end.lines.filter((l) => l.length < LONG && SAYS.test(l)).length >= ENOUGH.said;
    if (enough || end.size <= bytes || bytes >= ENOUGH.bytes) return { ...end, enough };
  }
}

/** A record of a transcript, null for a line that is none. @param {string} line @returns {any} */
function recordOfLine(line) {
  if (!line) return null;
  if (line.length > LONG) {
    const id = /"tool_use_id":"([^"]+)"/.exec(line.slice(0, 4096)) || /"tool_use_id":"([^"]+)"/.exec(line.slice(-4096));
    const uuid = /"uuid":"([^"]+)"/.exec(line.slice(-4096)) || /"uuid":"([^"]+)"/.exec(line.slice(0, 4096));
    if (id && uuid) return { type: 'user', uuid: uuid[1], message: { content: [{ type: 'tool_result', tool_use_id: id[1], content: '' }] } };
  }
  try { return JSON.parse(line); } catch { return null; }
}

/** How often it is looked whether a conversation goes on in another file. */
const OTHER_FILE_MS = 5000;

/**
 * A session's conversation as it is written: the last few MiB of it first, then what is new. Another conversation in the
 * same session, as after /clear, begins from its own start.
 */
class Conversation {
  /** @param {{agent: string}} session @param {{env?: Record<string, string|undefined>}} [o] */
  constructor(session, { env = process.env } = {}) {
    this.paths = resolvePaths(env);
    this.agent = session.agent;
    this.parse = parserOf(session);
    this.filesOf = session.agent === 'codex' ? codexFiles : claudeFiles;
    /** @type {string|null} */ this.id = null;
    /** @type {TranscriptTail|null} */ this.tail = null;
    this.lookedAt = 0;
    this.seen = new Set();
  }

  /**
   * What is new in the conversation `id` names, each with when it was (ms, 0 when it does not say), and what was done to files;
   * `anew` when it is not the one read before.
   * @param {string|null} id
   * @returns {{anew: boolean, events: (import('../agents/transcript/events').TEvent & {at: number})[],
   *            files: import('../agents/transcript/events').FileEvent[]}}
   */
  read(id) {
    let anew = false;
    if (id !== this.id) { this.id = id; this.tail = null; this.seen.clear(); anew = true; }
    /** @type {string[]} */ const lines = [];
    if (!this.tail || (this.agent === 'codex' && Date.now() - this.lookedAt > OTHER_FILE_MS)) {
      this.lookedAt = Date.now();
      const all = transcriptsOf(this.paths, this.agent, id);
      if (!all.length) return { anew, events: [], files: [] };
      try {
        if (!this.tail) {
          // what is in the files before the newest comes first, when that has little
          for (const [k, file] of all.slice(0, 6).entries()) {
            const end = endOf(file);
            // the last line may still be being written: the tail reads it once it is whole
            if (!k) { const last = end.lines.pop() || ''; this.tail = new TranscriptTail({ file, offset: end.size - Buffer.byteLength(last) }); }
            lines.unshift(...end.lines);
            if (end.enough) break;
          }
        } else if (this.tail.file !== all[0]) {
          lines.push(...this.tail.read());
          this.tail = new TranscriptTail({ file: all[0], offset: 0 });
        }
      } catch { return { anew, events: [], files: [] }; }
    }
    lines.push(.../** @type {TranscriptTail} */ (this.tail).read());
    const events = [];
    const files = [];
    for (const line of lines) {
      const r = recordOfLine(line);
      if (!r) continue;
      for (const ev of this.parse(r)) {
        if (this.seen.has(ev.key)) continue;
        this.seen.add(ev.key);
        events.push({ ...ev, at: Date.parse(r.timestamp) || 0 });
      }
      files.push(...this.filesOf(r));
    }
    return { anew, events, files };
  }
}

/** Where each conversation's files are, once found, the newest first: looking for them goes through every project. @type {Map<string, {files: string[], at: number}>} */
const found = new Map();
/** The last thing said in each file, as long as the file is as it was. @type {Map<string, {as: string, said: any}>} */
const lasts = new Map();
/** How much of the end of a transcript is read for the last thing said, and then, when what a command printed is all there is in that. */
const LAST_READ = [128 * 1024, 2 * 1024 * 1024, 16 * 1024 * 1024];

/** @param {{agent: string, sessionId: string|null}} session @param {any} paths @returns {string[]} */
function filesOf(session, paths) {
  const key = `${session.agent}:${session.sessionId}`;
  const known = found.get(key);
  if (known && known.files.length && (session.agent !== 'codex' || Date.now() - known.at < OTHER_FILE_MS) && fs.existsSync(known.files[0])) return known.files;
  const files = transcriptsOf(paths, session.agent, session.sessionId);
  found.set(key, { files, at: Date.now() });
  return files;
}

/** What a Codex file last says of a turn, as long as the file is as it was. @type {Map<string, {as: string, turn: 'begun'|'ended'|null}>} */
const turnsOf = new Map();

/** Whether a Codex file ends in a turn or after one, null when its end says neither. @param {string} file */
function lastTurn(file) {
  const st = fs.statSync(file);
  const as = `${st.mtimeMs} ${st.size}`;
  const known = turnsOf.get(file);
  if (known && known.as === as) return known.turn;
  let turn = null;
  for (const bytes of LAST_READ) {
    const { lines, size } = linesAtEnd(file, bytes);
    for (let i = lines.length - 1; i >= 0 && !turn; i--) {
      if (!/"(?:task_started|task_complete|turn_aborted)"/.test(lines[i].slice(0, 400))) continue;
      try { turn = codexTurn(JSON.parse(lines[i])); } catch { /* cut */ }
    }
    if (turn || size <= bytes) break;
  }
  if (!turn && known) turn = known.turn;
  turnsOf.set(file, { as, turn });
  return turn;
}

/** The last thing said in one file, null when nothing was. @param {string} file @param {(r: any) => import('../agents/transcript/events').TEvent[]} parse */
function lastIn(file, parse) {
  const st = fs.statSync(file);
  const as = `${st.mtimeMs} ${st.size}`;
  const known = lasts.get(file);
  if (known && known.as === as) return known.said;
  let said = null;
  for (const bytes of LAST_READ) {
    const { lines, size } = linesAtEnd(file, bytes);
    for (let i = lines.length - 1; i >= 0 && !said; i--) {
      let r;
      try { r = JSON.parse(lines[i]); } catch { continue; }
      const ev = parse(r).reverse().find((e) => e.kind === 'prompt' || e.kind === 'text' || e.kind === 'tool');
      if (!ev) continue;
      const text = ev.kind === 'tool' ? ev.about || (/^(?:Bash|shell)$/.test(ev.name) ? ev.input : `${ev.name} ${ev.input}`) : /** @type {{text: string}} */ (ev).text;
      said = { kind: ev.kind, text, key: ev.key, at: Date.parse(r.timestamp) || 0 };
    }
    if (said || size <= bytes) break;
  }
  if (!said && known) said = known.said;   // what it said before is still the last
  lasts.set(file, { as, said });
  return said;
}

/**
 * The last thing said in a session, or done, as a list of them shows it: null when nothing was.
 * @param {{agent: string, sessionId: string|null}} session @param {{env?: Record<string, string|undefined>}} [o]
 * @returns {{kind: 'prompt'|'text'|'tool', text: string, key: string, at: number}|null}
 */
function lastSaid(session, { env = process.env } = {}) {
  const parse = parserOf(session);
  try {
    for (const file of filesOf(session, resolvePaths(env)).slice(0, 6)) { const said = lastIn(file, parse); if (said) return said; }
  } catch { /* gone, or not to be read */ }
  return null;
}

/**
 * Where a text was last said in a session, by you or the agent: what is around it, in one line; null where it was not.
 * @param {{agent: string, sessionId: string|null}} session @param {string} what @param {{env?: Record<string, string|undefined>}} [o]
 * @returns {{text: string, at: number}|null}
 */
function lastSaying(session, what, { env = process.env } = {}) {
  const parse = parserOf(session);
  const low = what.toLowerCase();
  try {
    for (const file of filesOf(session, resolvePaths(env)).slice(0, 3)) {
      const { lines } = linesAtEnd(file, TURNS_READ);
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].toLowerCase().includes(low)) continue;   // only the records that have it are read
        let r;
        try { r = JSON.parse(lines[i]); } catch { continue; }
        for (const ev of parse(r)) {
          if (ev.kind !== 'text' && ev.kind !== 'prompt') continue;
          const at = ev.text.toLowerCase().indexOf(low);
          if (at < 0) continue;
          const start = Math.max(0, at - 16);
          const line = ev.text.slice(start, at + low.length + 80).replace(/\s+/g, ' ').trim();
          return { text: `${start ? '…' : ''}${line}`, at: Date.parse(r.timestamp) || 0 };
        }
      }
    }
  } catch { /* gone, or not to be read */ }
  return null;
}

/** What the agent is asked so often that a button does it. @param {{agent: string}} session */
const commandsOf = (session) => getAgent(session.agent).commands;

/** Whether a message is a command: one word after a slash, and what it is given. A path has another slash. @param {string} text */
const isCommand = (text) => /^\/[a-z][\w:.-]*(?:[ \t][^\n]*)?$/i.test(text.trim());

/** Whether an agent at work says that it does not take such a command now. @param {{sock: string, agent: string}} session @param {{label?: string}} [o] */
async function refused(session, { label = 'addon' } = {}) {
  const { refuses } = getAgent(session.agent);
  const seen = refuses ? await controlRequest(session.sock, 'PEEK', { lines: 14 }, { timeoutMs: 2000, label }) : null;
  return !!(refuses && seen && seen.ok && refuses.test(seen.data.lines.join('\n')));
}

/** What is typed in the agent's input on a screen of it, as `screen` gives that: '' when it is empty, null when something else is in its place.
 * @param {{agent: string}} session @param {string} text */
function typedOn(session, text) {
  const box = inputBox(text, getAgent(session.agent).input);
  return box && box.typed;
}

/** Whether that is a command to begin another conversation. @param {{agent: string}} session @param {string} text */
const beginsAnew = (session, text) => getAgent(session.agent).anew.includes(text.trim().split(/\s/)[0]);

/** Whether an agent says when it waits for an answer; of one that does not, what is on its screen says so. @param {{agent: string}} session */
const saysItWaits = (session) => getAgent(session.agent).capabilities.liveStatus;

/** Whether an agent has permission modes to go through. @param {{agent: string}} session */
const hasMode = (session) => !!getAgent(session.agent).mode;

/** A time as ccs says it, in the time zone of its configuration: the hour, with the day when that is not today. @param {number} ms @param {Record<string, string|undefined>} [env] @returns {string} */
function clock(ms, env = process.env) {
  if (!zone) zone = zoneOf(loadConfig(resolvePaths(env).configFile));
  const part = (/** @type {number} */ at, /** @type {Intl.DateTimeFormatOptions} */ o) => new Intl.DateTimeFormat('en-GB', { timeZone: zone || undefined, ...o }).format(at);
  const day = (/** @type {number} */ at) => part(at, { day: 'numeric', month: 'short' });
  const hour = part(ms, { hour: '2-digit', minute: '2-digit' });
  return day(ms) === day(Date.now()) ? hour : `${day(ms)}, ${hour}`;
}
/** @type {string|null} */ let zone = null;

/** Whether another add-on is on. @param {string} name @param {Record<string, string|undefined>} [env] */
const addonOn = (name, env = process.env) => enabledAddons(loadConfig(resolvePaths(env).configFile)).some((m) => m.name === name);

/**
 * Runs `ccs …` beside the add-on, with `input` for it to read: what it said, and its exit code.
 * @param {string[]} args @param {{input?: string, env?: Record<string, string|undefined>}} [o]
 * @returns {Promise<{code: number, out: string, err: string}>}
 */
function ccs(args, { input: text = '', env = process.env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CCS, ...args], { stdio: ['pipe', 'pipe', 'pipe'], env: /** @type {any} */ (env) });
    let [out, err] = ['', ''];
    child.stdout.setEncoding('utf8').on('data', (s) => { out += s; });
    child.stderr.setEncoding('utf8').on('data', (s) => { err += s; });
    child.stdin.on('error', () => {});
    child.stdin.end(text);
    child.on('error', (e) => resolve({ code: 1, out, err: e.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, out, err: err.replace(/^ccs(?: \w+)?: /gm, '').trim() }));
  });
}

/** How long the program that translates waits for more before it ends. */
const TRANSLATOR_IDLE_MS = 60000;

/**
 * Translates texts with the translate add-on, by one program that goes on while there are more: each as soon as it is done.
 * @param {{env?: Record<string, string|undefined>}} [o] @returns {{translate: (text: string, to?: 'en'|'zh') => Promise<string>, close: () => void}}
 */
function translator({ env = process.env } = {}) {
  /** @type {import('node:child_process').ChildProcess|null} */ let child = null;
  /** @type {Map<number, {resolve: (s: string) => void, reject: (e: Error) => void}>} */ let asked = new Map();
  /** @type {ReturnType<typeof setTimeout>|undefined} */ let idle;
  let n = 0;
  const start = () => {
    const mine = spawn(process.execPath, [CCS, 'translate', '--batch'], { stdio: ['pipe', 'pipe', 'pipe'], env: /** @type {any} */ (env) });
    const waiting = asked;
    let said = '';
    let half = '';
    mine.stdin.on('error', () => {});
    mine.stderr.setEncoding('utf8').on('data', (s) => { said = `${said}${s}`.slice(-2000); });
    mine.stdout.setEncoding('utf8').on('data', (s) => {
      const lines = (half + s).split('\n');
      half = lines.pop() || '';
      for (const line of lines) {
        let r;
        try { r = JSON.parse(line); } catch { continue; }
        const w = waiting.get(r.n);
        waiting.delete(r.n);
        if (w) { if (typeof r.text === 'string') w.resolve(r.text); else w.reject(new Error(r.error || 'it could not be translated')); }
      }
      rest();
    });
    const gone = () => {
      if (child === mine) { child = null; asked = new Map(); }
      const why = said.replace(/^ccs(?: \w+)?: /gm, '').trim().split('\n')[0] || 'the translation stopped';
      for (const w of waiting.values()) w.reject(new Error(why));
      waiting.clear();
    };
    mine.on('error', gone);
    mine.on('close', gone);
    return mine;
  };
  const close = () => { clearTimeout(idle); if (child && child.stdin) child.stdin.end(); };
  const rest = () => { clearTimeout(idle); if (!asked.size) { idle = setTimeout(close, TRANSLATOR_IDLE_MS); idle.unref(); } };
  return {
    close,
    translate(text, to = 'zh') {
      return new Promise((resolve, reject) => {
        clearTimeout(idle);
        if (!child || !child.stdin || child.stdin.writableEnded) { asked = new Map(); child = start(); }
        n += 1;
        asked.set(n, { resolve, reject });
        /** @type {import('node:stream').Writable} */ (child.stdin).write(`${JSON.stringify({ n, text, to })}\n`);
      });
    },
  };
}

/** Blanks as the screen has them: some are a move to the right. */
const MOVE = /\x1b\[(\d*)C/g;
const blanks = (/** @type {string} */ _, /** @type {string} */ n) => ' '.repeat(Math.min(500, Number(n) || 1));

/**
 * What is on the agent's screen, with its colours, and what has scrolled off it before that: the last `rows` rows, as text.
 * @param {{sock: string}} session @param {number} rows @param {{label?: string}} [o] @returns {Promise<string>}
 */
async function screen(session, rows, { label = 'addon' } = {}) {
  const r = await controlRequest(session.sock, 'CAPTURE', { lines: rows, ansi: true }, { timeoutMs: 2000, label });
  if (!r.ok) throw new Error(`the session did not say what is on its screen (${r.error})`);
  return r.output.toString('utf8').replace(MOVE, blanks);
}

/** The agent's input as its screen has it. @param {{sock: string, agent: string}} session @param {string} label */
const boxOf = async (session, label) => inputBox(await screen(session, 60, { label }), getAgent(session.agent).input);

/**
 * The text left unsent in the agent's input, its first row, null when there is none: what is sent to the agent goes after it, and
 * with it. What the agent suggests there is not that. @param {{sock: string, agent: string}} session @param {{label?: string}} [o]
 * @returns {Promise<string|null>}
 */
async function draftOf(session, { label = 'addon' } = {}) {
  const box = await boxOf(session, label);
  return (box && box.typed) || null;
}

/**
 * What the agent suggests to say next, in its empty input, null when it suggests nothing.
 * @param {{sock: string, agent: string}} session @param {{label?: string}} [o] @returns {Promise<string|null>}
 */
async function suggestionOf(session, { label = 'addon' } = {}) {
  const { suggests, hint } = getAgent(session.agent).input;
  const box = suggests ? await boxOf(session, label) : null;
  return box && box.quiet && !box.typed && !(hint && hint.test(box.quiet)) ? box.quiet : null;
}

/** Presses keys: what a terminal would send for them. @param {{sock: string}} session @param {string} keys @param {{label?: string}} [o] */
async function press(session, keys, { label = 'addon' } = {}) {
  const r = await controlRequest(session.sock, 'SEND', { text: keys, enter: false }, { label });
  if (!r.ok) throw new Error(`the session did not take it (${r.error})`);
}

/** How a terminal attaches to a session, one too narrow for the usual floor too. @param {{name: string, setup?: boolean}} session */
const attachArgv = (session) => [process.execPath, CCS, 'attach', session.name,
  '--shrink', ...(session.setup ? ['--allow-setup'] : [])];

/**
 * Makes this process's fetch() go through a proxy: a URL, 'none' for none, or null for the one in the environment it was
 * started with. Node's fetch speaks only http(s) proxies.
 * @param {string|null|undefined} setting
 */
function useProxy(setting) {
  if (setting) applyProxyEnv(/** @type {Record<string, string>} */ (process.env), setting);
  try { http.setGlobalProxyFromEnv(); } catch { /* a value Node cannot read leaves fetch going direct */ }
}

module.exports = { addonConfig, stateDir, currentSession, insert, editDraft, turns, useProxy, sessions, look, start, say, interrupt,
  nextMode, modeOf, hasMode, saysItWaits, question, answer, leave, Conversation, lastSaid, lastSaying, commandsOf, beginsAnew, isCommand, refused, typedOn, addonOn, ccs, clock, translator, screen, draftOf, suggestionOf, press, attachArgv, noSqliteWarning: suppressExperimentalSqliteWarning, ui };
