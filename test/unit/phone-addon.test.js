'use strict';
// @ts-check
/** The phone add-on: what is on each of its pages, what fits, what a tap on each part does, and what it makes of files. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../../addons/phone/lib/pages.js');
const { Canvas, lookFor, textOf, changeOf, touched, actAt, cut, cutPath, light } = require('../../addons/phone/lib/look.js');
const F = require('../../addons/phone/lib/files.js');
const { Talk, codeIn, sayable } = require('../../addons/phone/lib/talk.js');
const { screenRows, marksOf, contrast } = require('../../addons/phone/lib/screen.js');
const { App, moved } = require('../../addons/phone/lib/app.js');
const { Draft } = require('../../src/addon/ui/keys.js');
const { width } = require('../../src/addon/ui/width.js');

/** @typedef {import('../../addons/phone/lib/look').Row} Row */
const LOOK = lookFor(null, false);
const NOW = 1e12;
const plain = (/** @type {Row} */ r) => r.cells.map((c) => c.ch).join('');
const lines = (/** @type {Row[]} */ rows) => rows.map((r) => plain(r).trimEnd());
const session = (/** @type {string} */ name, /** @type {string} */ state, /** @type {object} */ more = {}) => ({ id: `id-${name}`, name, agent: 'claude', sock: '',
  cwd: '/x', live: state !== 'stopped', state, text: 'failed · ccs restart it and so on and on, for quite a while', question: false, attached: 0, usedAtMs: NOW, sessionId: null,
  ended: state === 'stopped', setup: false, ...more });
const item = (/** @type {string} */ name, /** @type {string} */ state, /** @type {number} */ ago = 0, /** @type {object} */ more = {}) => {
  const s = session(name, state);
  return { s, line: `what ${name} said last`, kind: P.groupOf(/** @type {any} */ ({ s })), at: NOW - ago * 60000, fresh: false, ...more };
};
const PERMISSION = { question: 'Do you want to proceed?', detail: ['Bash command', 'npm test', 'Run the suite'], terminal: false, options: [
  { key: '1', label: 'Yes', about: '', typed: false }, { key: '2', label: 'Yes, and don\'t ask again for: npm test:* in /data/a/rather/long/path/of/a/project', about: '', typed: false },
  { key: '3', label: 'No', about: '', typed: false }] };
const CHOICE = { question: 'Which one?', detail: [], terminal: false, options: [{ key: '1', label: 'This (Recommended)', about: 'It is the usual one.', typed: false },
  { key: '2', label: 'That', about: 'It is not.', typed: false }, { key: '3', label: 'Type something.', about: '', typed: true }] };

const list = (/** @type {object} */ more = {}) => P.sessionsPage({ cols: 59, rows: 31, look: LOOK, items: [], host: 'a-host', only: 'all', stopped: false, sel: null, quick: null, scroll: 0, note: '',
  pending: null, now: NOW, ...more });
const chat = (/** @type {object} */ more = {}) => P.talkPage({ cols: 59, rows: 31, look: LOOK, s: session('s', 'idle'), since: '2m', files: 2, zh: null, talk: [], up: 0, news: 0, draft: new Draft(),
  hint: 'Message Claude', question: null, note: '', busy: false, pills: [['/', 'Commands', 'indigo', 'commands']], from: 0, waiting: null, pending: null, ...more });
const reading = (/** @type {string} */ text, /** @type {string} */ file, /** @type {object} */ more = {}) => new F.Reading({ text, file, name: file, beside: '1 KB', cols: 59, look: LOOK, source: false, zh: null, ...more });
const all = (/** @type {{length: number, row: (i: number) => Row}} */ body) => Array.from({ length: body.length }, (_, i) => body.row(i));

/** What a tap on this does. @param {{rows: Row[]}} page @param {RegExp} re */
function tap(page, re) {
  const y = page.rows.findIndex((r) => re.test(plain(r)));
  assert.ok(y >= 0, `nothing on the page is ${re}:\n${page.rows.map(plain).join('\n')}`);
  const s = plain(page.rows[y]);
  return actAt(page.rows[y], width(s.slice(0, /** @type {any} */ (re.exec(s)).index)));
}
/** How many rows do this. @param {{rows: Row[]}} page @param {string} act */
const high = (page, act) => page.rows.filter((r) => r.hits.some((h) => h.act === act)).length;

test('every page fills the screen exactly, at every size a phone may have', () => {
  const talk = new Talk('/x');
  talk.take([{ kind: 'prompt', key: 'a', text: '请把这个函数改成异步的，并补上测试。' }, { kind: 'text', key: 'b', text: '# Head\n\n- **two** `x`\n\n```\ncode that is far too long for a screen as narrow as this one is\n```' },
    { kind: 'tool', key: 'c', toolId: 't', name: 'mcp__a_very_long_name__of_a_tool', input: 'x'.repeat(200) }]);
  talk.chosen = 1;
  talk.sending('on its way');
  const draft = new Draft('a draft of more than one row, 也有中文，而且很长很长很长很长很长很长\nsecond\nthird\nfourth\nfifth');
  const items = ['needs', 'working', 'idle', 'trouble', 'stopped'].map((s) => item(`a-session-with-quite-a-long-name-for-a-phone-${s}`, s));
  items.push(item('asks', 'needs', 0, { asks: PERMISSION }), item('chooses', 'needs', 0, { asks: CHOICE }));
  const form = { agent: 'codex', folder: new Draft('~/a/folder'), name: new Draft('n'), message: draft, on: 'message', lately: [{ path: '/a/long/path/to/some/project', at: NOW }, { path: '/b', at: NOW }, { path: '/c', at: NOW }], busy: false };
  const pending = { words: 'something rather long to send → a-session', left: 2 };
  for (const cols of [30, 38, 46, 59, 120]) {
    for (const rows of [8, 12, 19, 27, 31, 52]) {
      const v = { cols, rows, look: LOOK, now: NOW, note: 'a note', since: '2m', files: 12, zh: true };
      const s = session('a-session-with-quite-a-long-name-for-a-phone', 'working');
          const open = { ...v, s, talk: talk.rows(cols, LOOK, { zh: true }), up: 2, news: 3, draft, hint: 'h', question: null, busy: false, waiting: 'another-session-with-a-long-name', from: 0, pending,
        pills: ['Stop', 'Commands', 'Mode', 'Run the tests', 'Commit it'].map((w) => ['x', w, 'teal', w]) };
      const tile = (/** @type {string} */ w) => ['x', w, 'beside it, at some length', 'teal', w];
      const pages = [list({ ...v, items, stopped: true, quick: pending }), list({ ...v, items, only: 'new' }), P.searchPage({ ...v, find: new Draft('zz'), names: items, said: items, looking: true, sel: null, scroll: 0 }),
        chat(open), chat({ ...open, draft: new Draft(), note: '', pending: null }), ...items.map((it) => chat({ ...open, s: it.s })), chat({ ...open, question: PERMISSION }), chat({ ...open, question: CHOICE }),
        chat({ ...open, question: { ...CHOICE, terminal: true } }), P.tilesPage(chat(open), { ...v, title: 'Commands', sub: '/a/path', list: [tile('One'), tile('Two'), tile('Three')], find: new Draft('/x') }),
        P.listPage(chat(open), { ...v, title: 'Contents', list: Array.from({ length: 40 }, (_, n) => ({ words: `head ${n}`, act: `goto:${n}` })), scroll: 5 }), P.listPage(chat(open), { ...v, title: 'Help', list: [{ words: 'Swipe', beside: 'scroll' }], scroll: 0 }),
        P.filesPage({ ...v, s, opened: ['/x/a/b.md'], changed: [{ path: '/x/a/b.md', did: 'new', plus: 3 }, { path: '/x/c.js', did: 'changed', plus: 3, minus: 4 }], read: [{ path: '/y/d.csv', did: 'read' }], cwd: '/x', dir: null,
          find: new Draft(), hits: null, sel: '/x/c.js', scroll: 0 }),
        ...[true, false].map((bare) => P.filePage({ ...v, path: '/x/a-file-with-a-name.js', body: bare ? reading('let a = "one"; // and a comment that goes on for longer than the row does\n'.repeat(90), 'a.js', { cols }) : null,
          error: 'It is not there', part: '38%', others: 2, scroll: 4, bare, busy: true, pills: [['x', 'Contents', 'soft', 'contents']] })),
        P.screenPage({ ...v, s, screen: screenRows('a row\n'.repeat(80), cols, LOOK), up: 3 }), P.createPage({ ...v, ...form }), P.createPage({ ...v, ...form, on: 'name' })];
      pages.forEach((p, k) => {
        assert.equal(p.rows.length, rows, `page ${k} at ${cols}x${rows}`);
        for (const r of p.rows) {
          assert.equal(r.cells.length, cols, `page ${k} at ${cols}x${rows}: ${JSON.stringify(plain(r))}`);
          assert.equal(width(plain(r)), cols, `page ${k} at ${cols}x${rows}: ${JSON.stringify(plain(r))}`);
          for (const h of r.hits) assert.ok(h.from >= 0 && h.to < cols && h.from <= h.to, `page ${k}: ${JSON.stringify(h)}`);
        }
        if (p.cursor) assert.ok(p.cursor.x >= 0 && p.cursor.x < cols && p.cursor.y >= 0 && p.cursor.y < rows, `page ${k}: ${JSON.stringify(p.cursor)}`);
      });
    }
  }
});

test('the list has who needs you first, then who works, then the rest by when something was last said, or one kind of them', () => {
  const items = [item('new', 'idle', 1, { fresh: true }), item('old', 'idle', 180), item('gone', 'stopped'), item('busy', 'working'), item('asks', 'needs')];
  const p = list({ items });
  const at = (/** @type {RegExp} */ re, /** @type {any} */ page = p) => page.rows.findIndex((/** @type {Row} */ r) => re.test(plain(r)));
  const order = [/All 4 .*Needs you 1 .*Working 1 .*New 1/, /asks/, /^ {2}Working/, /busy/, /^ {2}Recent/, /new ●/, /old/, /Stopped 1/].map((re) => at(re));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(!order.includes(-1), String(order));
  assert.equal(at(/gone/), -1);
  assert.equal(tap(p, /what busy said last/), 'open:id-busy');
  assert.equal(tap(p, /Working 1/), 'only:working');
  assert.equal(tap(p, /Stopped/), 'stopped');
  assert.equal(tap(list({ items, stopped: true }), /gone/), 'open:id-gone');
  for (const id of ['id-asks', 'id-busy', 'id-old']) assert.ok(high(p, `open:${id}`) >= 3, id);
  const only = list({ items, only: 'new' });
  assert.ok(at(/new ●/, only) > 0);
  assert.equal(at(/busy|old/, only), -1);
  assert.match(list({ only: 'needs' }).rows.map(plain).join('\n'), /Nothing needs you\./);
});

test('a tap anywhere on a session opens it; a yes or no is answered in the list only when all it is about is seen there', () => {
  const items = [item('asks', 'needs', 0, { asks: PERMISSION }), item('long', 'needs', 0, { asks: { ...PERMISSION, detail: ['Bash command', 'x '.repeat(300)] } }), item('picks', 'needs', 0, { asks: CHOICE }), item('busy', 'working')];
  const p = list({ items });
  const card = (/** @type {string} */ name) => { const y = p.rows.findIndex((r) => new RegExp(` ${name} `).test(plain(r))); return { rows: p.rows.slice(y, y + 5) }; };
  assert.equal(tap(card('asks'), /Yes/), 'reply:id-asks:1');
  assert.equal(tap(card('asks'), /No /), 'reply:id-asks:3');
  assert.match(card('asks').rows.map(plain).join('\n'), /npm test/);
  for (const name of ['long', 'picks']) {
    assert.ok(!card(name).rows.some((r) => r.hits.some((h) => h.act.startsWith('reply:'))), name);
    assert.equal(tap(card(name), /Answer/), `open:id-${name}`);
  }
  const busy = p.rows[p.rows.findIndex((r) => /busy/.test(plain(r)))];
  for (const x of [0, 3, 12, 40, 58]) assert.equal(actAt(busy, x), 'open:id-busy');
  assert.ok(!p.rows.some((r) => r.hits.some((h) => /^(?:halt|nudge|quick)/.test(h.act))), 'nothing in the list stops one or goes on with it');
  assert.equal(tap(list({ pending: { words: 'Yes → asks', left: 2 } }), /Undo/), 'undo');
});

test('a question shows what it is about, and every word of each answer; its buttons are three rows or more', () => {
  for (const rows of [52, 31, 27]) {
    const p = chat({ rows, s: session('s', 'needs'), question: PERMISSION });
    const said = p.rows.map(plain).join('\n');
    assert.match(said, /npm test/);
    assert.match(said.replace(/[\s│]+/g, ' '), /don't ask again for: npm test:\* in \/data\/a\/rather\/long\/path\/of\/a\/project/);
    for (const k of ['1', '2', '3']) assert.ok(high(p, `answer:${k}`) >= 3, `${k} at ${rows}`);
    const y = p.rows.findIndex((r) => /No .* Yes/.test(plain(r)));
    assert.ok(y > 0, 'the no and the yes are beside each other');
    assert.equal(actAt(p.rows[y], 10), 'answer:3');
    assert.equal(actAt(p.rows[y], 50), 'answer:1');
    assert.equal(tap(p, /No, and say why/), 'refuse');
    assert.equal(tap(p, /Later/), 'later');
    assert.equal(p.cursor, null);
  }
  const p = chat({ s: session('s', 'needs'), question: CHOICE });
  assert.equal(tap(p, /It is not\./), 'answer:2');
  assert.equal(tap(p, /My own answer/), 'screen');
  const left = chat({ question: { ...CHOICE, leaves: true } });
  assert.ok(left.rows.flatMap((r) => r.hits.map((h) => h.act)).includes('leave'), 'one that a command brought can be left');
  assert.ok(!chat({ question: CHOICE }).rows.flatMap((r) => r.hits.map((h) => h.act)).includes('leave'));
  const only = chat({ question: { ...CHOICE, terminal: true } });
  assert.equal(tap(only, /Answer on its screen/), 'screen');
  assert.ok(!only.rows.some((r) => r.hits.some((h) => h.act.startsWith('answer:'))));
  // what does not fit is said to be more, never left out in silence
  const much = chat({ question: { ...PERMISSION, detail: Array.from({ length: 24 }, (_, i) => `line ${i}`) } });
  assert.match(much.rows.map(plain).join('\n'), /… \d+ more on its screen/);
  assert.equal(tap(much, /more on its screen/), 'screen');
});

test('what is typed is where the cursor is, and only an agent that reads is sent it', () => {
  const p = chat({ cols: 34, draft: new Draft('one two three four five six seven eight') });
  const at = /** @type {{x: number, y: number}} */ (p.cursor);
  assert.match(plain(p.rows[at.y]), /eight/);
  assert.equal(at.x, plain(p.rows[at.y]).indexOf('eight') + 5);
  assert.equal(tap(p, /↑/), 'send');
  assert.equal(tap(chat(), /↑/), null);
  assert.equal(tap(chat({ s: session('s', 'starting'), draft: new Draft('kept') }), /↑/), null);
  assert.equal(tap(chat({ s: session('s', 'stopped') }), /Start it again/), 'start');
  assert.equal(tap(chat({ s: session('s', 'trouble', { setup: true }) }), /Open the real terminal/), 'terminal');
  assert.equal(tap(chat({ waiting: 'mdt' }), /mdt needs you/), 'waiting');
});

test('while something further up is read the box gives way, and says how much is new; with something written it stays', () => {
  const talk = Array.from({ length: 80 }, (_, i) => new Talk().rows(59, LOOK)[i] || chat().rows[4]);
  const back = chat({ talk, up: 20, news: 2 });
  assert.equal(tap(back, /2 new/), 'end');
  assert.ok(!back.rows.some((r) => /Message Claude/.test(plain(r))));
  assert.ok(/** @type {number} */ (back.room) > /** @type {number} */ (chat({ talk }).room));
  assert.equal(tap(chat({ talk, up: 20, draft: new Draft('x') }), /↑/), 'send');
});

test('more buttons than fit are a tap further on, and none is lost', () => {
  const list0 = ['Stop', 'Commands', 'Mode', 'Screen', 'Continue', 'Run the tests', 'Commit it'].map((w) => /** @type {any} */ (['', w, 'teal', w]));
  const seen = [];
  for (let from = 0, k = 0; from < list0.length && k < 9; k++) {
    const p = chat({ pills: list0, from });
    seen.push(...list0.map((l) => l[3]).filter((w) => p.rows.some((r) => r.hits.some((h) => h.act === w))));
    assert.ok(p.rows.some((r) => r.hits.some((h) => h.act === 'more')));
    from = /** @type {number} */ (p.shown);
  }
  assert.deepEqual(seen, list0.map((l) => l[3]));
});

test('a run of steps is one line, which says what failed, and opens; a file in it, or in an answer, opens too', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-talk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'report.md'), '# hi\n');
  const talk = new Talk(dir);
  const step = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ input, /** @type {boolean|null} */ failed) => talk.take([{ kind: 'tool', key: id, toolId: id, name, input },
    ...(failed === null ? [] : [/** @type {any} */ ({ kind: 'tool_result', key: `${id}r`, toolId: id, text: '', isError: failed })])]);
  step('a', 'Bash', 'cd /a/b && npm test\nmore', false);
  step('b', 'Edit', '/a/b/c.js', false);
  step('c', 'Bash', 'false', true);
  assert.deepEqual(lines(talk.rows(59, LOOK)), ['  ✓  3 steps · 1 file changed · 1 failed                ›']);
  step('d', 'Grep', 'needle', null);
  assert.deepEqual(lines(talk.rows(59, LOOK)), ['  ●  needle                                           4 ›']);
  talk.pieces[0].open = true;
  talk.pieces[0].laid = null;
  const rows = talk.rows(59, LOOK);
  assert.deepEqual(lines(rows).slice(1), ['   │ Run     npm test', '   │ Edit    c.js', '   │ Run     false', '   │ Search  needle']);
  assert.equal(tap({ rows }, /c\.js/), 'file:/a/b/c.js');
  talk.settle();
  assert.match(lines(talk.rows(59, LOOK))[0], /✓ {2}4 steps/);

  talk.take([{ kind: 'text', key: 't', text: 'It is in `report.md`, not in missing.md or e.g. this one.' }]);
  assert.deepEqual(talk.named(), [path.join(dir, 'report.md')]);
  assert.equal(tap({ rows: talk.rows(59, LOOK) }, /Preview/), `file:${path.join(dir, 'report.md')}`);
  assert.equal(tap({ rows: talk.rows(59, LOOK) }, /It is in/), 'piece:1');
  talk.chosen = 1;
  assert.equal(tap({ rows: talk.rows(59, LOOK, { zh: false }) }, /中文/), 'zh:1');
  assert.ok(!talk.rows(59, LOOK).some((r) => /中文/.test(plain(r))));
});

test('only text is previewed: a program, a picture and a folder say that they are not', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (/** @type {string} */ name, /** @type {string|Buffer} */ data) => { fs.writeFileSync(path.join(dir, name), data); return path.join(dir, name); };
  assert.equal(F.readText(put('a.txt', '中文 ok\n')).text, '中文 ok\n');
  assert.equal(F.readText(put('empty', '')).text, '');
  assert.throws(() => F.readText(put('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]))), /not a text file/);
  assert.throws(() => F.readText(put('latin', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))), /not a text file/);
  assert.throws(() => F.readText(dir), /not a file to read/);
  assert.throws(() => F.readText(path.join(dir, 'gone')), /not there any more/);
  const big = F.readText(put('big.log', `${'一行文字\n'.repeat(200000)}`));       // cut at a line, not in a character
  assert.equal(big.whole, false);
  assert.ok(big.text.endsWith('\n'));
  assert.deepEqual(F.inFolder(dir).map((f) => f.name), ['a.png', 'a.txt', 'big.log', 'empty', 'latin']);
});

test('what you send is shown at once, and once: until the conversation has it', () => {
  const talk = new Talk('/x');
  talk.take([{ kind: 'text', key: 'a', text: 'Hello.' }]);
  talk.sending('do this ');
  talk.take([{ kind: 'text', key: 'b', text: 'Still at the first thing.' }]);
  const said = () => lines(talk.rows(59, LOOK)).filter((l) => /[a-z]/.test(l)).map((l) => l.replace(/[▐▌]/g, '').trim());
  assert.deepEqual(said(), ['Hello.', 'Still at the first thing.', 'do this', '✓ sent, not read yet']);
  talk.take([{ kind: 'prompt', key: 'c', text: 'do this' }]);
  assert.deepEqual(said(), ['Hello.', 'Still at the first thing.', 'do this']);
  assert.equal(talk.sent.length, 0);
});

test('an answer is shown in Chinese or as it was, all of them or one, and its code can be taken alone', () => {
  const talk = new Talk('/x');
  talk.take([{ kind: 'text', key: 'a', text: 'Run it:\n\n```sh\nnpm test\n```\n' }]);
  const p = talk.pieces[0];
  const said = (/** @type {boolean|null} */ zh) => { p.laid = null; return lines(talk.rows(59, LOOK, { zh })).join('\n'); };
  assert.match(said(true), /Run it:[^]*Translating…/);
  p.other = { text: '运行：', failed: false };
  assert.match(said(true), /运行/);
  assert.doesNotMatch(said(true), /Run it/);
  assert.match(said(false), /Run it/);
  p.turned = true;
  assert.match(said(true), /Run it/);
  assert.match(said(false), /运行/);
  assert.equal(codeIn('a\n```js\nx = 1\n\ny\n```\nb\n~~~\nz\n~~~\n'), 'x = 1\n\ny\n\nz');
  assert.equal(codeIn('none `here`'), '');
});

test('code has the numbers of its lines, folded ones under themselves, and a comment over several lines in one colour', () => {
  const rows = all(reading('/*\n * for what it is\n */\nconst x = "for"; // for\n\tlong(1, 2, 3, 4, 5, 6, 7, 8, 9);\n', 'a.js', { cols: 30 })).slice(2);
  assert.deepEqual(lines(rows), ['   1  /*', '   2   * for what it is', '   3   */', '   4  const x = "for"; // for', '   5      long(1, 2, 3, 4, 5,', '   ·   6, 7, 8, 9);']);
  const fg = (/** @type {number} */ y, /** @type {string} */ word) => rows[y].cells[plain(rows[y]).indexOf(word)].fg;
  assert.equal(fg(1, 'for'), LOOK.c.dim);
  assert.equal(fg(3, 'const'), LOOK.c.violet);
  assert.equal(fg(3, '"for"'), LOOK.c.green);
  assert.equal(fg(3, '// for'), LOOK.c.dim);
  assert.deepEqual(lines(all(reading('# Head\n\nsome **bold** text', 'a.md'))).filter(Boolean).slice(1), ['  Head', '  some bold text']);
  assert.match(plain(all(reading('# Head', 'a.md', { source: true }))[2]), /1 {2}# Head/);
});

test('a file is put in Chinese in parts, only those that are looked at, and what is read stays where it is', () => {
  /** @type {Map<string, string>} */ const known = new Map();
  const zh = (/** @type {string} */ s) => known.get(s);
  const text = `# One\n\n${'words of the first part. '.repeat(20)}\n\n\`\`\`js\nconst untouched = 1;\n\`\`\`\n\n## Two\n\nthe second part\n\n## 三\n\n已经是中文了\n`;
  const r = reading(text, 'a.md', { zh });
  assert.deepEqual(r.heads().map((h) => [h.words, h.level]), [['One', 1], ['Two', 2], ['三', 2]]);
  assert.deepEqual(r.wanted(0, 1000).map((s) => s.split('\n')[0]), ['# One', '## Two']);       // not the code, nor what is Chinese
  assert.deepEqual(r.wanted(0, 3).map((s) => s.split('\n')[0]), ['# One']);
  const two = () => all(r).findIndex((row) => /^ {2}Two/.test(plain(row)));
  const was = two();
  const now = r.put(r.wanted(0, 3)[0], '# 一\n\n短', was);
  assert.equal(now, two());
  assert.ok(now < was);
  assert.match(lines(all(r)).join('\n'), /const untouched = 1;/);

  // of code, the comments
  const code = 'const a = 1; // stays\n\n  // what this does\n  // and why\nfunction b() {}\n/** @type {string} */\n#x\n';
  const c = reading(code, 'a.js', { zh });
  assert.deepEqual(c.wanted(0, 99), ['what this does\nand why']);
  c.put('what this does\nand why', '它做什么', 0);
  assert.deepEqual(lines(all(c)).slice(2, 6), ['   1  const a = 1; // stays', '   2', '   3    // 它做什么', '   5  function b() {}']);
  // of plain text, all; and nothing is asked for when it is read as it is
  assert.deepEqual(reading('some words here\n', 'a.txt', { zh }).wanted(0, 9), ['some words here']);
  assert.deepEqual(reading('some words here\n', 'a.txt').wanted(0, 9), ['some words here']);
  assert.equal(F.foreign('这里有 one 个词，其余都是中文'), false);
});

test('what was changed in a file is all its changes, the last first, with the numbers the lines have since', () => {
  const files = new F.Files();
  const change = (/** @type {number} */ at, /** @type {string[]} */ l) => ({ path: 'src/a.js', did: /** @type {'changed'} */ ('changed'), hunks: [{ oldStart: at, newStart: at, lines: l }], plus: 1, minus: 1 });
  files.take([change(3, [' one', '-two', '+TWO', ' three']), change(9, ['-x', '+y'])], '/x');
  files.take([{ path: '/x/new.md', did: 'new', hunks: [], plus: 4, minus: 0 }, { path: '/x/read.md', did: 'read', hunks: [], plus: 0, minus: 0 }], '/x');
  files.name(['/x/read.md', '/x/named.md']);
  assert.deepEqual(files.list(true).map((f) => [f.path, f.did, f.plus, f.minus]), [['/x/new.md', 'new', 4, 0], ['/x/src/a.js', 'changed', 2, 2]]);
  assert.deepEqual(files.list(false).map((f) => [f.path, f.did]), [['/x/named.md', 'named'], ['/x/read.md', 'read']]);
  const body = F.changesBody(files.list(true)[1], 40, LOOK);
  assert.deepEqual(Array.from({ length: body.length }, (_, i) => plain(body.row(i)).trimEnd()).filter(Boolean),
    [' ⋯ line 9', '     - x', '   9 + y', ' ⋯ line 3', '   3   one', '     - two', '   4 + TWO', '   5   three']);
  assert.equal(F.short(path.join(os.homedir(), 'a/b'), null), '~/a/b');
  assert.equal(F.short('/x/src/a.js', '/x'), 'src/a.js');
  // the project reached by a link, by the agent or by who named the file, as everything under /tmp is on macOS
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccsf-')));
  fs.mkdirSync(path.join(dir, 'real/src'), { recursive: true });
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
  for (const [from, to] of [['link', 'real'], ['real', 'link']]) {
    assert.equal(F.short(path.join(dir, from, 'src/a.js'), path.join(dir, to)), 'src/a.js');
    assert.equal(F.short(path.join(dir, from), path.join(dir, to)), '.');
  }
  assert.equal(F.short(path.join(dir, 'realer/a.js'), path.join(dir, 'link')), path.join(dir, 'realer/a.js'));
  fs.rmSync(dir, { recursive: true });
});

test('the page has the terminal\'s own background, light or dark, and everything on it can be read', () => {
  for (const bg of [[16, 15, 15], [40, 42, 54], [255, 255, 255], [253, 246, 227]]) {
    const { c } = lookFor(/** @type {any} */ (bg), true);
    assert.equal(c.page, bg.join(';'));
    const rgb = (/** @type {string} */ n) => /** @type {any} */ (c[n].split(';').map(Number));
    for (const fg of ['white', 'text', 'soft', 'teal', 'sky', 'indigo', 'violet', 'rose', 'amber', 'green']) assert.ok(contrast(rgb(fg), rgb('page')) >= 3, `${fg} on ${bg}`);
    assert.ok(contrast(rgb('ink'), rgb('teal')) >= 3);
    assert.ok(Math.abs(light(rgb('card')) - light(rgb('page'))) > 0.001);
  }
});

test('an agent\'s screen is folded at words, under where a row began, its rules cut, and its colours made readable', () => {
  const rows = (/** @type {string} */ s, /** @type {number} */ cols) => lines(screenRows(s, cols, LOOK));
  assert.deepEqual(rows(`${'─'.repeat(60)}\n  1. a choice that is longer than the phone is wide\nshort\n\n\n`, 24),
    ['─'.repeat(24), '  1. a choice that is', '     longer than the', '     phone is wide', 'short']);
  assert.deepEqual(rows('● Bash(a command)\n  ⎿  what it said, in many words', 20), ['● Bash(a command)', '  ⎿  what it said,', '     in many words']);
  assert.deepEqual(rows(`│ ${'word '.repeat(8)}│`, 24), ['│ word word word word', 'word word word word']);
  assert.deepEqual(rows('中文字中文字中文字', 8), ['中文字中', '文字中文', '字']);
  assert.deepEqual(rows(`${'─'.repeat(50)} name ─`, 10), ['─'.repeat(10)]);
  const [row] = screenRows('\x1b[38;2;95;95;95mgrey \x1b[38;5;25mblue\x1b[0m \x1b[48;2;240;240;240mlight\x1b[0m', 40, LOOK);
  for (const k of row.cells.filter((x) => x.ch.trim())) assert.ok(contrast(/** @type {any} */ (k.fg.split(';').map(Number)), /** @type {any} */ (k.bg.split(';').map(Number))) >= 4, JSON.stringify(k));
  const none = { fg: null, bg: null, bold: false, italic: false, line: false, turned: false };
  assert.deepEqual(marksOf('\x1b[1;4;31mx\x1b[22;24;39my', none).marks.map((m) => [m.ch, m.style.bold, m.style.line, !!m.style.fg]), [['x', true, true, true], ['y', false, false, false]]);
});

test('a picture made of dots that is wider than the phone is left out whole, and one that fits, or a spinner, stays', () => {
  const rows = (/** @type {string} */ s, /** @type {number} */ cols) => lines(screenRows(s, cols, LOOK));
  const sign = [`${' '.repeat(30)}⣀⣤⣤⣤⣀⣀`, `${' '.repeat(25)}⣠⣶⣿⣿⣿⣿⣿⣿⣿⣿⣦⣤⣤⣤⣤`, `${' '.repeat(28)}⠙⠛⠛⠛`].join('\n');
  assert.deepEqual(rows(`Codex\n${sign}\n› Ask Codex`, 36), ['Codex', '› Ask Codex']);
  assert.equal(rows(`Codex\n${sign}\n› Ask Codex`, 60).length, 5);
  assert.equal(rows(`⠹ Working on what you asked for, with ${'words '.repeat(6)}`, 36).length > 1, true);
});

test('rows that only moved are scrolled there, and the terminal then has what the page has', () => {
  const page = (/** @type {number} */ from) => ['head', 'tabs', ...Array.from({ length: 20 }, (_, i) => `row ${from + i}`), 'foot', 'box'];
  for (const by of [1, 3, 12, -1, -7]) {
    const drawn = page(100);
    const screen = [...drawn];
    const next = page(100 + by);
    const s = moved(drawn, next);
    const m = /** @type {any} */ (/\x1b\[(\d+);(\d+)r\x1b\[(\d+)([ST])\x1b\[r/.exec(s));
    assert.ok(m, `by ${by}: ${JSON.stringify(s)}`);
    const [top, bottom, n] = [Number(m[1]) - 1, Number(m[2]) - 1, Number(m[3])];   // as a terminal does it
    const part = screen.slice(top, bottom + 1);
    screen.splice(top, part.length, ...(m[4] === 'S' ? [...part.slice(n), ...Array(n).fill('')] : [...Array(n).fill(''), ...part.slice(0, -n)]));
    assert.deepEqual(drawn, screen);
    assert.ok(next.filter((r, i) => r !== drawn[i]).length <= Math.abs(by) + 1, `by ${by}: ${next.filter((r, i) => r !== drawn[i]).length} rows left to draw`);
  }
  assert.equal(moved(page(0), page(500)), '');
  assert.equal(moved(page(0), page(0)), '');
  assert.equal(moved([], page(0)), '');
});

/** @returns {{app: App, wrote: string[]}} */
function lone() {
  /** @type {string[]} */ const wrote = [];
  return { app: new App({ inp: {}, out: { columns: 59, rows: 27, write: (/** @type {string} */ s) => wrote.push(s) }, env: {} }), wrote };
}

test('a terminal\'s answers are not taken for typing: its background, its icons, and whether it shows states', () => {
  const { app, wrote } = lone();
  app.all = /** @type {any} */ ([session('busy', 'working'), session('asks', 'needs')]);
  const told = () => wrote.splice(0).join('').match(/\x1b\]7501;[^\x1b]*/g);
  app.tell();
  assert.equal(told(), null);
  app.input('\x1b]11;rgb:ffff/fefe/fdfd\x1b\\\x1bP>|libghostty\x1b\\\x1b]7501;?:states=idle,wor');       // in two reads
  app.input('king:kinds=permission\x1b\\\x1b[?62;22c');
  assert.equal(app.look.c.page, '255;254;253');
  assert.equal(app.look.i.search, '\uf002');
  assert.equal(app.page, 'sessions');                   // nothing was typed, or it would be the search
  assert.deepEqual(told(), [`\x1b]7501;state=blocked:kind=permission:app=ccs:title=${Buffer.from('asks').toString('base64')}`]);
  app.tell();
  assert.equal(told(), null);                           // nothing new to say
  clearTimeout(app.timers.frame);
  const other = lone().app;
  other.input('\x1b[?1;2c');
  assert.equal(other.look.i.search, '⌕');               // a terminal that is not known to have them
});

test('what is cut says so, a wide character never in half, and a path keeps its end', () => {
  assert.equal(cut('longer', 5), 'long…');
  assert.equal(cut('中文字', 4), '中…');
  assert.equal(cutPath('/data/users/me/projects/one', 16), '…/projects/one');
  assert.equal(cutPath('/a/b', 16), '/a/b');
  assert.match(textOf(chat().rows[0]), /\x1b\[0m$/);
});

test('Claude\'s mode is read from the row below its input, whatever else is there, and never guessed', () => {
  const { shown, plain: usual } = /** @type {any} */ (require('../../src/agents/claude.js').mode);
  for (const [row, mode] of [['  ⏵⏵ auto mode on (shift+tab to cycle)', 'auto'], ['⏵⏵ auto mode on · 1 shell · esc to interrupt · ↓ to manage', 'auto'],
    ['  ⏸ plan mode on · 2 shells', 'plan'], ['⏵⏵ accept edits on (shift+tab to cycle)', 'accept edits'], ['⏵⏵ bypass permissions on', 'bypass permissions']]) assert.equal(shown.exec(row)[1], mode);
  for (const row of ['  ? for shortcuts', 'the lights are on', 'auto mode on in a sentence']) assert.equal(shown.exec(row), null);
  assert.ok(usual.test('  ? for shortcuts'));
});

/** An app on a session, or on the list, whose taps are only noted. @param {object|null} [more] of what is open */
function opened(more = {}) {
  const { app, wrote } = lone();
  /** @type {string[]} */ const did = [];
  app.ready = true;
  app.touch = true;
  const s = session('s', 'idle');
  const talk = new Talk('/x');
  talk.take([{ kind: 'text', key: 't', text: Array.from({ length: 90 }, (_, i) => `line ${i}`).join('\n\n') }]);
  if (more) {
    app.open = /** @type {any} */ ({ s, talk, files: new F.Files(), up: 0, was: 0, news: 0, question: null, busy: false, mode: 'auto', tab: 'chat', from: 'files', opened: [], shown: new Map(), dir: null, find: new Draft(), hits: null,
      fileScroll: 0, fileSel: null, sheet: null, sheetScroll: 0, typed: null, screen: null, hint: null, pillsFrom: 0, pillsNext: 0, promptAt: 0, lastAt: 0, ...more });
  }
  const act = app.act.bind(app);
  app.act = async (/** @type {string} */ a) => { did.push(a); if (/^(?:commands|help|shut|end|more|undo|search|only|tab|contents|goto)/.test(a)) await act(a); };
  app.show = async (/** @type {any} */ x) => { did.push(`show ${x.name}`); };
  app.home = () => { did.push('home'); };
  const draw = () => { clearTimeout(app.timers.frame); app.timers.frame = undefined; app.paint(); };
  draw();
  const at = (/** @type {RegExp} */ re) => { const y = app.view.rows.findIndex((r) => re.test(plain(r))); return { b: 0, x: plain(app.view.rows[y]).search(re) + 2, y: y + 1, up: false }; };
  const swipe = (/** @type {number} */ n, /** @type {boolean} */ on) => { for (let k = 0; k < n; k++) app.mouse({ b: on ? 65 : 64, x: 9, y: 9, up: false }); };
  const stop = () => { app.over = true; for (const t of Object.values(app.timers)) clearTimeout(t); };
  return { app, did, at, draw, swipe, stop, wrote };
}
const wait = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });

test('a button that has just come under a finger is not tapped, and only a tap answers', async () => {
  const a = opened();
  a.app.mouse(a.at(/⋮/));
  assert.deepEqual(a.did.splice(0), ['menu']);            // one that has been there is
  await a.app.act('shut');
  a.did.length = 0;
  a.app.handAt = 0;
  a.app.askedAt = Date.now();
  Object.assign(/** @type {any} */ (a.app.open), { question: PERMISSION });   // the agent asks, by itself
  a.draw();
  const yes = { ...a.at(/No .* Yes/), x: 50 };
  a.app.mouse(yes);
  a.app.text('1');
  assert.deepEqual(a.did, []);
  assert.equal(a.app.draft().text(), '1');                // what is typed is for your message
  await wait(650);
  a.app.mouse(yes);
  assert.deepEqual(a.did.splice(0), ['answer:1']);
  a.stop();
});

test('a swipe only scrolls, however far it goes on past an end', async () => {
  const a = opened();
  const o = /** @type {any} */ (a.app.open);
  a.app.all = /** @type {any} */ ([o.s, session('waits', 'needs')]);
  a.swipe(20, false);
  a.draw();
  assert.equal(o.up, 20);
  a.swipe(80, true);
  await wait(260);
  assert.equal(o.up, 0);
  assert.deepEqual(a.did, []);
  a.stop();
  const b = opened(null);
  b.swipe(40, false);
  await wait(260);
  assert.deepEqual(b.did, []);
  b.app.key('tab');                                       // nor does a double tap in the list
  b.app.key('left');
  assert.deepEqual([b.did, b.app.only], [[], 'all']);
  b.stop();
});

test('a key that does something to the agent has to be pressed twice, and never costs you what you wrote', () => {
  const a = opened({ s: session('s', 'working'), mode: 'auto' });
  /** @type {string[]} */ const said = [];
  a.app.say = (/** @type {string} */ t) => { said.push(t); };
  a.app.draft().insert('half a thought');
  a.app.key('cancel');
  assert.deepEqual([a.did, a.app.draft().text()], [[], 'half a thought']);
  assert.match(said[0], /\^C again to stop/);
  a.app.key('back-tab');                                  // another key between is no second press
  assert.match(said[1], /Its mode is auto\. Press again/);
  a.app.key('cancel');
  assert.deepEqual(a.did, []);
  a.app.key('cancel');
  assert.deepEqual(a.did, ['stop']);
  a.app.key('back-tab');
  a.app.key('back-tab');
  assert.deepEqual(a.did, ['stop', 'mode']);
  a.app.key('cancel');
  a.app.asking.at -= 5000;                                // nor is one long after
  a.app.key('cancel');
  assert.deepEqual(a.did, ['stop', 'mode']);
  /** @type {any} */ (a.app.open).s = session('s', 'idle');
  a.app.key('cancel');
  a.app.key('cancel');
  assert.deepEqual(a.did, ['stop', 'mode']);
  assert.equal(a.app.draft().text(), 'half a thought');
  a.stop();
});

test('with nothing that translates a double tap goes to the end of the last answer and to its beginning; holding and dragging moves only the cursor, and a tap in a file does nothing', () => {
  const a = opened();
  const o = /** @type {any} */ (a.app.open);
  o.up = 30;
  a.app.key('tab');
  assert.equal(o.up, 0);
  a.app.key('tab');                                       // from the end, to where the last answer begins
  a.draw();
  assert.match(plain(a.app.view.rows[2]), /^ {2}line 0 /);
  Object.assign(o, { read: true, up: 0, s: { ...o.s, state: 'working' } });    // it works: that is said under the answer
  a.draw();
  assert.ok(a.app.view.rows.some((r) => /Thinking…/.test(plain(r))));
  a.app.key('tab');
  a.draw();
  assert.match(plain(a.app.view.rows[2]), /^ {2}line 0 /, 'and the answer has its first line all the same');
  a.app.keepPlace(o, () => o.talk.take([{ kind: 'text', key: 'n', text: 'And more of it.' }]));
  a.draw();
  assert.match(plain(a.app.view.rows[2]), /^ {2}line 0 /, 'nor does what comes move it');
  o.s = { ...o.s, state: 'idle' };
  a.draw();
  assert.match(plain(a.app.view.rows[2]), /^ {2}line 0 /, 'nor that it stops working');
  o.talk.pieces.pop();
  Object.assign(o, { up: 0 });
  for (const key of ['left', 'right']) a.app.key(key);
  assert.equal(o.tab, 'chat');
  assert.deepEqual(a.did, []);
  a.app.draft().insert('ab');
  a.app.key('left');
  assert.equal(a.app.draft().col, 1);
  a.stop();

  const text = Array.from({ length: 200 }, (_, i) => `row ${i}`).join('\n');
  const file = opened({ tab: '/x/a.js', opened: ['/x/a.js'], shown: new Map([['/x/a.js', { mode: 'text', scroll: 0, text, bytes: 9, whole: true, at: 1, error: '', zh: false, bare: false, body: null, key: '', heads: [] }]]) });
  const f = /** @type {any} */ (file.app.open).shown.get('/x/a.js');
  file.app.mouse({ b: 0, x: 20, y: 25, up: false });
  assert.equal(f.scroll, 0);
  const room = /** @type {number} */ (file.app.view.room);
  file.swipe(9, true);
  assert.equal(f.scroll, 9);
  file.draw();
  assert.ok(f.bare && /** @type {number} */ (file.app.view.room) > room);      // reading on, its buttons are away
  file.swipe(9, false);
  file.draw();
  assert.ok(!f.bare);
  file.swipe(30, false);                                  // at its beginning a swipe on does nothing
  assert.deepEqual(file.did, []);
  file.stop();
});

test('a slash finds a command by its name, and one that has no button is sent as it is typed', () => {
  const a = opened();
  a.app.text('/');
  assert.equal(/** @type {any} */ (a.app.open).sheet, 'commands');
  a.app.text('comp');
  assert.deepEqual(a.app.commandList().map((t) => t[1]), ['Compact it', 'Send /comp']);
  a.app.key('enter');
  assert.deepEqual(a.did, ['cmd:2']);
  a.app.text('zz');
  assert.deepEqual(a.app.commandList().map((t) => [t[1], t[4]]), [['Send /compzz', 'typed']]);
  a.app.key('escape');
  assert.equal(/** @type {any} */ (a.app.open).sheet, null);
  a.stop();
});

test('the agent\'s own screen gives way only when a command\'s menu is done, not to what is only written or printed there', () => {
  const free = '• done\n\n› \x1b[2mAsk Codex to do anything\x1b[0m\n';
  const menu = '  Select Model\n› 1. big\n  2. small\n  enter select · esc back\n';
  const on = (/** @type {object} */ more = {}) => {
    const a = opened({ screen: free, line: '', ran: false, menu: false, rest: 0, ...more });
    const o = /** @type {any} */ (a.app.open);
    o.s = { ...o.s, agent: 'codex' };
    return { ...a, o, done: (/** @type {string[]} */ ...screens) => screens.map((s) => a.app.menuDone(o, s)) };
  };
  const ran = on({ ran: true });
  assert.deepEqual(ran.done(free, menu, menu, free, free), [false, false, false, false, true], 'and it is seen twice that it is');
  ran.stop();
  const prints = on({ ran: true });
  assert.deepEqual(prints.done('› /pwd\n', free, free, free), [false, false, false, false]);
  prints.stop();
  const looks = on();
  assert.deepEqual(looks.done(menu, free, free), [false, false, false], 'no command was run');

  assert.equal(looks.app.entered(looks.o, '/new\r'), '/new');
  assert.equal(looks.app.entered(looks.o, '\x1b[200~/clear\x1b[201~'), null);
  assert.equal(looks.app.entered(looks.o, '\r'), '/clear');
  for (const key of ['h', 'i', 'x', '\x7f']) assert.equal(looks.app.entered(looks.o, key), null);
  assert.equal(looks.app.entered(looks.o, '\r'), 'hi');
  looks.app.entered(looks.o, '/cl');
  looks.app.entered(looks.o, '\t');                                           // the agent completes it: its screen has the rest
  looks.o.screen = '› /clear\n';
  assert.equal(looks.app.entered(looks.o, '\r'), '/clear');
  looks.stop();
});

test('a question that comes late is brought into the conversation, but not from under who opened the agent\'s screen or uses it', () => {
  const q = { question: 'Go on?', detail: [], options: [{ key: '1', label: 'Yes', about: '', typed: false }], terminal: false };
  const asks = (/** @type {object} */ more, /** @type {string} */ keys = '') => {
    const a = opened({ screen: '', line: '', ran: true, menu: false, rest: 0, brought: true, question: q, ...more });
    const o = /** @type {any} */ (a.app.open);
    if (keys) a.app.press(keys);
    const late = a.app.asksLate(o);
    a.stop();
    return late;
  };
  assert.equal(asks({}), true);
  assert.equal(asks({ question: null }), false);
  assert.equal(asks({ question: { ...q, terminal: true } }), false, 'it is answered on that screen only');
  assert.equal(asks({ brought: false }), false, 'you opened it');
  assert.equal(asks({}, '\x1b[B'), false, 'you are choosing there');
  assert.equal(asks({ screen: null }), false);
});

test('a path is for the box, whether it comes at once or a character at a time; a command stays one', () => {
  const file = '/tmp/3f1c9f6e-photo.png';
  for (const parts of [[`${file} `], [...file]]) {
    const a = opened();
    for (const part of parts) a.app.text(part);
    assert.equal(/** @type {any} */ (a.app.open).sheet, null);
    assert.equal(a.app.draft().text().trim(), file);
    a.stop();
  }
  const a = opened();
  for (const ch of '/model a/b') a.app.text(ch);
  assert.equal(/** @type {any} */ (a.app.open).sheet, 'commands');
  assert.equal(a.app.draft().text(), '');
  a.stop();
});

test('what one tap sends can be undone for a moment, and is sent after it', async () => {
  const a = opened();
  /** @type {string[]} */ const sent = [];
  a.app.soon('Commit it', async () => { sent.push('Commit it'); });
  assert.match(a.app.compose().rows.map(plain).join('\n'), /Sending “Commit it”.*Undo/);
  await a.app.act('undo');
  await wait(100);
  a.app.soon('first', async () => { sent.push('first'); });
  a.app.soon('second', async () => { sent.push('second'); });   // the first is not undone by it
  await wait(50);
  assert.deepEqual(sent, ['first']);
  await wait(2900);
  assert.deepEqual(sent, ['first', 'second']);
  assert.equal(a.app.pending, null);
  a.stop();
});

test('the name of a session leads to those you were in last, at a desk or here, and not to itself nor to those that have ended', async () => {
  const a = opened();
  const o = /** @type {any} */ (a.app.open);
  a.app.all = /** @type {any} */ ([o.s, session('long ago', 'idle', { usedAtMs: 1000 }), session('here lately', 'idle', { usedAtMs: 2000 }), session('at the desk', 'working', { attached: 1 }), session('ended', 'stopped')]);
  a.app.prefs = { visits: { 'id-here lately': Date.now() - 1000 } };
  assert.deepEqual(a.app.lately().map((s) => s.name), ['at the desk', 'here lately', 'long ago']);
  const y = a.app.view.rows.findIndex((r) => /‹ {2}● s /.test(plain(r)));
  assert.equal(actAt(a.app.view.rows[y], 2), 'back');
  assert.equal(actAt(a.app.view.rows[y], 5), 'switch');
  a.app.others = a.app.lately().map((s) => ({ s, line: 'x', kind: P.groupOf({ s }), at: NOW, fresh: false }));
  o.sheet = 'switch';
  const page = a.app.compose();
  assert.equal(tap(page, /here lately/), 'open:id-here lately');
  assert.equal(tap(page, /All sessions/), 'later');
  assert.equal(actAt(page.rows[0], 9), 'shut');
  a.stop();
});

test('of a row that changed a little only that is sent, and the terminal then has all of it', () => {
  const { Terminal } = require('@xterm/headless');
  const draw = (/** @type {string} */ text, /** @type {string} */ fg = 'text') => { const c = new Canvas(30, 1, LOOK); c.put(1, 0, text, fg); return c.rows[0]; };
  const pairs = [['working 1m', 'working 2m'], ['中文字 ok', '中a字 ok'], ['a中b', 'ab中'], ['x', ''], ['', '全部换掉了的一行'], ['same', 'same']];
  return Promise.all(pairs.map(async ([a, b]) => {
    const term = new Terminal({ cols: 30, rows: 2, allowProposedApi: true });
    const write = (/** @type {string} */ s) => new Promise((r) => { term.write(s, () => r(null)); });
    const [was, now] = [draw(a), draw(b, 'teal')];
    const plainly = draw(b);
    await write(`\x1b[1;1H${textOf(was)}`);
    const s = changeOf(was, plainly, 0);
    await write(s);
    assert.equal(/** @type {any} */ (term.buffer.active.getLine(0)).translateToString(), plain(plainly), `${a} → ${b}`);
    assert.ok(s.length <= textOf(plainly).length + 8);
    if (a === b) assert.equal(s, '');
    assert.notEqual(changeOf(plainly, now, 0), b ? '' : null);                 // a colour alone is a change
    term.dispose();
  }));
});

test('a finger that misses something small by a little means it, and never another of what fills a page', () => {
  const c = new Canvas(30, 6, LOOK);
  c.hit(0, 0, 30, 6, 'piece:1');
  c.hit(5, 2, 6, 1, 'copy:1');
  assert.equal(touched(c.rows, 6, 2), 'copy:1');
  assert.equal(touched(c.rows, 6, 3), 'copy:1');
  assert.equal(touched(c.rows, 12, 2), 'copy:1');
  assert.equal(touched(c.rows, 20, 4), 'piece:1');
  const l = new Canvas(30, 6, LOOK);
  l.hit(0, 0, 30, 2, 'answer:1');
  l.hit(0, 3, 30, 3, 'open:a');
  assert.equal(touched(l.rows, 4, 2), null);                                    // between two: neither
});

test('a conversation says when things were said after a pause, and where what is new begins', () => {
  const talk = new Talk('/x');
  const at = Date.parse('2026-12-28T08:00:00Z');
  talk.take([{ kind: 'prompt', key: 'a', text: 'one', at }, { kind: 'text', key: 'b', text: 'two', at: at + 60000 }, { kind: 'text', key: 'c', text: 'three', at: at + 3600000 * 5 }]);
  talk.seen = 'b';
  const rows = lines(talk.rows(59, LOOK, { clock: (ms) => new Date(ms).toISOString().slice(11, 16) })).map((l) => l.replace(/[▐▌▗▄▖▝▀▘]/g, '').trim()).filter(Boolean);
  assert.deepEqual(rows, ['08:00', 'one', 'two', '13:00', `${'─'.repeat(24)}  New  ${'─'.repeat(24)}`, 'three']);
  talk.seen = 'gone';
  assert.equal(talk.firstNew(), null);
});

test('answers are read in Chinese from the start, until it is chosen otherwise, and that is kept', () => {
  const { app } = lone();
  assert.equal(app.inChinese(), true);
  app.prefs = /** @type {any} */ ({ chinese: false });    // what an earlier one wrote by itself is no choice
  assert.equal(app.inChinese(), true);
  app.section = { chinese: false };
  assert.equal(app.inChinese(), false);
  app.keepPrefs = () => {};
  app.turnChinese();
  assert.equal(app.inChinese(), true);
  assert.equal(app.prefs.original, false);
  app.section = {};
  app.turnChinese();
  assert.equal(app.inChinese(), false);
  for (const t of Object.values(app.timers)) clearTimeout(t);
});

test('only what is not Chinese already is put in Chinese, and code alone is not', () => {
  assert.equal(sayable('It is done.'), true);
  assert.equal(sayable('已经改好了，见 `src/cli/phone.js` 和 `npm test`。'), false);
  assert.equal(sayable('```sh\nnpm test -- --run\n```'), false);
  const talk = new Talk('/x');
  talk.take([{ kind: 'text', key: 'a', text: '已经改好了。' }]);
  talk.chosen = talk.pieces[0].n;
  assert.doesNotMatch(lines(talk.rows(59, LOOK, { zh: true })).join('\n'), /Translating|Original|中文/);
  talk.take([{ kind: 'text', key: 'b', text: 'It is done.' }]);
  const p = talk.pieces[1];
  Object.assign(p, { other: { text: 'the server did not answer', failed: true }, laid: null });
  talk.chosen = p.n;
  const failed = lines(talk.rows(59, LOOK, { zh: true })).join('\n');
  assert.match(failed, /It is done\.[^]*中文[^]*the server did not answer/);           // a tap asks again
  assert.doesNotMatch(failed, /Original/);
});

test('what is being read stays where it is while an answer gets shorter in Chinese, or steps are opened', () => {
  const long = (/** @type {string} */ k, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => `${k} ${i}`).join('\n\n');
  const talk = new Talk('/x');
  talk.take([{ kind: 'text', key: 'a', text: long('first', 30) }, { kind: 'text', key: 'b', text: long('second', 30) }, { kind: 'text', key: 'c', text: long('third', 30) }]);
  const a = opened({ talk });
  const o = /** @type {any} */ (a.app.open);
  const top = () => { a.draw(); return plain(a.app.view.rows[2]).trim(); };
  const shorter = (/** @type {number} */ n, /** @type {string} */ k) => a.app.keepPlace(o, () => { a.app.zh = true; Object.assign(talk.pieces[n], { text: long(k, 10), laid: null }); });
  a.app.settle();
  a.app.toRow(o, talk.spans[1].from);
  assert.equal(top(), 'second 0');
  shorter(0, 'one');                                       // above it
  assert.equal(top(), 'second 0');
  shorter(2, 'three');                                     // under it
  assert.equal(top(), 'second 0');
  shorter(1, 'two');                                       // itself
  assert.equal(top(), 'two 0');
  o.up = 0;
  shorter(2, 'end');                                       // at the end it stays at the end
  assert.equal(o.up, 0);
  // under a panel, which stays
  a.app.toRow(o, talk.spans[1].from);
  Object.assign(o, { sheet: 'contents' });
  const seen = a.app.view;
  shorter(0, 'x');
  assert.equal(o.sheet, 'contents');
  assert.equal(a.app.view, seen, 'a tap is of what is seen');
  o.sheet = null;
  assert.equal(top(), 'two 0');
  a.stop();
});

test('with letters of any size every button is there: words give way to signs, and nothing goes', () => {
  const does = (/** @type {{rows: Row[]}} */ page) => new Set(page.rows.flatMap((r) => r.cells.map((_, x) => actAt(r, x)).filter(Boolean)));
  const has = (/** @type {{rows: Row[]}} */ page, /** @type {string[]} */ acts, /** @type {string} */ where) => { const d = does(page); for (const a of acts) assert.ok(d.has(a), `${a} is gone ${where}:\n${page.rows.map(plain).join('\n')}`); };
  const talk = new Talk('/x');
  talk.take([{ kind: 'text', key: 'a', text: 'Run it:\n\n```sh\nnpm test\n```\n' }]);
  talk.chosen = talk.pieces[0].n;
  const items = ['needs', 'working', 'working', 'idle'].map((s, k) => item(`session-${k}`, s, 0, { fresh: s === 'idle' }));
  for (let cols = 34; cols <= 80; cols++) {
    for (const [rows, name] of /** @type {[number, string][]} */ ([[31, 'ccs'], [18, 'cnv-gene'], [15, 'a-session-with-quite-a-long-name']])) {
      const where = `at ${cols}×${rows} in ${name}`;
      for (const state of ['working', 'idle', 'needs']) {
        const s = session(name, state);
        const v = { cols, rows, s, zh: true, files: 12, talk: talk.rows(cols, LOOK, { zh: true }), pills: [] };
        const p = chat(v);
        has(p, ['back', 'switch', 'tab:files', 'chinese', 'menu', ...['copy', 'zh', 'quote', 'code'].map((a) => `${a}:${talk.chosen}`)], where);
        const bar = plain(p.rows[0]);
        assert.ok(bar.includes(name.slice(0, 5)), `${where}: ${bar}`);
        assert.doesNotMatch(bar, /working|idle|needs you|2m/);
        if (state === 'working') assert.ok(bar.includes(LOOK.i.spin), bar);
        has(P.filesPage({ ...v, look: LOOK, note: '', opened: [], changed: [], read: [], cwd: '/x', dir: null, find: new Draft(), hits: null, sel: null, scroll: 0 }), ['back', 'switch', 'tab:chat', 'chinese', 'menu'], where);
      }
      has(list({ cols, rows, items }), ['search', 'new', 'only:all', 'only:needs', 'only:working', 'only:new'], where);
      const pills = [['x', 'Original', 'teal', 'filezh'], ['x', 'Contents', 'sky', 'contents'], ['x', 'Whole file', 'teal', 'view:text'], ['x', 'Changes', 'amber', 'view:changes'], ['x', 'Ask', 'indigo', 'ask']];
      has(P.filePage(/** @type {any} */ ({ cols, rows, look: LOOK, path: '/x/a.js', body: null, error: 'gone', part: '38%', others: 2, scroll: 0, bare: false, note: '', busy: false, pills })),
        ['back', 'nextfile', 'filemenu', ...pills.map((x) => x[3])], where);
      const tiles = Array.from({ length: 10 }, (_, k) => ['x', `Tile ${k}`, 'beside', 'teal', `t:${k}`]);
      has(P.tilesPage(chat(v2(cols, rows)), /** @type {any} */ ({ cols, look: LOOK, title: 'All of it', list: tiles, find: new Draft() })), tiles.map((x) => x[4]), where);
    }
  }
  function v2(/** @type {number} */ cols, /** @type {number} */ rows) { return { cols, rows, pills: [] }; }
});

test('the box stands on the page by itself: two rows, and one button, which sends and is always there', () => {
  const p = (/** @type {object} */ more) => chat({ pills: [], talk: [], ...more });
  assert.match(plain(p({}).rows[30]), /^ ▐ Message Claude .* ↑ +▌ $/);
  assert.equal(plain(p({}).rows[29]).trim(), '');
  assert.equal(p({}).last, 29);                                                // where a few words are said, over nothing
  const at = (/** @type {{rows: Row[]}} */ page) => plain(page.rows[page.rows.length - 1]).indexOf('↑');
  for (const more of [{}, { s: session('s', 'working') }, { draft: new Draft('x') }, { draft: new Draft('a\nb') }]) assert.equal(at(p(more)), at(p({})), 'it stays where it is');
  assert.equal(tap(p({ s: session('s', 'working'), draft: new Draft('and one more') }), /↑/), 'send');       // to an agent at work, too
  assert.ok(!p({ s: session('s', 'working') }).rows.some((r) => r.hits.some((h) => h.act === 'stop')), 'nothing beside it stops the agent');
  assert.match(plain(p({ hint: 'Message Claude while it works', cols: 38 }).rows[30]), /Message Claude +↑/);
});

test('what is suggested is grey in the empty box, with a button that takes it, and gone once you write', () => {
  const p = (/** @type {object} */ more) => chat({ cols: 47, pills: [], talk: [], ...more });
  const one = p({ ghost: 'run the tests' });
  assert.match(plain(one.rows[30]), /^ ▐ run the tests +Use +▌ $/);
  assert.equal(tap(one, /Use/), 'suggest');
  const at = plain(one.rows[30]).indexOf('run');
  assert.equal(one.rows[30].cells[at].fg, LOOK.c.soft);
  assert.equal(p({}).rows[30].cells[at].fg, LOOK.c.dim, 'what the box is for is fainter');
  assert.equal(p({ draft: new Draft('x') }).rows[30].cells[at].fg, LOOK.c.white);
  const long = p({ ghost: 'word '.repeat(60) });
  assert.match(plain(long.rows[30]), /…/);
  assert.match(plain(p({ ghost: 'run the tests', draft: new Draft('x') }).rows[30]), /^ ▐ x +▐ ↑ ▌▌ $/);
  assert.equal(p({ ghost: 'one' }).rows.filter((r) => plain(r).trim()).length, p({}).rows.filter((r) => plain(r).trim()).length, 'and takes no line of its own');
});

test('nothing is drawn with characters half a row high, which leave lines in some terminals', () => {
  const talk = new Talk('/x');
  talk.take([{ kind: 'prompt', key: 'a', text: 'one\ntwo' }, { kind: 'text', key: 'b', text: 'three' }]);
  const v = { cols: 47, rows: 29, look: LOOK, note: '', s: session('s', 'working'), zh: true, files: 2 };
  const under = chat({ ...v, talk: talk.rows(47, LOOK) });
  for (const p of [under, chat({ ...v, question: PERMISSION }), chat({ ...v, note: 'a note' }), list({ cols: 47, items: [item('a', 'needs', 0, { asks: PERMISSION }), item('b', 'idle')] }),
    P.tilesPage(under, /** @type {any} */ ({ ...v, title: 'x', list: [['x', 'One', 'two', 'teal', 'a'], ['x', 'Two', 'x', 'rose', 'b']] }))]) {
    for (const r of p.rows) assert.doesNotMatch(plain(r), /[▀▄▗▖▝▘]/);
  }
});

test('while a button is held only it is brighter, in its own shape, and not all that counts as it', () => {
  const { held } = require('../../addons/phone/lib/look.js');
  const page = chat({ pills: [], talk: [], draft: new Draft('x') });
  const row = page.rows[30];
  const lit = held(row, 'send', LOOK);
  const changed = lit.cells.map((k, x) => (k.bg !== row.cells[x].bg || k.fg !== row.cells[x].fg ? x : -1)).filter((x) => x >= 0);
  const at = plain(row).indexOf('↑');
  assert.deepEqual(changed, [at - 2, at - 1, at, at + 1, at + 2]);
  assert.deepEqual(held(page.rows[29], 'send', LOOK).cells, page.rows[29].cells);       // the row above counts as it, and stays dark
});

/** One in a conversation, with what translates, on a clock of its own. @param {(text: string, to: string) => Promise<string>} translate @param {object} [more] */
function writing(translate, more = {}) {
  const a = opened(more);
  const { app } = a;
  /** @type {string[]} */ const asked = [];
  app.zh = true;
  app.keepPrefs = () => {};
  app.keepChinese = (/** @type {string} */ en, /** @type {string} */ zh) => { app.known.set(en, zh); };
  app.translator = /** @type {any} */ ({ translate: (/** @type {string} */ text, /** @type {string} */ to) => { if (to === 'en') asked.push(text); return translate(text, to); } });
  return { ...a, asked, o: /** @type {any} */ (app.open) };
}

test('what is in the box is what goes out: a double tap puts what you wrote in Chinese in English there, and back', async () => {
  const a = writing(async (t) => `EN(${t})`);
  a.app.text('更新文档');
  await wait(700);
  assert.deepEqual(a.asked, [], 'nothing is translated by itself');
  a.app.key('tab');
  await wait(20);
  assert.equal(a.app.draft().text(), 'EN(更新文档)');
  assert.equal(a.app.known.get('EN(更新文档)'), '更新文档', 'your message is in your own words where Chinese is read');
  assert.equal(a.app.inChinese(), true, 'the conversation stays as it is');
  a.app.key('tab');
  assert.equal(a.app.draft().text(), '更新文档');
  a.app.key('tab');
  await wait(20);
  assert.deepEqual([a.app.draft().text(), a.asked.length], ['EN(更新文档)', 1], 'and it is asked for once');
  a.app.text('!');                                                            // changed, it is what you wrote, and English
  a.app.key('tab');
  assert.equal(a.app.draft().text(), 'EN(更新文档)!');
  a.stop();

  const b = writing(async () => { throw new Error('no answer'); });
  b.app.text('更新');
  b.app.key('tab');
  await wait(20);
  assert.equal(b.app.draft().text(), '更新');
  assert.match(b.app.note, /Not translated: no answer/);
  b.stop();
});

test('a double tap, which Termius sends as Tab, never takes the suggestion: its button does, and a second tap there does not send it', async () => {
  const a = writing(async (t) => `中(${t})`, { suggested: 'run the tests' });
  a.app.touch = true;
  const act = a.app.does.bind(a.app);
  /** @type {string[]} */ const did = [];
  a.app.act = async (/** @type {string} */ v) => { did.push(v); return v === 'send' ? undefined : act(v); };
  for (const zh of [false, true, false]) {
    a.app.key('tab');
    assert.deepEqual([a.app.draft().text(), a.app.inChinese()], ['', zh]);
  }
  a.draw();
  a.app.gone = [];
  const use = a.at(/Use/);
  a.app.mouse(use);
  await wait(1);
  assert.equal(a.app.draft().text(), 'run the tests');
  a.draw();
  a.app.gone = [];
  a.app.tapped.at -= 900;
  a.app.mouse(use);                                                           // ↑ is there now
  assert.deepEqual(did, ['suggest']);
  a.app.key('tab');                                                           // English has nothing to translate: the conversation is
  assert.deepEqual([a.app.draft().text(), a.app.inChinese()], ['run the tests', true]);
  a.app.text('!');                                                            // you went on: ↑ is what you mean
  a.draw();
  a.app.gone = [];
  a.app.mouse(use);
  assert.deepEqual(did, ['suggest', 'send']);
  a.stop();
});

test('Ctrl+Z leaves from any page, with what is written kept', () => {
  for (const more of [{}, { sheet: 'menu' }, { tab: 'files' }, { question: PERMISSION }, { up: 5 }]) {
    const a = opened(more);
    /** @type {any[]} */ const did = [];
    a.app.finish = (code) => { did.push(code); };
    a.app.keepDraft = () => { did.push('kept'); };
    a.app.visit = () => {};
    a.app.input('\x1a');
    assert.deepEqual(did, ['kept', 0], JSON.stringify(Object.keys(more)));
    a.stop();
  }
  const { app } = lone();
  /** @type {any[]} */ const did = [];
  app.finish = (code) => { did.push(code); };
  app.keepDraft = () => {};
  app.input('\x1a');
  assert.deepEqual(did, [0], 'and from the list');
});

test('a yes is offered to an answer that ends in a question a yes answers, when the agent suggests nothing', () => {
  const yes = (/** @type {string} */ text, more = []) => { const t = new Talk('/x'); t.take([{ kind: 'text', key: 'a', text }, .../** @type {any[]} */ (more)]); return t.asksYes(); };
  for (const t of ['All pass.\n\nShall I push both branches?', 'Do you want me to go on?', 'Done. Should I commit it?', '都好了。要我提交吗？', '**Shall I commit this?**']) assert.equal(yes(t), true, t);
  for (const t of ['Shall I push now or wait?', 'Which one?', 'What is next?', 'It is done.', 'Shall I? No, I will wait.', '现在提交还是等一等吗？']) assert.equal(yes(t), false, t);
  assert.equal(yes('Shall I go on?', [{ kind: 'prompt', key: 'b', text: 'yes' }]), false);
  const a = writing(async (t) => t, { free: true });
  a.o.talk.take([{ kind: 'text', key: 'q', text: 'Shall I go on?' }]);
  assert.equal(a.app.suggestion(), 'Yes, go ahead.');
  a.o.suggested = 'push it';
  assert.equal(a.app.suggestion(), 'push it', 'what the agent suggests comes first');
  a.stop();
});

test('how long it has worked is since its turn began, whatever began that', () => {
  const min = 60000;
  const now = Date.now();
  const at = (/** @type {any[]} */ ...events) => {
    const a = opened({ s: session('s', 'working'), read: true });
    const o = /** @type {any} */ (a.app.open);
    o.conv = { read: () => ({ anew: false, events: events.map(([kind, ago], k) => ({ kind, key: `k${k}`, text: 'x', at: now - ago * min })), files: [] }) };
    a.app.readTalk();
    a.stop();
    return a.app.since(o);
  };
  assert.equal(at(['prompt', 20], ['text', 5]), '20m');
  assert.equal(at(['prompt', 14400], ['text', 14390], ['turn_end', 14390], ['command_output', 12], ['text', 3]), '12m');      // woken by its own work
  assert.equal(at(['prompt', 14400], ['text', 14390], ['text', 7], ['text', 2]), '7m');                                    // or by nobody knows what
  assert.equal(at(['prompt', 0]), '');
});

test('two taps on a message, however slow, never put it in the box; yours has no Quote, and an answer\'s is there for a tap of its own', async () => {
  const talk = () => {
    const t = new Talk('/x');
    t.take([{ kind: 'text', key: 'a', text: Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n\n') }, { kind: 'prompt', key: 'b', text: 'commit it, then run the hot update' }, { kind: 'text', key: 'c', text: 'It is done, and all of it is well.' }]);
    return t;
  };
  for (const [what, words] of /** @type {[string, RegExp][]} */ ([['yours', /commit it, then/], ['an answer', /It is done, and/]])) {
    for (let x = 4; x < 58; x += 3) {
      const a = opened({ talk: talk() });
      const act = a.app.does.bind(a.app);
      a.app.act = async (/** @type {string} */ v) => act(v);
      a.draw();
      const y = a.app.view.rows.findIndex((r) => words.test(plain(r))) + 1;
      a.app.gone = [];
      a.app.mouse({ b: 0, x, y, up: false });
      a.draw();
      a.app.gone = [];                                    // as when the page has been there for long enough
      a.app.tapped.at -= 900;
      a.app.mouse({ b: 0, x, y, up: false });
      await wait(1);
      assert.equal(a.app.draft().text(), '', `${what}, column ${x}`);
      a.stop();
    }
  }
  const b = opened({ talk: talk() });
  const act = b.app.does.bind(b.app);
  b.app.act = async (/** @type {string} */ v) => act(v);
  const o = /** @type {any} */ (b.app.open);
  const mine = o.talk.pieces.find((/** @type {any} */ p) => p.kind === 'you');
  o.talk.chosen = mine.n;
  b.draw();
  const acts = () => b.app.view.rows.flatMap((r) => r.hits.map((h) => h.act));
  assert.ok(acts().includes(`copy:${mine.n}`) && !acts().includes(`quote:${mine.n}`));
  o.talk.chosen = o.talk.pieces[o.talk.pieces.length - 1].n;
  b.draw();
  b.app.gone = [];
  b.app.mouse(b.at(/Quote/));
  await wait(1);
  assert.match(b.app.draft().text(), /^> It is done/);
  b.stop();
});
