'use strict';
// A tiny stand-in for `claude`, used by plan-03 tests through CCS_CLAUDE_BIN (via a sh wrapper).
// Deterministic by construction: it never emits RIS, ED2 or ED3, so tests can assert that the attach
// client itself never emits them. It:
//  - writes $HOME/.claude/sessions/<pid>.json with a real procStart and pidDomain (claudewatch accepts it)
//  - prints `echoclaude <name> <sessionId>` and `history line 1..N`, then a `❯ ` prompt
//  - raw mode; echoes printable characters, UTF-8 too, a bracketed paste as if typed; on CR prints `RECEIVED: <line>`; exits 0 on the line `/exit`
//  - Ctrl+G edits the line as Claude does: in $VISUAL or else $EDITOR, split on spaces, with a file holding it last,
//    which is the line afterwards unless the editor failed; prints `EDITED: <line>`
//  - Shift+Tab says the mode it is in then, in a row of its own, as Claude does
//  - records argv/env/cwd to $HOME/echoclaude-<pid>.json
//  - the line `/ask` has it ask for a permission as Claude does, and say in its session file that it waits: 1, 2 or 3 answers,
//    and it prints `ANSWER: <key>`; Esc prints `KEY: 1b`
//  - options from $HOME/echoclaude.json: {"historyLines": 40, "frame": false, "askMs": 0}; it asks `askMs` after `/ask`; with `frame` its prompt is a box it draws again
//    after every key and every change of size, by moves relative to its cursor, which it leaves on an empty row below, as Claude does
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const arg = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const sessionId = arg('--session-id') || arg('--resume') || crypto.randomUUID();
const name = arg('-n') || 'echo';
const home = process.env.HOME || os.homedir();
let opts = {};
try { opts = JSON.parse(fs.readFileSync(path.join(home, 'echoclaude.json'), 'utf8')); } catch { /* defaults */ }
const historyLines = Number.isInteger(opts.historyLines) ? opts.historyLines : 40;

// Read this process's identity through the platform seam, so this fake reports the same procStart
// and pidDomain a real claude would on this platform (/proc on Linux, libproc on macOS) and writes
// the bare literal 'darwin' as its pidDomain on macOS. See parsePidDomain.
const procinfo = require('../../src/common/procinfo.js');
const procStart = procinfo.procStart(process.pid);
const machineId = procinfo.machineId();
const PID_NS = procinfo.pidNs(process.pid);
const pidDomain = PID_NS === null ? 'darwin' : `linux:${machineId}:pid:[${PID_NS}]`;
const sessDir = path.join(home, '.claude', 'sessions');
const sessFile = path.join(sessDir, `${process.pid}.json`);

try { fs.writeFileSync(path.join(home, `echoclaude-${process.pid}.json`), JSON.stringify({ argv, env: process.env, cwd: process.cwd() })); } catch { /* best effort */ }

function writeSessionJson(status, waitingFor) {
  fs.mkdirSync(sessDir, { recursive: true });
  const now = Date.now();
  const tmp = `${sessFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({
    pid: process.pid, sessionId, cwd: process.cwd(), startedAt: now, procStart, version: 'echoclaude',
    kind: 'interactive', entrypoint: 'cli', pidDomain,
    messagingSocketPath: path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'cc-socks', `${process.pid}.sock`),
    name, nameSource: 'user', status, ...(waitingFor ? { waitingFor } : {}), updatedAt: now, statusUpdatedAt: now,
  }));
  fs.renameSync(tmp, sessFile);
}
function cleanup() { try { fs.unlinkSync(sessFile); } catch { /* gone */ } }
function quit(code) { cleanup(); process.exit(code); }

const out = (s) => process.stdout.write(s);
out(`echoclaude ${name} ${sessionId}\r\n`);
for (let i = 1; i <= historyLines; i++) out(`history line ${i}\r\n`);
const RULE = '─'.repeat(20);
/** What it suggests to say next, dim, its cursor on the first character, and folded as a terminal is wide. */
const ghost = () => { const [a, ...more] = opts.suggest; return `\x1b[7m${a}\x1b[0;2m${more.join('')}\x1b[0m`; };
const box = () => [`${RULE} prompt`, `❯ ${line || (opts.suggest ? ghost() : '')}`, RULE, '  model', '  mode'];
const drawBox = () => out(`${box().join('\r\n')}\r\n`);
/** The box again, below what is said now. @param {string} [said] */
const redraw = (said = '') => { out(`\x1b[2K${'\x1b[1A\x1b[2K'.repeat(box().length)}${said}`); drawBox(); };
let line = '';
if (opts.frame) {
  drawBox();
  process.on('SIGWINCH', () => redraw());
} else {
  out('❯ ');
}
if (process.stdin.isTTY) process.stdin.setRawMode(true);
setTimeout(() => writeSessionJson('idle'), 100);

/** Ctrl+G. */
function editLine() {
  const named = process.env.VISUAL || process.env.EDITOR;
  if (!named) return;
  const file = path.join(os.tmpdir(), `claude-prompt-${process.pid}-${Date.now()}.md`);
  fs.writeFileSync(file, line);
  const [program, ...args] = named.split(/\s+/).filter(Boolean);
  process.stdin.pause();
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  const r = require('child_process').spawnSync(program, [...args, file], { stdio: 'inherit' });
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  if (r.status === 0) line = fs.readFileSync(file, 'utf8').replace(/\n+$/, '');
  fs.rmSync(file, { force: true });
  out(`\r\nEDITED: ${line}\r\n❯ ${line}`);
}

let asking = false;
/** Its dialog for a permission. */
function ask() {
  asking = true;
  out(`${'─'.repeat(40)}\r\nBash command\r\n\r\n  rm -r build\r\n\r\nDo you want to proceed?\r\n❯ 1. Yes\r\n  2. Yes, and don't ask again\r\n  3. No\r\n`);
  writeSessionJson('waiting', 'permission prompt');
}

const decoder = new (require('string_decoder').StringDecoder)('utf8');
process.stdin.on('data', (data) => {
  for (const ch of decoder.write(data).replace(/\x1b\[20[01]~/g, '')) {
    const b = /** @type {number} */ (ch.codePointAt(0));
    if (asking) {
      if (b < 0x31 || b > 0x33) continue;
      asking = false;
      out(`\x1b[2J\x1b[HANSWER: ${ch}\r\n${RULE}\r\n❯ `);                          // its input is back, under its rule
      writeSessionJson('idle');
    } else if (opts.frame) {
      const said = b === 0x0d ? `RECEIVED: ${line}\r\n` : '';
      if (b === 0x0d) line = '';
      else if (b >= 0x20 && b !== 0x7f) line += ch;
      redraw(said);
    } else if (b === 0x07) {
      editLine();
    } else if (b === 0x0d) {
      out(`\r\nRECEIVED: ${line}\r\n`);
      if (line === '/exit') return quit(0);
      if (line === '/ask') { line = ''; if (opts.askMs) setTimeout(ask, opts.askMs); else ask(); continue; }
      line = '';
      out('❯ ');
    } else if (b === 0x7f || b === 0x08) {
      if (line.length) { line = [...line].slice(0, -1).join(''); out('\b \b'); }
    } else if (b >= 0x20 && b !== 0x7f) {
      line += ch;
      out(ch);
    } else {
      if (data.includes('\x1b[Z')) { out('\r\nKEY: 1b\r\n  ⏸ plan mode on · 2 shells\r\n❯ '); break; }
      out(`\r\nKEY: ${b.toString(16).padStart(2, '0')}\r\n❯ ${line}`);
    }
  }
});
process.stdin.on('end', () => quit(0));
for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => quit(0));
