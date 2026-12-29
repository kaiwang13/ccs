'use strict';
// @ts-check
/**
 * `ccs translate [--to en|zh] [TEXT…]`: the text, or what comes in, translated as it is written. With `--batch` it is for a
 * program that has many: each line that comes in is `{"n": 1, "text": "…", "to": "zh"}`, and each that goes out `{"n": 1, "text": "…"}`,
 * or `{"n": 1, "error": "…"}`, as soon as it is done, a few at a time.
 */
const { addonConfig, useProxy } = require('../../../src/addon/sdk.js');
const { providerOf } = require('./provider.js');
const { into, translate } = require('./translate.js');

const USAGE = 'usage: ccs translate [--to en|zh] [TEXT…]   (no TEXT: what comes in)\n';
/** How many of a batch are asked for at once. */
const AT_ONCE = 4;

/** @returns {Promise<number>} */
async function batch() {
  const { section } = addonConfig('translate');
  useProxy(section.proxy);
  const say = (/** @type {object} */ o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  /** @type {any[]} */ const waiting = [];
  /** @type {Set<Promise<void>>} */ const going = new Set();
  const next = () => {
    while (waiting.length && going.size < AT_ONCE) {
      const { n, text, to } = waiting.shift();
      const one = (async () => {
        try { say({ n, text: await translate(providerOf(section), String(text), to === 'en' || to === 'zh' ? to : into(String(text)), { glossary: section.glossary }) }); } catch (e) {
          say({ n, error: /** @type {Error} */ (e).message });
        }
      })().finally(() => { going.delete(one); next(); });
      going.add(one);
    }
  };
  for await (const line of require('node:readline').createInterface({ input: process.stdin })) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o.text !== 'string') continue;
    waiting.push(o);
    next();
  }
  while (going.size) await Promise.all(going);
  return 0;
}

/** @param {string[]} args @returns {Promise<number>} */
async function cli(args) {
  if (args.length === 1 && args[0] === '--batch') return batch();
  /** @type {'en'|'zh'|null} */
  let to = null;
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--to' && (args[i + 1] === 'en' || args[i + 1] === 'zh')) to = /** @type {'en'|'zh'} */ (args[++i]);
    else if (a === '-h' || a === '--help') { process.stdout.write(USAGE); return 0; }
    else if (a.startsWith('--')) { process.stderr.write(`ccs translate: ${a}?\n${USAGE}`); return 2; }
    else words.push(a);
  }
  let text = words.join(' ');
  if (!words.length) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    text = Buffer.concat(chunks).toString('utf8');
  }
  if (!text.trim()) { process.stderr.write(USAGE); return 2; }
  const { section } = addonConfig('translate');
  try {
    useProxy(section.proxy);
    const provider = providerOf(section);
    await translate(provider, text, to || into(text), { glossary: section.glossary, onText: (piece) => process.stdout.write(piece) });
    process.stdout.write('\n');
    return 0;
  } catch (e) {
    process.stderr.write(`ccs translate: ${/** @type {Error} */ (e).message}\n`);
    return 1;
  }
}

module.exports = { cli };
