'use strict';
// @ts-check
/**
 * `ccs phone`, on from phone.test.js: in Chinese, on a phone by itself, Codex, a connection that is lost, what the agent suggests, and
 * leaving it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { runCcs } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');
const { startFakeOpenAI } = require('../helpers/fakeopenai.js');
const { CCS, CODEX, CODEX_TALKS, setup, shows, tap, text } = require('../helpers/phone.js');

test.after(() => closeNfsWorker());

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

test('Codex cleared at the desk, again and again: the phone has the conversation that is on the desk, whatever is said in it', { timeout: 120000 }, async (t) => {
  const { ctx, phone } = await setup(t);
  const codex = path.join(ctx.home, 'codex');
  fs.writeFileSync(codex, CODEX_TALKS, { mode: 0o755 });
  ctx.env.CCS_CODEX_BIN = codex;
  const desk = spawnInTerminal({ file: process.execPath, args: [CCS, 'new', 'cx', '--agent', 'codex'], env: ctx.env, cwd: ctx.work, cols: 120, rows: 40 });
  t.after(() => desk.kill());
  await shows(desk, /Ask Codex/);
  const says = async (/** @type {string} */ line) => { desk.write(line); await shows(desk, new RegExp(`› ${line}$`, 'm')); desk.write('\r'); };
  await says('hi');
  await shows(desk, /REPLY 1/);
  await tap(phone, / cx/);
  await shows(phone, /REPLY 1/);
  for (let n = 2; n < 5; n++) {
    await says('/clear');
    await shows(desk, /REPLY/, true);
    await shows(phone, /Nothing has been said here yet/);
    assert.doesNotMatch(await text(phone), /REPLY/);
    await says('hi');                                            // the same words each time
    await shows(phone, new RegExp(`REPLY ${n}`));
    assert.doesNotMatch(await text(phone), new RegExp(`REPLY ${n - 1}`));
  }
  await says('/clear');
  await shows(phone, /Nothing has been said here yet/);
  phone.write('from the phone\r');
  await shows(desk, /REPLY 5/);
  await shows(phone, /REPLY 5/);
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
