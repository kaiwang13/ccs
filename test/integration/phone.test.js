'use strict';
// @ts-check
/**
 * `ccs phone` in a terminal the size of a phone's, on real sessions of a stand-in for Claude: found, opened, written to,
 * answered and left by taps, and by keys alone, their files read, while a terminal at a desk keeps its size. The rest is in
 * phone-more.test.js: a file's tests run one after another, and these take minutes.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { runCcs } = require('../helpers/ccsenv.js');
const { setup, shows, tap, text, words } = require('../helpers/phone.js');

test.after(() => closeNfsWorker());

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
  await shows(phone, /No, and say why/);                       // asked in the conversation: its own screen may have been there first
  assert.match(await text(phone), /Do you want to proceed\?[^]*rm -r build/);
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

test('a command leaves you in the conversation: with its menu done, or another begun, the agent\'s own screen gives way to it', { timeout: 90000 }, async (t) => {
  const { desk, phone } = await setup(t);
  await tap(phone, /desk/);
  await shows(phone, /Message Claude/);
  phone.write('/clear');                                       // all of it at once, as a keyboard with suggestions sends it
  await shows(phone, /\/clear/);
  await tap(phone, /↑/);
  await desk.waitText(/RECEIVED: \/clear/, 10000);
  await shows(phone, /A new conversation begins with your next message/);
  assert.doesNotMatch(await text(phone), /not read yet/);      // it is no message

  await tap(phone, /⋮/);
  await tap(phone, /Its own screen/);
  await shows(phone, /its own screen/);
  phone.write('/ask\r');
  await shows(phone, /Do you want to proceed\?/);
  assert.match(await text(phone), /its own screen/);           // its menu is there to be used
  phone.write('2');
  await desk.waitText(/ANSWER: 2/, 10000);
  await shows(phone, /Message Claude/);

  await tap(phone, /⋮/);
  await tap(phone, /Its own screen/);
  await shows(phone, /its own screen/);
  for (const key of ['/', 'c', 'l', 'x', '\x7f', 'e', 'a', 'r']) phone.write(key);
  await shows(phone, /❯ .*\/clear/);
  phone.write('\r');
  await shows(phone, /Message Claude/);
  await shows(phone, /A new conversation begins with your next message/);
});

test('a command that asks only after a while is answered by a tap all the same: the agent\'s own screen, shown meanwhile, gives way', { timeout: 90000 }, async (t) => {
  const { desk, phone } = await setup(t, { claude: { askMs: 4000 } });
  await tap(phone, /desk/);
  await shows(phone, /Message Claude/);
  phone.write('/ask');
  await shows(phone, /\/ask/);
  phone.write('\r');
  await shows(phone, /its own screen/);                        // it may be there that something was put
  await shows(phone, /No, and say why/);
  assert.doesNotMatch(await text(phone), /its own screen/);
  await tap(phone, /Yes, and don't ask again/);
  await desk.waitText(/ANSWER: 2/, 10000);
  await shows(phone, /You answered/);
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
