'use strict';
// Codex changes its conversation without telling anyone. A wrong guess is what `ccs restart` would go on with, so what is
// tested here is mostly when it stays where it was.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { sentOn, isBare, begins, lastPrompts, whichThread } = require('../../src/codex/which.js');

const NOW = 1_800_000_000_000;

test('the last message on the screen is the one above its input', () => {
  assert.equal(sentOn('  >_ OpenAI Codex\n\n› one\n\n• ANSWER\n\n› two  things\n• more\n────\n› Ask Codex to do anything\n────\n'), 'two things');
  assert.equal(sentOn('  >_ OpenAI Codex\n\n────\n› Ask Codex to do anything\n────\n'), '', 'nothing was sent in this one yet');
  assert.equal(sentOn('› one\n• ANSWER\n  Where should it run?\n› 1. Here\n  2. There'), 'one');
  assert.equal(sentOn(''), '');
});

test('a conversation with nothing in it is Codex\'s name with its input alone below, whatever is above it', () => {
  const page = '  >_ OpenAI Codex (v0.180.0)\n     /w\n\n   ⣀⣤⣤⣤⣀\n────\n› Ask Codex to do anything\n────\n';
  assert.ok(isBare(page));
  assert.ok(isBare(`  >_ OpenAI Codex (v0.180.0)\n› one\n• ANSWER\n${page}`), '/new leaves the last one above it');
  assert.ok(!isBare('  >_ OpenAI Codex (v0.180.0)\n› one\n• ANSWER\n› Ask Codex to do anything\n'));
  assert.ok(!isBare('  >_ OpenAI Codex (v0.180.0)\n     /w\n'), 'it is still being drawn');
  assert.ok(!isBare('• more of an answer\n› Ask Codex to do anything\n'), 'its beginning has scrolled away');
});

test('a message is told by all of its first line, or by a row of it that was cut at the edge of the screen', () => {
  assert.ok(begins('two  things\nand a second line', 'two things'));
  assert.ok(!begins('history of it all', 'hi'), 'a short row is all there is of its message');
  const long = 'please look into why the restart brings the old conversation back';
  assert.ok(begins(long, long.slice(0, 40).trim()));
  assert.ok(!begins(long, ''));
});

test('it is another conversation only when exactly one other has the message, and had it just now', () => {
  const at = { id: 'a', row: 'two', seenAt: NOW };
  const a = { id: 'a', text: 'one', at: NOW - 60000 };
  const b = { id: 'b', text: 'two', at: NOW - 500 };
  assert.equal(whichThread([a, b], at), 'b');
  assert.equal(whichThread([{ ...a, text: 'two' }, b], at), 'a', 'its own has it too');
  assert.equal(whichThread([a, b, { ...b, id: 'c' }], at), null, 'two others have it');
  assert.equal(whichThread([a, { ...b, at: NOW - 3600000 }], at), null, 'the same words, an hour ago');
  assert.equal(whichThread([b], at), null, 'its own could not be read');
  assert.equal(whichThread([a, b], { ...at, row: 'three' }), null);
  assert.equal(whichThread([], at), null);
});

test('after /clear the same words are another conversation\'s, and it is the one that was begun then', () => {
  const born = (/** @type {number} */ ms, /** @type {string} */ end) => { const h = ms.toString(16).padStart(12, '0'); return `${h.slice(0, 8)}-${h.slice(8)}-7000-8000-${end.padStart(12, '0')}`; };
  const old = { id: born(NOW - 3600000, 'a'), text: 'hi', at: NOW - 9000 };
  const next = { id: born(NOW - 5000, 'b'), text: 'hi', at: NOW - 500 };
  const twin = { id: born(NOW - 7200000, 'c'), text: 'hi', at: NOW - 1000 };       // another session's, in the same folder
  const at = { id: old.id, row: 'hi', seenAt: NOW, bareAt: NOW - 4000 };
  assert.equal(whichThread([old, next], at), next.id);
  assert.equal(whichThread([old, next], { ...at, bareAt: 0 }), old.id, 'nothing says that there was a /clear');
  assert.equal(whichThread([old, next, twin], at), next.id);
  assert.equal(whichThread([next], at), next.id, 'the last message of the one before is too far up in its file');
  assert.equal(whichThread([next], { ...at, id: '' }), next.id, 'none was known yet');
  assert.equal(whichThread([{ ...old, at: NOW - 500 }, twin], at), old.id, 'it was said in the one before after all');
  assert.equal(whichThread([{ ...old, text: 'bye' }, twin], at), null, 'the new one may not be written down yet');
  assert.equal(whichThread([{ ...old, text: 'bye' }, twin], { ...at, last: true }), twin.id, 'another was gone back to, and written to');
  assert.equal(whichThread([old], at), old.id, 'the one before was gone back to');
});

test('the last message is read from the end of each conversation of the folder, and what cannot be read is left out', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccst-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, 'state_5.sqlite'));
  db.exec('CREATE TABLE threads (id TEXT, rollout_path TEXT, cwd TEXT, updated_at_ms INTEGER, archived INTEGER, source TEXT)');
  const said = (/** @type {string} */ text, /** @type {number} */ at) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', id: `i${at}`, content: [{ type: 'text', text }] } } });
  const add = (/** @type {string} */ id, /** @type {string|null} */ body, { cwd = '/w', archived = 0, source = 'cli' } = {}) => {
    const file = path.join(dir, `${id}.jsonl`);
    if (body !== null) fs.writeFileSync(file, body);
    db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?)').run(id, file, cwd, NOW, archived, source);
  };
  add('own', `${said('first', NOW - 9000)}\n${said('last', NOW - 8000)}\n{"type":"event_msg","payload":{"type":"task_complete"}}\n`, { cwd: '/moved' });
  add('next', `${'x'.repeat(600 * 1024)}\n${said('two', NOW)}\n`);
  add('gone', null);
  add('empty', '');
  add('elsewhere', said('two', NOW), { cwd: '/v' });
  add('put away', said('two', NOW), { archived: 1 });
  add('reviewer', said('two', NOW), { source: '{"subagent":"review"}' });
  db.close();
  const paths = { codexStateDb: path.join(dir, 'state_5.sqlite') };
  assert.deepEqual(lastPrompts(paths, { cwd: '/w', id: 'own' }), [{ id: 'own', text: 'last', at: NOW - 8000 }, { id: 'next', text: 'two', at: NOW }]);
  assert.deepEqual(lastPrompts({ codexStateDb: path.join(dir, 'none.sqlite') }, { cwd: '/w', id: 'own' }), []);
});
