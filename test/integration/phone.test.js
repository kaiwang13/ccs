'use strict';
// @ts-check
/**
 * `ccs phone` in a terminal the size of a phone's, on real sessions of a stand-in for Claude: found, opened, written to,
 * answered and left by taps, and by keys alone, their files read, while a terminal at a desk keeps its size.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { makeCcsEnv, runCcs, REPO } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');
const { startFakeOpenAI } = require('../helpers/fakeopenai.js');

test.after(() => closeNfsWorker());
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

test('by taps: a session is opened, read, written to and answered, and the terminal at the desk keeps its size', { timeout: 90000 }, async (t) => {
  const { ctx, desk, phone, says } = await setup(t);
  await shows(phone, /All 2/);
  says('desk', 'user', 'what I asked at the desk');
  says('desk', 'assistant', [{ type: 'text', text: 'It is **done**, all of it.' }]);
  await shows(phone, /It is done, all of it\./);              // the list has what was said last

  await tap(phone, /It is done/);
  await shows(phone, /what I asked at the desk/);
  says('desk', 'assistant', [{ type: 'text', text: 'And one thing more.' }]);
  await shows(phone, /And one thing more\./);

  phone.write('from the phone');
  await shows(phone, /from the phone/);
  await tap(phone, /↑/);
  await desk.waitText(/RECEIVED: from the phone/, 10000);
  await shows(phone, /Message Claude/);
  assert.doesNotMatch(await text(phone), /Commands|Commit it/);  // what is seldom wanted is a tap further on
  await tap(phone, /⋮/);
  await tap(phone, /Commands/);
  await tap(phone, /Commit it/);                               // a short reply, which can be undone
  await tap(phone, /Undo/);
  await shows(phone, /Not sent/);
  await tap(phone, /⋮/);
  await tap(phone, /Commands/);
  await tap(phone, /Continue/);
  await desk.waitText(/RECEIVED: continue/, 10000);
  assert.doesNotMatch((await desk.lines()).join('\n'), /Commit it/);

  phone.write('/ask');
  await shows(phone, /\/ask/);
  phone.write('\r');
  await shows(phone, /Do you want to proceed\?/);
  assert.match(await text(phone), /rm -r build/);              // what it is about
  await tap(phone, /Yes, and don't ask again/);
  await desk.waitText(/ANSWER: 2/, 10000);
  await shows(phone, /You answered/);

  await tap(phone, /‹/);
  await shows(phone, /All 2/);
  desk.write('/ask\r');                                        // answered from the list
  await shows(phone, /rm -r build/);
  await tap(phone, /No /);
  await shows(phone, /Sending “No → desk”/);
  await desk.waitText(/ANSWER: 3/, 10000);
  await shows(phone, /Needs you 1/, true);
  const [now] = JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout).filter((/** @type {any} */ r) => r.name === 'desk');
  assert.equal(now.clients, 1);
  assert.ok(now.pty.cols >= 119, `the desk's terminal was narrowed to ${now.pty.cols}`);
});

test('text left unsent at the desk is never sent without a word: a message goes with it at a second tap, a command not at all', { timeout: 90000 }, async (t) => {
  const { desk, phone } = await setup(t, { claude: { frame: true } });
  await tap(phone, /desk/);
  await shows(phone, /Message Claude/);
  desk.write('half a thought');
  await desk.waitText(/❯ half a thought/, 10000);
  phone.write('from the phone\r');
  await shows(phone, /Unsent text is in its box: “half a thought”\. Tap send again to send both/, false, words);
  assert.match(await text(phone), /▐ from the phone/);      // it is still in the box
  assert.doesNotMatch(await text(desk), /RECEIVED/);
  await tap(phone, /⋮/);
  await tap(phone, /Commands/);
  await tap(phone, /Compact it/);
  await shows(phone, /Send or clear it first, on its screen/, false, words);
  assert.doesNotMatch(await text(desk), /RECEIVED|compact/);
  await tap(phone, /↑/);
  await shows(phone, /Tap send again to send both/, false, words);
  await tap(phone, /↑/);
  await desk.waitText(/RECEIVED: half a thoughtfrom the phone/, 10000);
});

test('files: what the agent changed, read and named opens in a tab, text only, and stays as it is on the disk', { timeout: 90000 }, async (t) => {
  const { ctx, phone, says } = await setup(t);
  const at = (/** @type {string} */ f) => path.join(ctx.work, f);
  fs.mkdirSync(at('docs'));
  fs.writeFileSync(at('docs/report.md'), '# The report\n\nIt is **ready**.\n');
  fs.writeFileSync(at('code.js'), 'const one = 1;\nconst two = 22;\n');
  fs.writeFileSync(at('photo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
  says('desk', 'user', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }], { toolUseResult: { filePath: at('code.js'), oldString: '2', newString: '22', originalFile: 'x',
    structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' const one = 1;', '-const two = 2;', '+const two = 22;'] }] } });
  says('desk', 'assistant', [{ type: 'text', text: 'What I found is in docs/report.md, and there is photo.png too.' }]);
  await tap(phone, /desk/);
  await tap(phone, /docs\/report\.md .*Preview/);
  await shows(phone, /The report\s*\n\s*\n {2}It is ready\./);
  fs.writeFileSync(at('docs/report.md'), '# The report\n\nIt is longer now.\n');
  await shows(phone, /It is longer now\./);
  await tap(phone, /⋮/);
  await tap(phone, /Its source/);
  await shows(phone, /1 {2}# The report/);
  await tap(phone, /‹/);                                       // to where it was opened
  await shows(phone, /What I found is in/);

  await tap(phone, /Files 1/);
  await shows(phone, /Changed here/);
  await tap(phone, /code\.js/);
  await shows(phone, /2 \+ const two = 22;/);
  assert.match(await text(phone), /- const two = 2;/);
  await tap(phone, /Whole file/);
  await shows(phone, /2 {2}const two = 22;/);
  await tap(phone, /Ask/);
  await shows(phone, /About code\.js:/);

  await tap(phone, /Files 1/);
  await shows(phone, /code\.js +\+1/);
  await tap(phone, /photo\.png/);
  await shows(phone, /This is not a text file/);
  phone.write('\x1b');
  await shows(phone, /code\.js +\+1/);
  phone.write('repo');                                         // found by its name
  await shows(phone, /code\.js/, true);
  phone.write('\r');
  await shows(phone, /1 {2}# The report/);                     // as it was left
});

test('by keys a phone has: what was said is found, a question answered, and ccs phone left', { timeout: 90000 }, async (t) => {
  const { desk, phone, says } = await setup(t);
  says('desk', 'assistant', [{ type: 'text', text: 'The answer has a pangolin in it.' }]);
  says('desk', 'assistant', [{ type: 'text', text: 'And then something else.' }]);
  await shows(phone, /And then something else/);
  phone.write('pangolin');
  await shows(phone, /Said in a conversation/);
  await shows(phone, /has a pangolin in it/);
  phone.write('\x1b[B\r');
  await shows(phone, /And then something else/);
  desk.write('/ask\r');
  await shows(phone, /Do you want to proceed/);
  phone.write('\x1b[B');            // to the first answer, the second, the third
  phone.write('\x1b[B');
  phone.write('\x1b[B\r');
  await desk.waitText(/ANSWER: 3/, 10000);
  await shows(phone, /Message Claude/);
  phone.resize(59, 52);
  await shows(phone, /‹ {2}[●•·!×] desk .*Chat/);
  phone.write('\x1b');
  await shows(phone, /All 2/);
  phone.write('\x03');
  assert.equal((await phone.exited).exitCode, 0);
});

test('on the agent\'s own screen keys go to it as they are; from there a terminal attaches, and gives the phone back', { timeout: 90000 }, async (t) => {
  const { desk, phone } = await setup(t);
  await tap(phone, /desk/);
  await tap(phone, /⋮/);
  await tap(phone, /Change the mode\b/);
  await desk.waitText(/KEY: 1b/, 10000);
  await shows(phone, /Its mode is plan now/);
  await tap(phone, /⋮/);
  await tap(phone, /Its own screen/);
  await shows(phone, /KEY: 1b/);
  phone.write('typed here');
  await shows(phone, /❯ .*typed here/);
  phone.write('\r');
  await desk.waitText(/RECEIVED: .*typed here/, 10000);
  await shows(phone, /RECEIVED: .*typed here/);
  phone.write('\x1b[<64;9;20M'.repeat(30));       // a swipe down: what is above it
  await shows(phone, /history line 9\b/);

  await tap(phone, /Real terminal/);
  await shows(phone, /its own screen/, true);
  await shows(phone, /RECEIVED: .*typed here/);
  phone.write('\x1a');
  await shows(phone, /its own screen/);
  await tap(phone, /‹/);
  await shows(phone, /Message Claude/);
});

test('sessions are begun, stopped at a second tap, and started again', { timeout: 120000 }, async (t) => {
  const { ctx, phone } = await setup(t);
  const state = async (/** @type {string} */ name) => (JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout).find((/** @type {any} */ r) => r.name === name) || {}).lifecycle;
  await shows(phone, /All 2/);
  await tap(phone, /\+/);
  await shows(phone, /New session/);
  phone.write('the first thing to do');           // its folder and a name for it are there already
  await tap(phone, /Start/);
  await shows(phone, /‹ {2}[●•·!×] work ⌄ +▐/);
  await tap(phone, /⋮/);
  await tap(phone, /Its own screen/);
  await shows(phone, /RECEIVED: the first thing to do/);
  await tap(phone, /‹/);
  await tap(phone, /⋮/);
  await tap(phone, /Stop the session/);
  await shows(phone, /tap again to do it/);
  assert.equal(await state('work'), 'RUNNING');
  await tap(phone, /Stop the session/);
  await shows(phone, /Start it again/);
  assert.equal(await state('work'), 'STOPPED');
  await tap(phone, /Start it again/);
  await shows(phone, /‹ {2}[●•·!×] work ⌄ +▐/);
  await shows(phone, /Message Claude/);
  assert.equal(await state('work'), 'RUNNING');

  await tap(phone, /work/);                       // its name leads to those you were in last, a draft kept in each
  await shows(phone, /Go on in/);
  await tap(phone, /desk/);
  await shows(phone, /‹ {2}[●•·!×] desk/);
  phone.write('half written');
  await shows(phone, /half written/);
  await tap(phone, /desk/);
  await tap(phone, /work/);
  await shows(phone, /‹ {2}[●•·!×] work/);
  await tap(phone, /work/);
  await tap(phone, /desk/);
  await shows(phone, /half written/);
});

test('answers and files are read in Chinese, and what is written in it goes out in English', { timeout: 90000 }, async (t) => {
  const api = await startFakeOpenAI({ reply: (/** @type {string} */ said, /** @type {string} */ system) => (/into Simplified Chinese/.test(system) ? `中(${said.replace(/^#+ /, '')})` : `EN(${said})`) });
  t.after(() => api.close());
  const { ctx, desk, phone, says } = await setup(t, { config: { addons: { translate: { enabled: true, provider: { baseUrl: api.baseUrl, model: 'm' } } } } });
  fs.writeFileSync(path.join(ctx.work, 'plan.md'), '# The plan\n\nIt has two steps.\n\n```\nleft alone\n```\n');
  says('desk', 'assistant', [{ type: 'text', text: 'All of it is in plan.md now.' }]);
  await tap(phone, /desk/);
  await shows(phone, /中\(All of it is in plan\.md now\.\)/);     // from the start
  says('desk', 'assistant', [{ type: 'text', text: 'And one more.' }]);
  await shows(phone, /中\(And one more\.\)/);                  // what comes is, too
  await tap(phone, /And one more/);
  await tap(phone, /Original/);
  await shows(phone, /^ {2}And one more\./m);

  await tap(phone, /plan\.md .*Preview/);
  await shows(phone, /中\(The plan/);
  assert.match(await text(phone), /left alone/);
  await tap(phone, /Original/);
  await shows(phone, /It has two steps\./);
  await tap(phone, /‹/);

  phone.write('更新文档');
  await shows(phone, /更新文档 .*↑/);
  phone.write('\t');                                             // a double tap, as Termius sends it
  await shows(phone, /EN\(更新文档\) .*↑/);                      // what is in the box is what goes out
  await tap(phone, /↑/);
  await desk.waitText(/RECEIVED: EN\(更新文档\)/, 10000);

  // as it was written, once that is chosen, the next time too; and at a desk nothing is translated by itself
  await tap(phone, / 中 /);
  await shows(phone, /^ {2}All of it is in plan\.md now\./m);
  phone.write('\x1b');
  await shows(phone, /All 2/);
  phone.write('\x03');
  await phone.exited;
  const again = spawnInTerminal({ file: process.execPath, args: [CCS, 'phone', 'desk'], env: ctx.env, cwd: ctx.work, cols: 59, rows: 31 });
  t.after(() => again.kill());
  await shows(again, /^ {2}All of it is in plan\.md now\./m);
  assert.doesNotMatch(await text(desk), /中\(/);
});

test('on a phone ccs opens the phone view by itself, for a session or for all, and nowhere else', { timeout: 120000 }, async (t) => {
  const { ctx } = await setup(t);
  const run = (/** @type {string[]} */ args, /** @type {object} */ more = {}) => {
    const term = spawnInTerminal({ file: process.execPath, args: [CCS, ...args], env: ctx.env, cwd: ctx.work, cols: 59, rows: 31, name: 'libghostty', ...more });
    t.after(() => term.kill());
    return term;
  };
  const view = /^.{3,8}desk .*Chat/m;                                                                // its signs are icons there
  await shows(run([]), /All 2/);
  await shows(run(['a', 'desk']), view);
  await shows(run(['a', 'desk'], { cols: 118, rows: 16 }), view);                                       // held sideways
  await shows(run(['new', 'begun-here']), /begun-here .*Chat/);
  // a flag says how a terminal is to attach; a desk's is wide, or is another; and it can be turned off
  const real = /ccs {2}desk · .*\d\d:\d\d|history line 40/;
  await shows(run(['a', 'desk', '--shrink']), real);
  await shows(run(['a', 'desk'], { name: 'ghostty 1.3.0', cols: 100 }), real);
  await shows(run(['a', 'desk'], { cols: 120, rows: 40 }), real);
  await shows(run(['a', 'desk'], { env: { ...ctx.env, TERM_PROGRAM: 'vscode' }, cols: 70 }), real);
  await shows(run(['a', 'desk'], { env: { ...ctx.env, CCS_PHONE: 'no' } }), real);
  await shows(run(['a', 'desk'], { env: { ...ctx.env, CCS_PHONE: 'yes' }, name: undefined, cols: 100 }), view);
});

test('a Codex session: whether it works, what was changed, and its question answered by its own list', { timeout: 120000 }, async (t) => {
  const { ctx, phone } = await setup(t);
  const THREAD = '01234567-89ab-cdef-0123-456789abcdef';
  const codex = path.join(ctx.home, 'codex');
  fs.writeFileSync(codex, CODEX, { mode: 0o755 });
  ctx.env.CCS_CODEX_BIN = codex;
  const { DatabaseSync } = require('node:sqlite');
  const { REQUIRED_COLUMNS } = require('../../src/codex/threads.js');
  fs.mkdirSync(ctx.paths.codexHome, { recursive: true });
  const db = new DatabaseSync(ctx.paths.codexStateDb);
  db.exec(`CREATE TABLE IF NOT EXISTS threads (${REQUIRED_COLUMNS.map((c) => `${c} TEXT`).join(', ')})`);
  db.prepare(`INSERT INTO threads (${REQUIRED_COLUMNS.join(', ')}) VALUES (${REQUIRED_COLUMNS.map(() => '?').join(', ')})`).run(THREAD, ctx.work, '1000', '1000', 'n', 't', '0.155.0', '0');
  db.close();
  const file = path.join(ctx.paths.codexHome, 'sessions', '2026', '12', '29', `rollout-2026-12-29T00-00-00-${THREAD}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let n = 0;
  const writes = (/** @type {any} */ payload) => fs.appendFileSync(file, `${JSON.stringify({ type: 'event_msg', timestamp: new Date().toISOString(), payload })}\n`);
  const item = (/** @type {any} */ it) => writes({ type: 'item_completed', item: { id: `i${n++}`, ...it } });
  fs.writeFileSync(file, `${JSON.stringify({ type: 'session_meta', payload: { id: THREAD, session_id: THREAD, cwd: ctx.work, source: 'cli' } })}\n`);
  const begun = await runCcs(ctx, ['new', 'cx', '--agent', 'codex', '--resume', THREAD, '--no-attach']);
  assert.equal(begun.code, 0, begun.stderr);
  writes({ type: 'task_started' });
  item({ type: 'UserMessage', content: [{ text: 'run the tests' }] });
  item({ type: 'FileChange', status: 'completed', changes: { [path.join(ctx.work, 'a.js')]: { type: 'update', unified_diff: '@@ -1 +1 @@\n-old\n+new\n' } } });
  await shows(phone, /Needs you 1/);                          // it is seen in the list already
  await tap(phone, /Would you like/);
  await shows(phone, /‹ {2}[●•·!×] cx ⌄/);
  await shows(phone, /run the tests/);
  await shows(phone, /Would you like to run the following command\?/);
  assert.match(await text(phone), /\$ npm test/);
  await tap(phone, /No, and tell Codex/);
  await shows(phone, /You answered/);
  item({ type: 'AgentMessage', content: [{ text: 'Then I will not.' }] });
  writes({ type: 'task_complete' });
  await shows(phone, /Then I will not\./);
  await shows(phone, /‹ {2}● cx ⌄/);
  const [seen] = fs.readdirSync(ctx.home).filter((f) => f.startsWith('codex-chose'));
  assert.equal(fs.readFileSync(path.join(ctx.home, seen), 'utf8'), 'No, and tell Codex what to do differently');
  await tap(phone, /Files 1/);
  await tap(phone, /a\.js/);
  await shows(phone, /1 \+ new/);
});

test('a connection that is lost goes on where it was, with what was written', { timeout: 90000 }, async (t) => {
  const { ctx, phone } = await setup(t);
  await tap(phone, /desk/);
  await shows(phone, /Message Claude/);
  phone.write('half a thought');
  await shows(phone, /half a thought/);
  await new Promise((r) => { setTimeout(r, 1300); });
  phone.pty.kill('SIGHUP');
  await phone.exited;
  const again = spawnInTerminal({ file: process.execPath, args: [CCS, 'phone'], env: ctx.env, cwd: ctx.work, cols: 59, rows: 31 });
  t.after(() => again.kill());
  await shows(again, /‹ {2}[●•·!×] desk .*Chat/);
  await shows(again, /half a thought/);
  again.write('\x1b');
  await shows(again, /All 2/);
  again.write('\x03');
  await again.exited;
  const third = spawnInTerminal({ file: process.execPath, args: [CCS, 'phone'], env: ctx.env, cwd: ctx.work, cols: 59, rows: 31 });
  t.after(() => third.kill());
  await shows(third, /All 2/);                               // it was left, not lost
});

test('what the agent suggests to say next is in the box, in grey, and a tap takes it, not a double one; your own messages are in Chinese too', { timeout: 120000 }, async (t) => {
  const api = await startFakeOpenAI({ reply: (/** @type {string} */ said, /** @type {string} */ system) => (/into Simplified Chinese/.test(system) ? `中(${said})` : `EN(${said})`) });
  t.after(() => api.close());
  const { desk, phone, says } = await setup(t, { claude: { frame: true, suggest: 'run the whole suite' },
    config: { addons: { translate: { enabled: true, provider: { baseUrl: api.baseUrl, model: 'm' } } } } });
  says('desk', 'user', 'check the units');
  await tap(phone, /desk/);
  await shows(phone, /▐ 中\(check the units\) ▌/);                   // what you said, too
  await tap(phone, /中\(check the units\)/);
  await tap(phone, /Original/);
  await shows(phone, /▐ check the units ▌/);
  await tap(phone, /中文/);
  await shows(phone, /▐ 中\(check the units\) ▌/);
  await shows(phone, /run the whole suite +Use/);                  // in grey, as the agent has it
  phone.write('\t');                                              // a double tap: the conversation is as it was written
  await shows(phone, /▐ check the units ▌/);
  phone.write('\t');
  await shows(phone, /▐ 中\(check the units\) ▌/);
  await shows(phone, /run the whole suite +Use/);                  // and the box is as it was
  await tap(phone, /Use /);
  await shows(phone, /run the whole suite .*↑/);
  phone.write('\r');
  await desk.waitText(/RECEIVED: run the whole suite/, 10000);
  await shows(phone, /▐ 中\(run the whole suite\) ▌/);
  await tap(phone, /Use /);
  phone.write(' twice');
  await tap(phone, /↑/);
  await desk.waitText(/RECEIVED: run the whole suite twice/, 10000);
  // as it was written, all of it
  await tap(phone, / 中 /);
  for (const until = Date.now() + 10000; /▐ 中\(/.test(await text(phone)) && Date.now() < until;) await new Promise((r) => { setTimeout(r, 50); });
  assert.doesNotMatch(await text(phone), /▐ 中\(/);
  await shows(phone, /▐ run the whole suite twice ▌/);
});

test('Ctrl+Z leaves the phone view, the session goes on, and what was written is there the next time', { timeout: 90000 }, async (t) => {
  const { ctx, desk, phone } = await setup(t);
  await tap(phone, /desk/);
  await shows(phone, /Message Claude/);
  phone.write('half a thought');
  await shows(phone, /half a thought/);
  await tap(phone, /⋮/);
  await tap(phone, /Commands/);
  await tap(phone, /Commit it/);                               // which waits a moment, to be undone
  await shows(phone, /Undo/);
  phone.write('\x1a');
  assert.equal((await phone.exited).exitCode, 0);
  assert.match((await phone.lines()).join('\n'), /── ccs · your sessions keep running · ccs ──/);
  assert.equal(phone.term.modes.mouseTrackingMode, 'none');
  await desk.waitText(/RECEIVED: Commit it/, 10000);            // and was not
  desk.write('still here\r');
  await desk.waitText(/RECEIVED: still here/, 10000);
  const again = spawnInTerminal({ file: process.execPath, args: [CCS, 'phone', 'desk'], env: ctx.env, cwd: ctx.work, cols: 59, rows: 31 });
  t.after(() => again.kill());
  await shows(again, /half a thought/);
});
