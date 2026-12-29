'use strict';
// @ts-check
/** What the SDK reads of a conversation: from the files it is in, which for Codex are more than one, and as they grow. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sdk = require('../../src/addon/sdk.js');
const { codexFiles } = require('../../src/agents/transcript/codex.js');
const { claudeFiles, claudeQueued } = require('../../src/agents/transcript/claude.js');

const THREAD = '01234567-89ab-cdef-0123-456789abcdef';

/** @param {import('node:test').TestContext} t */
function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-talk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, HOME: dir, CODEX_HOME: path.join(dir, '.codex'), CCS_CODEX_HOME: path.join(dir, '.codex'), CCS_CLAUDE_HOME: path.join(dir, '.claude') };
  let n = 0;
  /** Puts records in a file of the thread. */
  const codex = (/** @type {string} */ day, /** @type {string[]} */ texts, /** @type {number} */ mtime) => {
    const file = path.join(dir, '.codex', 'sessions', '2026', '12', day, `rollout-2026-12-${day}T00-00-00-${THREAD}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lines = [{ type: 'session_meta', payload: {} }, ...texts.map((x) => ({ type: 'event_msg', timestamp: `2026-12-${day}T00:00:00Z`, payload: { type: 'item_completed', item: { type: 'AgentMessage', id: `m${n++}`, content: [{ text: x }] } } }))];
    fs.appendFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    fs.utimesSync(file, mtime, mtime);
  };
  return { env, codex, dir };
}

test('a Codex session opened again still has what was said before, and goes on in the new file', (t) => {
  const { env, codex } = home(t);
  const session = { agent: 'codex', sessionId: THREAD };
  codex('01', ['first', 'the pangolin'], 1000);
  codex('02', ['second'], 2000);
  codex('03', [], 3000);                                       // opened, and nothing said yet
  const said = sdk.lastSaid(session, { env });
  assert.equal(said && said.text, 'second');
  assert.match(String((sdk.lastSaying(session, 'PANGOLIN', { env }) || {}).text), /the pangolin/);
  const talk = new sdk.Conversation(session, { env });
  const read = () => talk.read(THREAD).events.map((e) => /** @type {any} */ (e).text);
  assert.deepEqual(read(), ['first', 'the pangolin', 'second']);
  assert.deepEqual(read(), []);
  codex('03', ['third'], 3001);
  assert.deepEqual(read(), ['third']);
  codex('04', ['fourth'], 4000);
  talk.lookedAt = 0;                                           // when it is next looked for
  assert.deepEqual(read(), ['fourth']);
});

test('the last thing said is found behind much that a command printed, and kept when more of that comes', (t) => {
  const { env, dir } = home(t);
  const id = '11111111-2222-3333-4444-555555555555';
  const file = path.join(dir, '.claude', 'projects', 'p', `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const put = (/** @type {object} */ r) => fs.appendFileSync(file, `${JSON.stringify(r)}\n`);
  put({ type: 'assistant', uuid: 'a', timestamp: '2026-12-28T00:00:00Z', message: { content: [{ type: 'text', text: 'Here it is.' }] } });
  for (let i = 0; i < 40; i++) put({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'x'.repeat(100000) }] } });
  const session = { agent: 'claude', sessionId: id };
  assert.deepEqual(new sdk.Conversation(session, { env }).read(id).events.filter((e) => e.kind === 'text').length, 1);
  assert.deepEqual(sdk.lastSaid(session, { env }), { kind: 'text', text: 'Here it is.', key: 'a:0', at: Date.parse('2026-12-28T00:00:00Z') });
});

test('what was done to files is read from what the agents keep of it', () => {
  const patch = [{ oldStart: 4, oldLines: 1, newStart: 4, newLines: 2, lines: ['-a', '+b', '+c'] }];
  const did = (/** @type {any} */ r) => claudeFiles({ type: 'user', toolUseResult: r }).map((f) => [f.path, f.did, f.plus, f.minus]);
  assert.deepEqual(did({ filePath: '/x/a.js', structuredPatch: patch }), [['/x/a.js', 'changed', 2, 1]]);
  assert.deepEqual(did({ type: 'create', filePath: '/x/b.md', content: 'one\ntwo\n', structuredPatch: [] }), [['/x/b.md', 'new', 2, 0]]);
  assert.deepEqual(did({ type: 'text', file: { filePath: '/x/c' } }), [['/x/c', 'read', 0, 0]]);
  assert.deepEqual(did('text only'), []);
  assert.deepEqual(claudeFiles({ type: 'user', isSidechain: true, toolUseResult: { filePath: '/x/a.js', structuredPatch: patch } }), []);
  const codex = codexFiles({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'FileChange', id: 'i', status: 'completed', changes: {
    '/x/a': { type: 'update', unified_diff: '@@ -4 +4,2 @@\n-a\n+b\n+c\n' }, '/x/b': { type: 'add', content: 'one\n' }, '/x/c': { type: 'delete' } } } } });
  assert.deepEqual(codex.map((f) => [f.path, f.did, f.plus, f.minus]), [['/x/a', 'changed', 2, 1], ['/x/b', 'new', 1, 0], ['/x/c', 'gone', 0, 0]]);
  assert.deepEqual(codex[0].hunks, [{ oldStart: 4, newStart: 4, lines: ['-a', '+b', '+c'] }]);
});

test('a conversation is read further back when pictures fill its end, and a line still being written is read once it is whole', (t) => {
  const { env, dir } = home(t);
  const id = '99999999-2222-3333-4444-555555555555';
  const file = path.join(dir, '.claude', 'projects', 'p', `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const line = (/** @type {object} */ r) => `${JSON.stringify(r)}\n`;
  const said = (/** @type {number} */ i) => line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'text', text: `said ${i}` }] } });
  let all = '';
  for (let i = 0; i < 60; i++) all += said(i);
  all += line({ type: 'assistant', uuid: 'use', message: { content: [{ type: 'tool_use', id: 'pic', name: 'Read', input: { file_path: '/x/a.png' } }] } });
  for (let i = 0; i < 6; i++) all += line({ type: 'user', uuid: `p${i}`, message: { content: [{ type: 'tool_result', tool_use_id: 'pic', content: [{ type: 'image', source: { data: 'x'.repeat(1000000) } }] }] } });
  const half = said(60);
  fs.writeFileSync(file, all + half.slice(0, 30));
  const talk = new sdk.Conversation({ agent: 'claude' }, { env });
  const first = talk.read(id).events;
  assert.equal(first.filter((e) => e.kind === 'text').length, 60);
  assert.ok(first.some((e) => e.kind === 'tool_result' && e.toolId === 'pic'));      // the step has ended
  fs.appendFileSync(file, half.slice(30));
  assert.deepEqual(talk.read(id).events.map((e) => /** @type {any} */ (e).text), ['said 60']);
});

test('what you say while Claude is at work is in the conversation, and its own reminders are not', () => {
  const queued = (/** @type {object} */ more) => claudeQueued({ type: 'attachment', uuid: 'q', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'and this too', ...more } });
  assert.deepEqual(queued({}), [{ kind: 'prompt', key: 'q', text: 'and this too' }]);
  assert.deepEqual(queued({ prompt: [{ type: 'text', text: 'with a picture' }, { type: 'image' }] }), [{ kind: 'prompt', key: 'q', text: 'with a picture' }]);
  assert.deepEqual(queued({ isMeta: true }), []);
  assert.deepEqual(queued({ commandMode: 'task-notification' }), []);
  assert.deepEqual(claudeQueued({ type: 'attachment', uuid: 'q', attachment: { type: 'other' } }), []);
});

test('a notice of Claude\'s background work is not something you said', (t) => {
  const { env, dir } = home(t);
  const id = '88888888-2222-3333-4444-555555555555';
  const file = path.join(dir, '.claude', 'projects', 'p', `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const said = [['a', 'do it'], ['b', '<task-notification>\n<task-id>x</task-id>\n<summary>Background command "Run it" completed</summary>\n</task-notification>']];
  fs.writeFileSync(file, said.map(([uuid, content]) => `${JSON.stringify({ type: 'user', uuid, message: { content } })}\n`).join(''));
  assert.deepEqual(new sdk.Conversation({ agent: 'claude' }, { env }).read(id).events.map((e) => [e.kind, /** @type {any} */ (e).text]),
    [['prompt', 'do it'], ['command_output', 'Background command "Run it" completed']]);
  assert.equal((sdk.lastSaid({ agent: 'claude', sessionId: id }, { env }) || {}).text, 'do it');
});
