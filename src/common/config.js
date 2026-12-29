'use strict';
// @ts-check
/**
 * ccs configuration (`~/.config/ccs/config.json`, every key optional).
 * Rule (spec §10.5): an invalid value is reported and replaced by its default;
 * ccs never refuses to start or restore a session because of a config error.
 */
const fs = require('node:fs');
const path = require('node:path');
const { writeAtomic } = require('nmux/base/atomic');
const { HOST_DEFAULTS: HOST } = require('nmux/sdk');
const { isProxySetting, isProxyUrl, isNoProxyList } = require('./proxy.js');

/**
 * @template T
 * @param {T} obj
 * @returns {T}
 */
function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

/** Spec §10.5 plus the contract additions (snapshot.chunkBytes; restart.detectExitIntent,
 * restart.attributedExitDelayMs and input.escFlushMs are already in §10.5). */
const DEFAULTS = deepFreeze({
  schema: 'ccs.config/1',
  claude: {
    binary: 'auto',
    testedVersions: ['2.1.267'],
    themeFallback: 'light',
    runtimeDir: 'ccs',
    nameFromCwd: 'auto',
    remoteControl: true,
    // Start even though no credential is configured anywhere. Off by default: a session hosted
    // this way starts and renders, but its first API request fails, so it is for environments that
    // exercise the binary without talking to the API (CI) rather than for normal use. It does NOT
    // bypass anything -- claude's own login still gates whatever it gates.
    allowNoCredential: false,
    extraArgsAllow: ['--model', '--permission-mode', '--add-dir', '--mcp-config', '--strict-mcp-config', '--allowedTools', '--disallowedTools', '--append-system-prompt'],
  },
  codex: {
    binary: 'auto',
    testedVersions: ['0.155.0', '0.155.1'],
    // inline: Codex runs on the terminal's own screen (--no-alt-screen), as Claude does: what it says goes into the
    // terminal's scrollback and the session's history, and the terminal selects and copies it. false leaves Codex the
    // alternate screen, where it takes the mouse, selects for itself and copies only through OSC 52 (clients.osc52).
    inline: true,
    // -c can set arbitrary config keys, so it is allowlisted deliberately rather than by default.
    extraArgsAllow: ['--model', '--sandbox', '--ask-for-approval', '--add-dir', '--profile', '--search'],
  },
  defaultAgent: 'claude',
  // timezone: the TZ every hosted agent runs in, so all sessions agree on "now" whichever shell created
  // them. An IANA zone name (default: Palo Alto's), or null to keep the TZ captured from that shell.
  env: { passthrough: [], sshAuthSock: null, timezone: 'America/Los_Angeles' },
  // keep: every line a session prints is kept, with its time, after the session ends; `ccs search` and `ccs view` read it.
  history: { keep: true },
  // bar: a bar on a terminal's last row says ccs, the session, who is attached, how to detach, and the date and time in
  // env.timezone; the session scrolls above it, into the terminal's own scrollback. dayLines: each new day starts with a line
  // saying so. nerdFont: whether the bar's buttons have a Nerd Font's icons and round ends: 'auto' is where a terminal is known to
  // show them (`ccs font`), and true or false the same for every one; a terminal has them from when it attaches. (watermark, the faint picture the bar replaced, is still accepted and does nothing.)
  overlay: { bar: true, dayLines: true, nerdFont: 'auto' },
  // follow: running sessions go on under a newly installed ccs by themselves, their agents undisturbed (src/ccsd/follow.js).
  update: { follow: true },
  // src/common/proxy.js: a URL, 'none', or null (keep the shell's). `ccs proxy` edits these.
  proxy: { session: null, feishu: null, noProxy: null },
  // Claude's UI does not survive a narrow terminal or a resize storm, and a shared session should not jump about. A
  // phone's keyboard leaves its terminal a dozen rows or fewer, where Claude's prompt still fits: 8 rows are enough.
  size: { ...HOST.size, floorCols: 50, hardMinCols: 40, floorRows: 8, maxCols: 240, maxRows: 150,
    shrinkDebounceMs: 100, shrinkMaxWaitMs: 400, growDebounceMs: 2000, growMinCols: 4, growMinRows: 2 },
  snapshot: { ...HOST.snapshot },
  // osc52: which of an agent's clipboard writes (OSC 52) a terminal is given, read at attach: 'last-typist', those made while
  // it is the terminal that typed last, 'all', or 'none'. None unless asked for: the nmux package's default says
  // 'last-typist', and only its binary passes any on.
  clients: { ...HOST.clients, dropMs: 60000, osc52: 'none' },
  input: { ...HOST.input, exitGuardMarginMs: 1000 },
  restart: {
    onUnplannedExit: true, cleanExitCountdownSec: 5, backoffSec: [2, 10, 30, 60, 120], maxUnplanned: 5, windowMin: 15,
    detectExitIntent: true, attributedExitDelayMs: 500,
  },
  start: { staggerMs: 8000, readyTimeoutMs: 60000, sessionJsonSlowMs: 60000 },
  stop: { ...HOST.stop, exitWaitMs: 15000, exitWaitMaxMs: 60000 },
  holder: { ...HOST.holder, sessiondGiveUpAfter: 10, unresponsiveTermSec: 300 },
  preflight: { secondWriterRemoteWindowSec: 120 },
  registry: { nfsTimeoutMs: 10000 },
  notices: { bellOnNeedsYou: true },
  logs: { maxBytes: 5242880, keep: 3 },
  // Programs beside ccs that it runs and never loads (src/addon/host.js). leader: the key before an add-on's key while
  // attached (agents take every key, so none is taken without it). Each add-on has a section of its own, by its name,
  // which the add-on checks: { "translate": { "enabled": true, … } }.
  // `ccs phone` is what ccs opens on a phone (src/cli/phone.js), and nothing anywhere else.
  addons: { leader: 'C-]', phone: { enabled: true } },
});

/** @typedef {typeof DEFAULTS} Config */

// ---- leaf validators -----------------------------------------------------------
/** @param {number} lo @param {number} hi */
const int = (lo, hi) => (/** @type {unknown} */ v) => Number.isSafeInteger(v) && /** @type {number} */ (v) >= lo && /** @type {number} */ (v) <= hi;
const bool = (/** @type {unknown} */ v) => typeof v === 'boolean';
/** @param {...unknown} vals */
const oneOf = (...vals) => (/** @type {unknown} */ v) => vals.includes(v);
/** @param {(v: unknown) => boolean} item @param {number} [min] */
const arrayOf = (item, min = 0) => (/** @type {unknown} */ v) => Array.isArray(v) && v.length >= min && v.every(item);
const nonEmptyString = (/** @type {unknown} */ v) => typeof v === 'string' && v.length > 0;
const MS_HOUR = 3600000;

/**
 * An IANA zone name the runtime knows ('America/Los_Angeles', 'UTC', 'Etc/GMT+8'). Every part of an IANA
 * name starts with a capital letter; the shape check enforces it because Intl accepts any case, while the C
 * library looks the name up as a case-sensitive file and silently runs a miss as UTC.
 * @param {unknown} v
 */
function isTimeZone(v) {
  if (typeof v !== 'string' || !/^[A-Z][A-Za-z0-9_+-]*(\/[A-Z][A-Za-z0-9_+-]*)*$/.test(v)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: v }); return true; } catch { return false; }
}

/** @type {Record<string, (v: unknown) => boolean>} */
const LEAVES = {
  'schema': oneOf('ccs.config/1'),
  'claude.binary': (v) => v === 'auto' || (typeof v === 'string' && v.startsWith('/')),
  'claude.testedVersions': arrayOf((v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)),
  'claude.themeFallback': (v) => nonEmptyString(v) && v !== 'auto',
  'claude.runtimeDir': oneOf('ccs', 'system'),
  'claude.nameFromCwd': oneOf('auto', true, false),
  'claude.remoteControl': bool,
  'claude.allowNoCredential': bool,
  'claude.extraArgsAllow': arrayOf((v) => typeof v === 'string' && /^--[A-Za-z][A-Za-z0-9-]*$/.test(v)),
  'codex.binary': (v) => v === 'auto' || (typeof v === 'string' && v.startsWith('/')),
  'codex.testedVersions': arrayOf((v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)),
  'codex.inline': bool,
  'codex.extraArgsAllow': arrayOf((v) => typeof v === 'string' && /^--[A-Za-z][A-Za-z0-9-]*$/.test(v)),
  // Validated against the registry so a typo in config fails at load, not at the next `ccs new`.
  'defaultAgent': (v) => typeof v === 'string' && require('../agents/index.js').KNOWN_AGENTS.includes(v),
  'env.passthrough': arrayOf((v) => typeof v === 'string' && /^[A-Za-z_*][A-Za-z0-9_*]*$/.test(v)),
  'env.sshAuthSock': (v) => v === null || (typeof v === 'string' && v.startsWith('/')),
  'env.timezone': (v) => v === null || isTimeZone(v),
  'history.keep': bool,
  'overlay.bar': bool,
  'overlay.watermark': bool,
  'overlay.dayLines': bool,
  'overlay.nerdFont': (v) => v === 'auto' || bool(v),
  'update.follow': bool,
  'proxy.session': isProxySetting,
  // The Feishu SDK speaks only http(s) proxies.
  'proxy.feishu': (v) => v === null || v === 'none' || (isProxyUrl(v) && /^https?:/.test(v)),
  'proxy.noProxy': (v) => v === null || isNoProxyList(v),
  'size.floorCols': int(40, 240),
  'size.hardMinCols': int(20, 240),
  'size.floorRows': int(5, 150),
  'size.maxCols': int(40, 240),
  'size.maxRows': int(10, 150),
  'size.defaultCols': int(40, 240),
  'size.defaultRows': int(10, 150),
  'size.shrinkDebounceMs': int(0, 10000),
  'size.shrinkMaxWaitMs': int(0, 60000),
  'size.growDebounceMs': int(0, 60000),
  'size.growMinCols': int(0, 240),
  'size.growMinRows': int(0, 150),
  'size.joinRepaintWaitMs': int(0, 10000),
  'size.growResetCheckMs': int(0, 10000),
  'snapshot.scrollback': int(0, 100000),
  'snapshot.joinHistory': (v) => v === 'all' || int(0, 100000)(v),
  'snapshot.snapshotTimeoutMs': int(1000, 600000),
  'snapshot.chunkBytes': int(1024, 1048576),
  'clients.pingMs': int(1000, 60000),
  'clients.stallMs': int(1000, MS_HOUR),
  'clients.dropMs': int(1000, MS_HOUR),
  'clients.queueCapBytes': int(65536, 67108864),
  'clients.rejoinMax': int(0, 100),
  'clients.rejoinWindowMs': int(0, 24 * MS_HOUR),
  'clients.osc52': oneOf('last-typist', 'all', 'none'),
  'clients.dsrProbe': bool,
  'input.escFlushMs': int(1, 1000),
  'input.escHoldMs': int(0, 1000),
  'input.escHoldMaxMs': int(0, 60000),
  'input.exitGuardMarginMs': int(0, 10000),
  'input.crossClientEscMs': int(0, 10000),
  'input.answerCollisionMs': int(0, 10000),
  'input.pasteIdleCloseMs': int(100, 60000),
  'restart.onUnplannedExit': bool,
  'restart.cleanExitCountdownSec': int(0, 600),
  'restart.backoffSec': arrayOf(int(0, 3600), 1),
  'restart.maxUnplanned': int(1, 100),
  'restart.windowMin': int(1, 1440),
  'restart.detectExitIntent': bool,
  'restart.attributedExitDelayMs': int(0, 60000),
  'start.staggerMs': int(0, 600000),
  'start.readyTimeoutMs': int(1000, 600000),
  'start.sessionJsonSlowMs': int(1000, 600000),
  'stop.exitWaitMs': int(0, 600000),
  'stop.exitWaitMaxMs': int(0, 600000),
  'stop.hangupWaitMs': int(0, 600000),
  'stop.termWaitMs': int(0, 600000),
  'holder.ringBytes': int(65536, 268435456),
  'holder.sessiondGiveUpAfter': int(1, 1000),
  'holder.unresponsiveTermSec': int(0, 86400),
  'preflight.secondWriterRemoteWindowSec': int(0, 86400),
  'registry.nfsTimeoutMs': int(1000, 600000),
  'notices.bellOnNeedsYou': bool,
  'logs.maxBytes': int(4096, 1073741824),
  'logs.keep': int(0, 100),
  'addons.leader': (v) => v === null || (typeof v === 'string' && /^(?:[CM]-)?\S$/.test(v)),
};

const isPlainObject = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Load and validate the config file. Missing file => DEFAULTS. Unreadable or
 * unparsable file, or a non-object root => onInvalid('(root)', <reason>) and DEFAULTS.
 * Each invalid leaf (wrong type, out of range) or unknown key => onInvalid(dottedKey, value)
 * and the default for that leaf. Never throws.
 * @param {string} file
 * @param {(key: string, value: unknown) => void} [onInvalid]
 * @returns {Config}
 */
function loadConfig(file, onInvalid = () => {}) {
  const report = (/** @type {string} */ k, /** @type {unknown} */ v) => {
    try { onInvalid(k, v); } catch { /* a reporting callback must not break loading */ }
  };
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') report('(root)', String(/** @type {Error} */ (err).message));
    return DEFAULTS;
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    report('(root)', String(/** @type {Error} */ (err).message));
    return DEFAULTS;
  }
  if (!isPlainObject(raw)) {
    report('(root)', raw);
    return DEFAULTS;
  }
  /** @type {any} */
  const out = structuredClone(DEFAULTS);
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(DEFAULTS, key)) { report(key, value); continue; }
    if (!isPlainObject(/** @type {any} */ (DEFAULTS)[key])) {
      // Top-level scalar (e.g. schema, defaultAgent): validated directly, not per-leaf.
      const check = LEAVES[key];
      if (check && check(value)) out[key] = structuredClone(value); else report(key, value);
      continue;
    }
    if (!isPlainObject(value)) { report(key, value); continue; }
    for (const [leaf, leafValue] of Object.entries(value)) {
      const dotted = `${key}.${leaf}`;
      // an add-on's own section is checked by the add-on
      const check = LEAVES[dotted] || (key === 'addons' ? isPlainObject : undefined);
      if (!check || !check(leafValue)) { report(dotted, leafValue); continue; }
      out[key][leaf] = structuredClone(leafValue);
    }
  }
  return deepFreeze(out);
}

/**
 * Set one `section.leaf` in the config file, keeping every other key as written. `undefined` removes
 * the leaf (back to its default). Throws on a value the loader would reject, or on a file that is not
 * a JSON object (it is never overwritten then).
 * @param {string} file @param {string} dotted @param {unknown} value
 */
function setConfigValue(file, dotted, value) {
  const check = LEAVES[dotted];
  const [section, leaf] = dotted.split('.');
  if (!check || !leaf) throw new Error(`unknown config key ${dotted}`);
  if (value !== undefined && !check(value)) throw new Error(`invalid value for ${dotted}: ${JSON.stringify(value)}`);
  /** @type {any} */
  let raw = { schema: DEFAULTS.schema };
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
  }
  if (text !== null) {
    try { raw = JSON.parse(text); } catch (err) { throw new Error(`${file} is not valid JSON (${/** @type {Error} */ (err).message}); fix it by hand first`); }
    if (!isPlainObject(raw)) throw new Error(`${file} is not a JSON object; fix it by hand first`);
  }
  if (!isPlainObject(raw[section])) raw[section] = {};
  if (value === undefined) delete raw[section][leaf]; else raw[section][leaf] = value;
  if (!Object.keys(raw[section]).length) delete raw[section];
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeAtomic(file, raw, { mode: 0o600 });
}

module.exports = { DEFAULTS, loadConfig, setConfigValue };
