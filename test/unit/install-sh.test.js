'use strict';
// install.sh with packages that are only as much of one as the installer looks at, and on a PATH that has no Node, as the machine of
// somebody who takes a package has none. What a real package does is test/e2e/install-e2e.sh's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { run: update, updateRun, versionLine } = require('../../src/cli/commands/update.js');

const INSTALL = path.join(__dirname, '..', '..', 'install.sh');
const TOOLS = ['sh', 'awk', 'basename', 'cat', 'chmod', 'curl', 'cut', 'date', 'dirname', 'env', 'grep', 'gzip', 'head', 'ln', 'ls', 'mkdir', 'mktemp', 'mv', 'printf',
  'readlink', 'rm', 'sed', 'sha256sum', 'shasum', 'perl', 'tail', 'tar', 'tr', 'uname', 'wc', 'xattr'];

/** @param {any} t */
const tmp = (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync('/tmp/ccsi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** A home, a PATH with no Node, and a server with releases. @param {any} t */
async function machine(t) {
  const dir = tmp(t);
  const home = path.join(dir, 'home');
  const bin = path.join(dir, 'tools');
  const log = path.join(dir, 'calls');
  for (const d of [home, bin]) fs.mkdirSync(d);
  fs.writeFileSync(log, '');
  for (const tool of TOOLS) {
    const at = (process.env.PATH || '').split(':').map((p) => path.join(p, tool)).find((p) => fs.existsSync(p));
    if (at) fs.symlinkSync(at, path.join(bin, tool));
  }
  const platform = execFileSync('sh', ['-c', `${/^platform_id\(\) \{[^]*?^\}/m.exec(fs.readFileSync(INSTALL, 'utf8'))}\nplatform_id`], { encoding: 'utf8' }).trim();
  const [system, arch] = platform.split('-');

  /** A package of `version`. `reloads`: it knows how sessions go on under it. @param {string} version @param {{reloads?: boolean}} [o] */
  const pack = (version, { reloads = true } = {}) => {
    const root = path.join(dir, 'packages', version, `ccs-${version}-${platform}`);
    /** @param {string} f @param {string} text @param {number} [mode] */
    const put = (f, text, mode = 0o644) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text, { mode }); };
    put('RELEASE', `name=ccs\nversion=${version}\ncommit=abc${version.replace(/\D/g, '')}\nos=${system}\narch=${arch}\n`);
    put('package.json', JSON.stringify({ version }));
    put('runtime/bin/node', `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, 0o755);
    put('src/common/native.js', '');
    put('node_modules/node-pty/index.js', '');
    if (reloads) put('src/cli/commands/reload.js', '');
    put('bin/ccs.js', `const a = process.argv.slice(2).join(' ');
if (a === 'ls --json') console.log(JSON.stringify([{ name: 'work', live: true }, { name: 'over', live: false }]));
else require('fs').appendFileSync(${JSON.stringify(log)}, '${version}: ' + a + '\\n');`);
    fs.copyFileSync(INSTALL, path.join(root, 'install.sh'));
    const file = path.join(dir, 'packages', version, `ccs-${platform}.tar.gz`);
    execFileSync('tar', ['-czf', file, '-C', path.dirname(root), path.basename(root)]);
    return file;
  };
  /** @type {string[]} */ const asked = [];
  const site = { latest: '' };
  const server = http.createServer((req, res) => {
    const url = String(req.url);
    const [, version, file] = /^\/releases\/download\/v([^/]+)\/(.+)$/.exec(url) || [];
    if (url === '/releases/latest') return void res.writeHead(302, { location: `/releases/tag/v${site.latest}` }).end();
    if (url === `/releases/tag/v${site.latest}`) return void res.writeHead(200).end();
    const at = version && path.join(dir, 'packages', version, file);
    if (!at || !fs.existsSync(at)) return void res.writeHead(404).end();
    asked.push(`${version}/${file}`);
    return void res.writeHead(200).end(fs.readFileSync(at));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', () => r(undefined)); });
  t.after(() => new Promise((r) => { server.close(r); server.closeAllConnections(); }));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

  const env = { HOME: home, PATH: bin, SHELL: '/bin/bash', no_proxy: '*', CCS_RELEASES_URL: `http://127.0.0.1:${port}/releases` };
  /** @param {string[]} args @param {Record<string, string>} [more] @returns {Promise<{code: number, out: string}>} */
  const sh = (args, more = {}) => new Promise((resolve) => {
    const c = spawn(path.join(bin, 'sh'), args, { env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const s of [c.stdout, c.stderr]) s.setEncoding('utf8').on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code: Number(code), out: out.replace(/\x1b\[[0-9;]*m/g, '') }));
  });
  const calls = () => { const s = fs.readFileSync(log, 'utf8'); fs.writeFileSync(log, ''); return s.split('\n').filter(Boolean); };
  const current = () => path.basename(fs.readlinkSync(path.join(home, '.local/share/ccs/current')));
  return { home, bin, env, sh, pack, site, asked, calls, current };
}

test('with no Node on the machine an update sees the running sessions, and has them go on under the new version', { timeout: 60000 }, async (t) => {
  const m = await machine(t);
  assert.notEqual((await m.sh(['-c', 'command -v node'])).code, 0, 'there is no Node here');
  m.pack('1.0.0');
  m.site.latest = '1.0.0';
  let r = await m.sh([INSTALL]);
  assert.equal(r.code, 0, r.out);
  assert.equal(m.current(), 'v1.0.0-abc100');
  m.pack('1.1.0');
  m.site.latest = '1.1.0';
  r = await m.sh([INSTALL, 'update']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /leaving 1 running session\(s\) as they are/);
  assert.deepEqual([m.current(), m.calls()], ['v1.1.0-abc110', ['1.1.0: reload --all']]);
  m.pack('1.2.0');
  m.site.latest = '1.2.0';
  r = await m.sh([INSTALL, 'update', '--restart']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(m.calls(), ['1.1.0: stop work', '1.2.0: restart work']);
  // back to one from before that was possible, which can only start them again
  m.pack('0.9.0', { reloads: false });
  r = await m.sh([INSTALL, 'update'], { CCS_VERSION: 'v0.9.0' });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([m.current(), m.calls()], ['v0.9.0-abc090', ['1.2.0: stop work', '0.9.0: restart work']]);
});

test('the one command installs, and where there is an older ccs it updates that; with nothing newer it downloads nothing', { timeout: 60000 }, async (t) => {
  const m = await machine(t);
  m.pack('1.0.0');
  m.pack('1.1.0');
  const once = () => m.sh(['-c', `cat "${INSTALL}" | sh`]);                   // as it is piped from curl
  m.site.latest = '1.0.0';
  let r = await once();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /installed v1\.0\.0-abc100/);
  assert.match(r.out, /neither is here yet/);
  m.site.latest = '1.1.0';
  r = await once();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /here already: updating it/);
  assert.deepEqual([m.current(), m.calls()], ['v1.1.0-abc110', ['1.1.0: reload --all']]);
  m.asked.length = 0;
  r = await once();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /already up to date: v1\.1\.0-abc110/);
  assert.deepEqual([m.asked, m.calls()], [[], []]);
  // a download that is not what its checksum says changes nothing
  const file = m.pack('1.2.0');
  fs.writeFileSync(`${file}.sha256`, `${'0'.repeat(64)}  x\n`);
  m.site.latest = '1.2.0';
  r = await once();
  assert.notEqual(r.code, 0);
  assert.match(r.out, /checksum mismatch/);
  assert.deepEqual([m.current(), m.calls()], ['v1.1.0-abc110', []]);
});

test('one built from a clone is not put back to a release that is no later, unless that is asked for', { timeout: 60000 }, async (t) => {
  const m = await machine(t);
  const root = path.join(m.home, '.local/share/ccs');
  const mine = path.join(root, 'releases/main-1234567');
  fs.mkdirSync(path.join(mine, '.git'), { recursive: true });
  fs.writeFileSync(path.join(mine, 'package.json'), JSON.stringify({ name: 'ccs', version: '1.10.0' }, null, 2));
  fs.symlinkSync(mine, path.join(root, 'current'));
  m.pack('1.9.0');
  m.pack('1.10.0');
  m.pack('1.10.1');
  for (const latest of ['1.9.0', '1.10.0']) {
    m.site.latest = latest;
    const r = await m.sh([INSTALL]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /built from a clone/);
    assert.equal(m.current(), 'main-1234567');
  }
  assert.deepEqual(m.asked, []);
  m.site.latest = '1.10.1';
  const later = await m.sh([INSTALL]);
  assert.equal(later.code, 0, later.out);
  assert.equal(m.current(), 'v1.10.1-abc1101');
});

test('~/.local/bin is put on the PATH of the shell in use, once, and taken off again with the last command there', { timeout: 60000 }, async (t) => {
  const m = await machine(t);
  m.pack('1.0.0');
  m.site.latest = '1.0.0';
  const at = (/** @type {string} */ f) => path.join(m.home, f);
  const own = 'alias ll="ls -l"';                                             // with no newline at its end
  for (const [shell, file] of [['/bin/zsh', '.zshrc'], ['/usr/bin/fish', '.config/fish/conf.d/ccs.fish'], ['/bin/dash', '.profile']]) {
    if (file !== '.config/fish/conf.d/ccs.fish') fs.writeFileSync(at(file), own);
    for (let k = 0; k < 2; k++) { const r = await m.sh([INSTALL], { SHELL: shell }); assert.equal(r.code, 0, r.out); assert.match(r.out, /in this terminal, first/); }
    assert.equal(fs.readFileSync(at(file), 'utf8').split('# >>> ccs >>>').length, 2, `${file}: once`);
    if (shell !== '/usr/bin/fish') {
      const found = await m.sh(['-c', `. "${at(file)}"; . "${at(file)}"; command -v ccs; echo "$PATH"`]);
      assert.match(found.out, /\/home\/\.local\/bin\/ccs\n/);
      assert.equal(found.out.split('/.local/bin:').length, 2, 'and once on the PATH');
    }
    const r = await m.sh([INSTALL, 'uninstall'], { SHELL: shell });
    assert.equal(r.code, 0, r.out);
    if (shell === '/usr/bin/fish') assert.ok(!fs.existsSync(at(file)));
    else assert.equal(fs.readFileSync(at(file), 'utf8'), `${own}\n`);
  }
  // another command there keeps it, and a file whose end mark is gone keeps all it has
  fs.writeFileSync(at('.zshrc'), '');
  await m.sh([INSTALL], { SHELL: '/bin/zsh' });
  fs.writeFileSync(at('.local/bin/claude'), '');
  const kept = await m.sh([INSTALL, 'uninstall'], { SHELL: '/bin/zsh' });
  assert.match(kept.out, /there are other commands in it/);
  assert.match(fs.readFileSync(at('.zshrc'), 'utf8'), />>> ccs >>>/);
  fs.rmSync(at('.local/bin/claude'));
  fs.writeFileSync(at('.zshrc'), '# >>> ccs >>>\nexport A=1\nexport B=2\n');
  await m.sh([INSTALL], { SHELL: '/bin/zsh' });
  await m.sh([INSTALL, 'uninstall'], { SHELL: '/bin/zsh' });
  assert.equal(fs.readFileSync(at('.zshrc'), 'utf8'), '# >>> ccs >>>\nexport A=1\nexport B=2\n');
});

test('nothing of the shell\'s is written where the commands are found already, go elsewhere, or it is not to be', { timeout: 60000 }, async (t) => {
  const m = await machine(t);
  m.pack('1.0.0');
  m.pack('1.1.0');
  m.site.latest = '1.0.0';
  const files = () => fs.readdirSync(m.home).sort();
  for (const more of [{ PATH: `${m.bin}:${m.home}/.local/bin` }, { CCS_NO_MODIFY_PATH: '1' }]) {
    const r = await m.sh([INSTALL], more);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(files(), ['.local']);
  }
  await m.sh([INSTALL, 'uninstall']);
  assert.deepEqual(m.calls(), ['1.0.0: stop work', '1.0.0: feishu stop']);      // which stops what runs, too
  const elsewhere = path.join(m.home, 'cmds');
  let r = await m.sh([INSTALL], { CCS_BIN_DIR: elsewhere });
  assert.match(r.out, /cmds is not on your PATH/);
  assert.deepEqual(files(), ['.local', 'cmds']);
  m.site.latest = '1.1.0';
  r = await m.sh([INSTALL, 'update']);                                        // which is not told where they are, and knows
  assert.equal(r.code, 0, r.out);
  assert.deepEqual([m.calls(), fs.existsSync(path.join(m.home, '.local/bin/ccs'))], [['1.1.0: reload --all'], false]);
});

test('ccs update runs the installer of the release that is installed, for that install', (t) => {
  const dir = tmp(t);
  const make = (/** @type {string} */ name, /** @type {Record<string, string>} */ files) => {
    const root = path.join(dir, 'share/releases', name);
    fs.mkdirSync(root, { recursive: true });
    for (const [f, text] of Object.entries({ 'package.json': '{"version":"1.2.3"}', ...files })) fs.writeFileSync(path.join(root, f), text);
    return root;
  };
  const pkg = make('v1.2.3-abc', { RELEASE: 'version=1.2.3\n' });
  const env = { HOME: '/h', CCS_ID: 'x', CCS_REPO: '/somewhere' };
  assert.deepEqual(updateRun(pkg, { env }), { argv: [`${pkg}/install.sh`, 'update'], env: { HOME: '/h', CCS_HOME: `${dir}/share` } });
  assert.equal(updateRun(pkg, { env, version: '1.3.0' }).env.CCS_VERSION, 'v1.3.0');
  assert.deepEqual(updateRun(pkg, { env, restart: true }).argv.slice(1), ['update', '--restart']);
  assert.throws(() => updateRun(pkg, { env, version: 'latest; rm' }), /a version is like/);
  const built = make('my-branch-1a2b3c4', {});
  execFileSync('git', ['init', '-q', built]);
  execFileSync('git', ['-C', built, 'remote', 'add', 'origin', '/src/ccs']);
  const { env: own } = updateRun(built, { env: { HOME: '/h' } });
  assert.deepEqual([own.CCS_REPO, own.CCS_REF], ['/src/ccs', 'my-branch']);
  assert.throws(() => updateRun(built, { env, version: '1.3.0' }), /built from a clone/);
  fs.symlinkSync(pkg, path.join(dir, 'share/current'));
  assert.equal(versionLine(pkg), 'ccs 1.2.3 (v1.2.3-abc)');
});

test('ccs update in a clone, and --restart in a session, are refused with what to do', async (t) => {
  let said = '';
  const io = { env: /** @type {Record<string, string>} */ ({ CCS_ID: 'x' }), out: { write() {} }, err: { write(/** @type {string} */ s) { said += s; } } };
  assert.equal(await update([], { ...io, root: tmp(t) }), 2);
  assert.match(said, /runs from a clone/);
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'releases/v1-a'), { recursive: true });
  fs.symlinkSync(path.join(dir, 'releases/v1-a'), path.join(dir, 'current'));
  assert.equal(await update(['--restart'], { ...io, root: path.join(dir, 'releases/v1-a') }), 2);
  assert.match(said, /would stop the session this is typed in/);
});
