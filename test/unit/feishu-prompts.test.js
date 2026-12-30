'use strict';
// @ts-check
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { inputBox, parseClaudePrompt, parseCodexPrompt, parseCodexList, detectCodexPrompt } = require('../../src/agents/prompts.js');

/** What PEEK returns for a screen: non-blank rows, the last 50. @param {string} name */
function peek(name) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'feishu', 'screens', name), 'utf8');
  return text.split('\n').filter((l) => l.trim() !== '').slice(-50);
}

test('the real Claude edit dialog: question, the visible options, wrapped label joined, ↓ means more off-screen', () => {
  const p = parseClaudePrompt(peek('claude-edit-dialog.txt'));
  assert.ok(p);
  assert.equal(p.question, 'Do you want to make this edit to data.txt?');
  assert.deepEqual(p.options, [
    { key: '1', label: 'Yes' },
    { key: '2', label: 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)' },
  ]);
  assert.equal(p.more, true);
});

test('the Bash dialog: three options, the second wrapped, nothing off-screen', () => {
  const p = parseClaudePrompt(peek('claude-bash-dialog.txt'));
  assert.ok(p);
  assert.equal(p.question, 'Do you want to proceed?');
  assert.deepEqual(p.options.map((o) => o.key), ['1', '2', '3']);
  assert.equal(p.options[1].label, "Yes, and don't ask again for npm commands in /work/repo");
  assert.equal(p.options[2].label, 'No, and tell Claude what to do differently (esc)');
  assert.equal(p.more, false);
});

test('a numbered list earlier on screen is not the dialog: the last option block wins', () => {
  const lines = ['Here is the plan:', ' 1. read', ' 2. write', '──────', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No'];
  const p = parseClaudePrompt(lines);
  assert.ok(p);
  assert.equal(p.question, 'Do you want to proceed?');
  assert.deepEqual(p.options.map((o) => o.label), ['Yes', 'No']);
});

test('options must run 1, 2, 3 in order; a screen without "1." has no dialog', () => {
  assert.equal(parseClaudePrompt(['nothing here', '2. stray']), null);
  const p = parseClaudePrompt([' Question?', ' ❯ 1. a', ' 3. skipped two']);
  assert.ok(p);
  assert.deepEqual(p.options.map((o) => o.key), ['1']);
});

test('a malformed lines array (non-string entries above the option block) is tolerated, never thrown', () => {
  assert.doesNotThrow(() => parseClaudePrompt(/** @type {any} */ ([undefined, null, 5, ' 1. x'])));
});

test('Codex: the approval question is detected; its options are never parsed as digits', () => {
  const lines = peek('codex-approval.txt');
  assert.deepEqual(detectCodexPrompt(lines), { question: 'Would you like to run the following command?' });
  assert.equal(parseClaudePrompt(lines), null);
  assert.equal(detectCodexPrompt(['› hello', '• working']), null);
});

test('Claude question dialog (AskUserQuestion): numbered choices with their descriptions; the typed answers are still parsed', () => {
  const p = parseClaudePrompt(peek('claude-ask-question.txt'));
  assert.ok(p);
  assert.match(p.question, /Which layout do you want\?/);
  assert.deepEqual(p.options.map((o) => o.key), ['1', '2', '3']);
  assert.equal(p.options[0].label, 'One group per session Every session gets its own Feishu group');
  assert.deepEqual(p.heads, { 1: 'One group per session', 2: 'One topic group', 3: 'Type something.' });
  assert.doesNotMatch(p.question, /☐|Layout/, 'the header chip is chrome');
  const multi = parseClaudePrompt([' ← ☐ Mock test  ☐ Second one  ✔ Submit →', ' Which one?', ' ❯ 1. a', '   2. b']);
  assert.equal(multi.question, 'Which one?', 'the tab strip is not part of the question');
  assert.equal(p.options[2].label, 'Type something.');
  assert.equal(p.multi, false);
  assert.equal(parseClaudePrompt([...peek('claude-ask-question.txt'), 'Space to select · Enter to confirm']).multi, true);
});

test('Codex\'s answers are read with the one that is chosen, with numbers or without, and long ones whole', () => {
  const ask = ['› run it', '  Would you like to run the following command?', '  $ npm test'];
  const plain = [...ask, '    Yes, just this once', '  › Yes, and don\'t ask again for this command in', '      this session', '    No, and tell Codex what to do differently', '  Enter to confirm, Esc to cancel'];
  const all = ['Yes, just this once', 'Yes, and don\'t ask again for this command in this session', 'No, and tell Codex what to do differently'];
  assert.deepEqual(parseCodexPrompt(plain), { question: 'Would you like to run the following command?', detail: ['$ npm test'], options: all, at: 1 });
  const numbered = [...ask, '› 1. Yes, just this once', '  2. No, continue without running it'];
  assert.deepEqual(parseCodexPrompt(numbered), { question: 'Would you like to run the following command?', detail: ['$ npm test'], options: ['Yes, just this once', 'No, continue without running it'], at: 0 });
  assert.equal(/** @type {any} */ (parseCodexPrompt([...ask, '    Yes, just this once', '    No, continue without running it'])).at, -1);
  assert.equal(parseCodexPrompt(['› hello', 'Yes, it is']), null);
});

test('a list that a command of Codex\'s asks with is read with what each answer is about, however narrow the screen', () => {
  const asked = { question: 'Where should the new conversation run?', detail: [], at: 0, options: ['Use current Git worktree', 'Create new Git worktree'],
    abouts: ['Keep using the current working directory', 'Create a separate checkout of this repository in another directory'] };
  const before = ['› one', '• ANSWER(one)', '  Worked for <1s • 8:07 AM', '  Where should the new conversation run?'];
  assert.deepEqual(parseCodexList([...before, '› 1. Use current Git worktree  Keep using the current working directory',
    '  2. Create new Git worktree   Create a separate checkout of this repository in another directory', '  enter select · esc back']), asked);
  const narrow = [...before, '› 1. Use current Git      Keep using the current', '     worktree             working directory', '  2. Create new Git       Create a separate checkout',
    '     worktree             of this repository in', '                          another directory', '  Press enter to confirm or esc to go', '  back'];
  assert.deepEqual(parseCodexList(narrow), asked);
  assert.equal(parseCodexList(narrow.map((l) => l.replace('› 1.', '  1.').replace('  2.', '› 2.'))).at, 1);
  // what Codex says, a list with no question, and one that has been answered and scrolled up are none
  assert.equal(parseCodexList(['  What next?', '  1. I run the tests.', '  2. I publish it.', '› Ask Codex to do anything']), null);
  assert.equal(parseCodexList(['  Select Model', '› 1. big  slow', '  2. small  fast', '  enter select · esc back']), null);
  assert.equal(parseCodexList([...narrow, '› two', '• ANSWER(two)', '› Ask Codex to do anything']), null);
  assert.equal(parseCodexList([]), null);
});

test('a numbered list in what Claude says is no dialog, whatever else is on the screen', () => {
  const said = ['● The fix is ready.', '  What happens next', '  1. I run the tests.', '  2. I publish it, which takes', '     a while.', '  Shall I go on?', '✻ Baked for 10s'];
  const rule = '─'.repeat(40);
  assert.equal(parseClaudePrompt([...said, rule, '❯ ', rule, '  ⏵⏵ auto mode on']), null);
  assert.equal(parseClaudePrompt([...said, rule, '❯ yes, go on', rule]), null);
  assert.equal(parseClaudePrompt(said), null);                                   // the input box may be out of sight
  assert.equal(parseClaudePrompt(['❯ 1. do this', '  2. and that', '● Done.', rule, '❯ ', rule]), null);     // a list of yours
  // a dialog under such a list is one, wherever its choice is
  const asks = (/** @type {string[]} */ ...o) => /** @type {any} */ (parseClaudePrompt([...said, rule, ' Do you want to proceed?', ...o]));
  assert.deepEqual(asks(' ❯ 1. Yes', '   2. No').options.map((/** @type {any} */ o) => o.label), ['Yes', 'No']);
  assert.equal(asks('   1. Yes', ' ❯ 2. No').question, 'Do you want to proceed?');
  assert.equal(asks('   1. a', '   2. b', rule, ' ❯ 3. Chat about this').options[0].label, 'a');
});

test('an agent\'s input: what is written there is told from what the agent suggests, dim or grey, on one row or more', () => {
  const { input } = require('../../src/agents/claude.js');
  const rule = `\x1b[0;38;2;138;138;138m${'─'.repeat(40)}\x1b[0m`;
  const box = (/** @type {string[]} */ ...rows) => inputBox(['● Done.', '❯ what I said before', rule, ...rows, rule, '  ⏵⏵ auto mode on'].join('\n'), input);
  assert.deepEqual(box('❯ '), { typed: '', quiet: '' });
  assert.deepEqual(box('❯ \x1b[0;2mrun the tests\x1b[0m'), { typed: '', quiet: 'run the tests' });
  assert.deepEqual(box('❯ \x1b[0;38;2;95;95;95mrun the tests\x1b[0m'), { typed: '', quiet: 'run the tests' });
  assert.deepEqual(box('❯ \x1b[7mr\x1b[0;2mun the tests\x1b[0m'), { typed: '', quiet: 'run the tests' });
  assert.deepEqual(box('❯ \x1b[0;2mrun the tests and\x1b[0m', '  \x1b[0;2mthen commit\x1b[0m'), { typed: '', quiet: 'run the tests and then commit' });
  assert.deepEqual(box('❯ \x1b[0;2m把测试都跑\x1b[0m', '  \x1b[0;2m一遍\x1b[0m'), { typed: '', quiet: '把测试都跑一遍' });
  assert.deepEqual(box('❯ half a thought'), { typed: 'half a thought', quiet: '' });
  assert.deepEqual(box('❯ half\x1b[7m \x1b[0m'), { typed: 'half', quiet: '' });
  assert.equal(inputBox('● Done.\n❯ said', input), null);
  assert.ok(input.hint.test('Try "fix the tests"') && input.hint.test('Press up to edit queued messages') && !input.hint.test('try it again'));
  const codex = require('../../src/agents/codex.js').input;
  assert.deepEqual(inputBox('\x1b[0;1;48;2;65;69;76m›\x1b[0;48;2;65;69;76m \x1b[0;2;48;2;65;69;76mAsk Codex to do anything\x1b[0m', codex), { typed: '', quiet: 'Ask Codex to do anything' });
  assert.equal(codex.suggests, false);
});
