'use strict';
// @ts-check
/** A phone's terminal with `ccs phone` in it, beside one at a desk, on real sessions of a stand-in for Claude: what it shows, and taps. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeCcsEnv, runCcs, REPO } = require('./ccsenv.js');
const { spawnInTerminal } = require('./ptyterm.js');

const CCS = path.join(REPO, 'bin/ccs.js');
const text = async (/** @type {any} */ term) => (await term.screen()).join('\n');
/** What the screen says, whatever row each word is on. @param {any} term */
const words = async (term) => (await text(term)).replace(/\s+/g, ' ');

/** Waits until the screen, and not what scrolled off it, shows this. @param {any} term @param {RegExp} re @param {boolean} [gone] @param {(term: any) => Promise<string>} [read] */
async function shows(term, re, gone = false, read = text) {
  const deadline = Date.now() + 15000;
  while (re.test(await read(term)) === gone) {
    if (Date.now() > deadline) throw new Error(`${gone ? 'still' : 'not'} on the screen: ${re}\n${await text(term)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Taps what the screen shows there, as a finger does: down and up, once it has been there long enough to be seen. @param {any} term @param {RegExp} re */
async function tap(term, re) {
  let lines;
  let last = '';
  for (let since = Date.now(); Date.now() - since < 700;) {
    await shows(term, re);
    lines = await term.screen();
    const row = `${lines.findIndex((/** @type {string} */ l) => re.test(l))} ${lines.find((/** @type {string} */ l) => re.test(l))}`;
    if (row !== last) { last = row; since = Date.now(); }
    await new Promise((r) => setTimeout(r, 50));
  }
  const y = lines.findIndex((/** @type {string} */ l) => re.test(l));
  const x = /** @type {any} */ (re.exec(lines[y])).index + 1;
  term.write(`\x1b[<0;${x + 1};${y + 1}M\x1b[<0;${x + 1};${y + 1}m`);
}

/** A stand-in for Codex with its list of answers, which the arrows go through and Enter confirms: it writes down what was chosen. */
const CODEX = `#!/usr/bin/env node
const fs = require('fs'), path = require('path');
const all = ['Yes, just this once', "Yes, and don't ask again for this command in this session", 'No, and tell Codex what to do differently'];
let at = 0;
const draw = () => process.stdout.write('\\x1b[H\\x1b[2JCodex\\r\\n\\r\\n  Would you like to run the following command?\\r\\n\\r\\n  $ npm test\\r\\n\\r\\n' + all.map((l, i) => (i === at ? '\\u203a ' : '  ') + l).join('\\r\\n') + '\\r\\n\\r\\n  Enter to confirm, Esc to cancel');
draw();
process.stdin.setRawMode(true);
let done = false;
process.stdin.on('data', (d) => {
  const s = d.toString();
  if (done) return;
  if (s === '\\x1b[B') at = Math.min(2, at + 1);
  else if (s === '\\x1b[A') at = Math.max(0, at - 1);
  else if (s === '\\r') { done = true; fs.writeFileSync(path.join(process.env.HOME, 'codex-chose-' + process.pid), all[at]); process.stdout.write('\\x1b[H\\x1b[2J\\u203a '); return; }
  setTimeout(draw, 120);
});
for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
`;

/** @param {import('node:test').TestContext} t @param {{claude?: object, config?: object}} [o] */
async function setup(t, { claude = {}, config = {} } = {}) {
  const ctx = makeCcsEnv(t, { config });
  if (Object.keys(claude).length) fs.writeFileSync(path.join(ctx.home, 'echoclaude.json'), JSON.stringify(claude));
  const desk = spawnInTerminal({ file: process.execPath, args: [CCS, 'new', 'desk'], env: ctx.env, cwd: ctx.work, cols: 120, rows: 40 });
  t.after(() => desk.kill());
  await desk.waitText(/history line 40/, 30000);
  assert.equal((await runCcs(ctx, ['new', 'other', '--no-attach'])).code, 0);
  const rows = JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout);
  const row = (/** @type {string} */ name) => rows.find((/** @type {any} */ r) => r.name === name);
  const dir = path.join(ctx.home, '.claude', 'projects', 'work');
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  /** Puts a record in a session's conversation, as Claude does. */
  const says = (/** @type {string} */ name, /** @type {string} */ type, /** @type {any} */ content, /** @type {object} */ more = {}) => fs.appendFileSync(path.join(dir, `${row(name).sessionId}.jsonl`),
    `${JSON.stringify({ type, uuid: `u${n++}`, timestamp: new Date().toISOString(), message: { content }, ...more })}\n`);
  const phone = spawnInTerminal({ file: process.execPath, args: [CCS, 'phone'], env: ctx.env, cwd: ctx.work, cols: 59, rows: 31 });
  t.after(() => phone.kill());
  return { ctx, desk, phone, row, says };
}

module.exports = { CCS, CODEX, setup, shows, tap, text, words };
