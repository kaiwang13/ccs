'use strict';
// @ts-check
/** Add-ons as ccs sees them (src/addon/host.js): their manifests, what a terminal attaching is given, and their commands. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { manifests, attachActions, addonCommand, draftEditor } = require('../../src/addon/host.js');
const { attachSpec } = require('../../src/cli/attach.js');
const { CCS_KEYS, keysWith } = require('../../src/sessiond/messages.js');

/** A directory of add-ons with these manifests. @param {import('node:test').TestContext} t @param {Record<string, any>} all */
function addons(t, all) {
  const dir = fs.mkdtempSync('/tmp/ccst-addons-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, m] of Object.entries(all)) {
    fs.mkdirSync(path.join(dir, name));
    fs.writeFileSync(path.join(dir, name, 'addon.json'), typeof m === 'string' ? m : JSON.stringify(m));
  }
  return dir;
}

const NOTES = { name: 'notes', api: 1, main: 'main.js', actions: { open: 'notes', edit: 'a draft' }, keys: { n: 'open' }, commands: { notes: 'notes' }, draftEditor: 'edit' };

test('an add-on is a directory with a manifest that says what it is; anything else there is not one', (t) => {
  const dir = addons(t, {
    notes: NOTES, broken: '{', other: { ...NOTES, name: 'notes2' }, old: { ...NOTES, name: 'old', api: 2 },
    stray: { ...NOTES, name: 'stray', keys: { x: 'nothing' } }, up: { ...NOTES, name: 'up', main: '../main.js' },
  });
  assert.deepEqual(manifests(dir).map((m) => m.name), ['notes']);
  assert.ok(manifests().some((m) => m.name === 'translate'), 'the bundled one');
});

test('a terminal attaching is given the actions and keys of the add-ons that are on, and nothing of one that is off', (t) => {
  const dir = addons(t, { notes: NOTES });
  assert.deepEqual(attachActions({ addons: { leader: 'C-]' } }, dir), { actions: {}, keys: null });
  const on = attachActions({ addons: { leader: 'C-]', notes: { enabled: true } } }, dir);
  assert.deepEqual(Object.keys(on.actions), ['notes.open'], 'an agent\'s editor for a draft is no key\'s');
  assert.deepEqual(on.actions['notes.open'].slice(1), [path.join(dir, 'notes', 'main.js'), 'open']);
  assert.deepEqual(on.keys, { leader: 'C-]', bindings: { n: 'notes.open' } });
  const own = attachActions({ addons: { leader: 'M-n', notes: { enabled: true, keys: { o: 'open', z: 'nothing' } } } }, dir);
  assert.deepEqual(own.keys, { leader: 'M-n', bindings: { o: 'notes.open' } });
  assert.equal(attachActions({ addons: { leader: null, notes: { enabled: true } } }, dir).keys, null, 'no keys without a leader');

  const spec = attachSpec({ sockPath: '/s', name: 'api', config: { addons: { leader: 'C-]', notes: { enabled: true } } }, flags: {}, addonsDir: dir });
  assert.deepEqual(spec.config.keys, { ...CCS_KEYS, leader: 'C-]', bindings: { n: 'notes.open' } });
  const { sessions, ...others } = spec.config.actions;
  assert.deepEqual(others, on.actions);
  const plain = attachSpec({ sockPath: '/s', name: 'api', config: { addons: { leader: 'C-]' } }, flags: {}, addonsDir: dir });
  assert.equal(plain.config.keys, CCS_KEYS);
  assert.deepEqual(plain.config.actions, { sessions }, 'ccs\'s own is there without any');
  assert.deepEqual(sessions.slice(2), ['__switch']);
});

test('an add-on\'s keys that act at once go beside ccs\'s, with the words the bar says, and the configuration can name others', (t) => {
  const dir = addons(t, { notes: { ...NOTES, direct: { 'M-n': 'open' }, tips: { open: 'notes' }, icons: { open: '✎' }, nerdIcons: { open: '\u{f03eb}' }, notes: { open: 'Take a note' } } });
  const on = attachActions({ addons: { leader: 'C-]', notes: { enabled: true } } }, dir);
  assert.deepEqual(on.keys, { leader: 'C-]', bindings: { n: 'notes.open' }, direct: { 'M-n': 'notes.open' }, tips: { 'notes.open': 'notes' }, icons: { 'notes.open': '✎' }, nerdIcons: { 'notes.open': '\u{f03eb}' }, notes: { 'notes.open': 'Take a note' } });
  const keys = keysWith(on.keys);
  assert.deepEqual(keys.direct, { ...CCS_KEYS.direct, 'M-n': 'notes.open' }, 'ccs\'s own keys stay');
  assert.deepEqual(Object.keys(keys.tips), ['buttons', 'sessions', 'detach', 'kick-others', 'notes.open'], 'how to click them comes first, then ccs\'s own');
  assert.deepEqual(keys.icons, { ...CCS_KEYS.icons, 'notes.open': '✎' });
  assert.deepEqual(keys.nerdIcons, { ...CCS_KEYS.nerdIcons, 'notes.open': '\u{f03eb}' });
  assert.deepEqual(keys.notes, { ...CCS_KEYS.notes, 'notes.open': 'Take a note' });
  const own = attachActions({ addons: { leader: null, notes: { enabled: true, direct: { 'M-o': 'open', 'M-z': 'nothing' } } } }, dir);
  assert.deepEqual(own.keys, { direct: { 'M-o': 'notes.open' }, tips: { 'notes.open': 'notes' }, icons: { 'notes.open': '✎' }, nerdIcons: { 'notes.open': '\u{f03eb}' }, notes: { 'notes.open': 'Take a note' } }, 'no leader, and still keys');
  assert.equal(manifests(addons(t, { bad: { ...NOTES, name: 'bad', direct: { 'M-b': 'missing' } } })).length, 0, 'a key for no action');
  assert.equal(manifests(addons(t, { bad: { ...NOTES, name: 'bad', icons: { missing: '✎' } } })).length, 0, 'an icon for no action');
  assert.equal(manifests(addons(t, { bad: { ...NOTES, name: 'bad', notes: { missing: 'x' } } })).length, 0, 'a note for no action');
});

test('which actions have a button is the manifest\'s to say, and the configuration\'s before it; their keys work without one', (t) => {
  const two = { ...NOTES, actions: { ...NOTES.actions, list: 'all of them' }, direct: { 'M-n': 'open', 'M-l': 'list' }, tips: { open: 'Notes', list: 'List' }, icons: { open: '✎', list: '≡' } };
  const keysOf = (/** @type {object} */ manifest, /** @type {object} */ section = {}) => /** @type {any} */ (attachActions({ addons: { notes: { enabled: true, ...section } } }, addons(t, { notes: manifest })).keys);
  assert.deepEqual(Object.keys(keysOf(two).tips), ['notes.open', 'notes.list'], 'all, where nobody says');
  const some = keysOf({ ...two, buttons: ['list'] });
  assert.deepEqual([some.tips, some.icons], [{ 'notes.list': 'List' }, { 'notes.list': '≡' }]);
  assert.deepEqual(some.direct, { 'M-n': 'notes.open', 'M-l': 'notes.list' });
  assert.deepEqual(Object.keys(keysOf({ ...two, buttons: ['list'] }, { buttons: ['open', 'list'] }).tips), ['notes.open', 'notes.list']);
  const none = keysOf(two, { buttons: [] });
  assert.equal('tips' in none, false);
  assert.deepEqual(Object.keys(none.direct), ['M-n', 'M-l']);
  assert.equal(manifests(addons(t, { bad: { ...NOTES, name: 'bad', buttons: ['missing'] } })).length, 0, 'a button for no action');
  const translate = manifests().find((m) => m.name === 'translate');
  assert.deepEqual(translate && translate.buttons, ['draft', 'whole']);
});

test('a command of an add-on that is on runs it; of one that is off says which; of none is nobody\'s', (t) => {
  const dir = addons(t, { notes: NOTES });
  const on = addonCommand({ addons: { notes: { enabled: true } } }, 'notes', ['a', 'b'], dir);
  assert.ok(on && 'argv' in on);
  assert.deepEqual(on.argv.slice(1), [path.join(dir, 'notes', 'main.js'), 'notes', 'a', 'b']);
  assert.deepEqual(addonCommand({ addons: {} }, 'notes', [], dir), { off: 'notes' });
  assert.equal(addonCommand({ addons: { notes: { enabled: true } } }, 'frobnicate', [], dir), null);
});

test('an agent\'s editor for a draft is a script that runs the add-on, told the configuration and the editors the agent had', (t) => {
  const dir = addons(t, { notes: NOTES });
  const env = { VISUAL: "code --wait it's", EDITOR: 'vi' };
  assert.equal(draftEditor({ addons: { notes: { enabled: false } } }, env, '/s/x', '/c.json', dir), null);
  assert.equal(draftEditor({ addons: { notes: { enabled: true, draftEditor: false } } }, env, '/s/x', '/c.json', dir), null);
  const d = draftEditor({ addons: { notes: { enabled: true } } }, env, '/s/x', '/c.json', dir);
  assert.ok(d);
  assert.equal(d.file, '/s/x');
  assert.match(d.script, /^#!\/bin\/sh\n/);
  assert.match(d.script, /CCS_CONFIG='\/c\.json' CCS_AGENT_VISUAL='code --wait it'\\''s' CCS_AGENT_EDITOR='vi' exec /);
  assert.match(d.script, new RegExp(`'${path.join(dir, 'notes', 'main.js').replace(/[.]/g, '\\.')}' 'edit' "\\$@"\\n$`));
});
