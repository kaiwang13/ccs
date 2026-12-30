'use strict';
// @ts-check
/**
 * Permission dialogs from a screen snapshot (spec §7). Input is what sessiond's PEEK returns: the screen's non-blank
 * rows, most recent last. Claude numbers its options (`${N+1}. ` in its renderer), may prefix the selected one with ❯
 * and a scrolled list's edge with ↓/↑, and wraps a long label onto lines indented 4+ spaces. Codex's approval list is
 * ↑/↓-navigated with no numbers, so for Codex only the question is detected (the card is read-only).
 */

const OPTION_RE = /^\s*(?:[❯›>↓↑]\s*)?([1-9])\.\s+(.+?)\s*$/;
/** The tab strip and header chip of Claude's question dialog (`← ☐ Layout ✔ Submit →`): chrome, not the question. */
const CHROME_RE = /^[←→☐☒✔✓]/;
const RULE_RE = /^[\s─━╌┄┈═_-]*$/;
const MORE_RE = /^\s*↓/;
/** Claude's question dialog also offers "Type something." and "Chat about this": answers that need typing at the terminal. */
const TYPED_OPTION_RE = /^(type something|chat about this)\b/i;
/** The option that is selected, and Claude's input box, or a message of yours, which begin with the same sign. */
const SELECTED_RE = /^\s*[❯›>]\s*[1-9]\.\s/;
const INPUT_RE = /^\s*❯(?!\s*[1-9]\.\s)/;
const MULTI_SELECT_RE = /space to (select|toggle)/i;
const CODEX_QUESTION_RE = /^\s*(Would you like to .+\?)\s*$/;

/**
 * The last numbered option block on screen, with the question lines right above it. A list in what Claude says is numbered too:
 * a dialog has one of its options selected, and is there in place of the input box, so that no such line comes after it.
 * @param {string[]} lines
 * @returns {{question: string, options: {key: string, label: string}[], more: boolean, multi: boolean, heads: Record<string, string>}|null}
 * `heads` maps each option to its first line alone: a question dialog puts a description on the lines below it, which
 * `label` joins on.
 */
function parseClaudePrompt(lines) {
  /** @type {{question: string, options: {key: string, label: string}[], more: boolean, multi: boolean, heads: Record<string, string>}|null} */
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    const m = OPTION_RE.exec(lines[i]);
    if (!m || m[1] !== '1') continue;
    const options = [{ key: '1', label: m[2] }];
    /** @type {Record<string, string>} */
    const heads = { 1: m[2] };
    let more = MORE_RE.test(lines[i]);
    let j = i + 1;
    for (; j < lines.length; j++) {
      const o = OPTION_RE.exec(lines[j]);
      if (o && Number(o[1]) === options.length + 1) {
        options.push({ key: o[1], label: o[2] });
        heads[o[1]] = o[2];
        if (MORE_RE.test(lines[j])) more = true;
        continue;
      }
      if (!o && /^\s{4,}\S/.test(lines[j])) { options[options.length - 1].label += ` ${lines[j].trim()}`; continue; }
      break;
    }
    /** @type {string[]} */
    const question = [];
    for (let k = i - 1; k >= 0 && question.length < 3; k--) {
      const s = String(lines[k] ?? '').trim();
      if (RULE_RE.test(s)) break;
      if (CHROME_RE.test(s)) continue;
      question.unshift(s);
    }
    const multi = lines.slice(i).some((l) => MULTI_SELECT_RE.test(String(l ?? '')));
    // what is selected may be an answer under a rule, or, with several to choose, the button that submits them
    const dialog = multi || (lines.slice(i).some((l) => SELECTED_RE.test(String(l ?? ''))) && !lines.slice(j).some((l) => INPUT_RE.test(String(l ?? ''))));
    best = dialog ? { question: question.join('\n'), options, more, multi, heads } : null;
    i = j - 1;
  }
  return best;
}

/** One of Codex's answers: what it says, after the sign of the one that is chosen and, where it has them, its number. */
const CODEX_OPTION_RE = /^(\s*[›❯>]\s|\s*)(?:\d\.\s+)?((?:Yes|No|Cancel)\b.*?)\s*$/;

/**
 * Codex's approval question with its answers, which are gone through with the arrows: the one that is chosen has a sign before it.
 * `at` is that one, -1 when none has it; `detail` is what is between the question and the answers.
 * @param {string[]} lines @returns {{question: string, detail: string[], options: string[], at: number}|null}
 */
function parseCodexPrompt(lines) {
  const found = detectCodexPrompt(lines);
  if (!found) return null;
  const from = lines.findLastIndex((l) => l.trim() === found.question) + 1;
  /** @type {string[]} */ const detail = [];
  /** @type {string[]} */ const options = [];
  let at = -1;
  for (const line of lines.slice(from)) {
    const m = CODEX_OPTION_RE.exec(line);
    if (m) {
      if (/[›❯>]/.test(m[1])) at = options.length;
      options.push(m[2]);
    } else if (!options.length) detail.push(line.trim());
    else if (/^\s{4,}\S/.test(line) && !/\bto (?:confirm|cancel|choose)\b|\b(?:Enter|Esc)\b/i.test(line)) options[options.length - 1] += ` ${line.trim()}`;   // a long one goes on below
    else break;
  }
  return { question: found.question, detail, options, at };
}

/** What is under one of Codex's lists that wait for a choice. */
const CODEX_LIST_RE = /^\s*(?:press )?enter (?:select|to confirm)\b.*\besc\b/i;
const CODEX_CHOICE_RE = /^\s?([›❯>]| )\s*(\d)\.\s+(\S.*?)\s*$/;

/**
 * A list that a command of Codex's asks with (`/new`: where the new conversation should run): it is in place of the input, at the
 * end of the screen, its question right above it. What an answer is about is in a column beside it. @param {string[]} lines
 * @returns {{question: string, detail: string[], options: string[], abouts: string[], at: number}|null}
 */
function parseCodexList(lines) {
  const foot = lines.findLastIndex((l) => CODEX_LIST_RE.test(l));
  if (foot < 0 || foot < lines.length - 2) return null;
  let top = foot - 1;
  while (top >= 0 && !/^\s?[›❯> ]\s*1\.\s/.test(lines[top])) top--;
  if (top < 1 || foot - top > 30 || !/\?\s*$/.test(lines[top - 1])) return null;
  /** @type {string[]} */ const options = [];
  /** @type {string[]} */ const abouts = [];
  let at = -1;
  let column = Infinity;
  for (const line of lines.slice(top, foot)) {
    const m = CODEX_CHOICE_RE.exec(line);
    if (m && Number(m[2]) === options.length + 1) {
      if (m[1] !== ' ') at = options.length;
      const [label, ...about] = m[3].split(/\s{2,}/);
      if (about.length) column = line.indexOf(about[0], line.indexOf(label) + label.length);
      options.push(label);
      abouts.push(about.join(' '));
    } else if (/^\s{4,}\S/.test(line) && options.length) {          // either goes on below
      const [more, about] = [line.slice(0, column).trim(), line.slice(column).trim()];
      if (more) options[options.length - 1] += ` ${more}`;
      if (about) abouts[abouts.length - 1] += ` ${about}`;
    } else return null;
  }
  return at < 0 ? null : { question: lines[top - 1].trim(), detail: [], options, abouts, at };
}

/** Codex's approval question among the last 30 rows, if one is showing. @param {string[]} lines @returns {{question: string}|null} */
function detectCodexPrompt(lines) {
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 30); i--) {
    const m = CODEX_QUESTION_RE.exec(lines[i]);
    if (m) return { question: m[1] };
  }
  return null;
}

/**
 * An agent's input on its screen: `typed`, what is written there on its first row, and `quiet`, on all of them, what the agent says
 * there itself, which it draws dim or grey. Null when its input is not there.
 * @param {string} text the screen, with its colours @param {{sign: string, ruled: boolean, coloured: boolean}} input see the agent's `input`
 * @returns {{typed: string, quiet: string}|null}
 */
function inputBox(text, { sign, ruled, coloured }) {
  const rows = text.split('\n');
  const bare = (/** @type {string} */ s) => s.replace(/\x1b\[[\d;:]*m/g, '');
  const i = rows.findLastIndex((row, k) => bare(row).trimStart().startsWith(sign) && !(ruled && !/─{8}/.test(bare(rows[k - 1] || ''))));
  if (i < 0) return null;
  const read = (/** @type {string} */ row) => {
    /** @type {{ch: string, quiet: boolean, cursor: boolean}[]} */ const cells = [];
    let [quiet, cursor] = [false, false];
    for (const m of row.matchAll(/\x1b\[([\d;:]*)m|([^\x1b])/gu)) {
      if (m[2] !== undefined) { cells.push({ ch: m[2], quiet, cursor }); continue; }
      // 2 is dim; 38 begins a colour, whose numbers are not to be taken for that
      const codes = m[1].replace(/[34]8[;:](?:2(?:[;:]\d*){3}|5[;:]\d*)/g, (c) => (c[0] === '3' ? '38' : '48')).split(/[;:]/);
      quiet = codes.includes('2') || (!coloured && codes.some((n) => n === '38' || /^(?:3[0-7]|9[0-7])$/.test(n)));
      cursor = codes.includes('7');
    }
    // an agent that draws its own cursor has it on the first character of what it says there
    cells.forEach((c, k) => { if (c.cursor && cells[k + 1] && cells[k + 1].quiet) c.quiet = true; });
    const of = (/** @type {boolean} */ q) => cells.filter((c) => c.quiet === q).map((c) => c.ch).join('').trim();
    return { typed: of(false), quiet: of(true) };
  };
  const { typed, quiet } = read(rows[i].slice(rows[i].indexOf(sign) + sign.length));
  let all = quiet;
  for (let k = i + 1; quiet && k < rows.length && bare(rows[k]).trim() && !/─{8}/.test(bare(rows[k])); k++) {
    const more = read(rows[k]).quiet;
    // folded where there was a space, which Chinese has none of
    if (more) all += /[^\x00-\u2e7f]$/.test(all) && /^[^\x00-\u2e7f]/.test(more) ? more : ` ${more}`;
  }
  return { typed, quiet: all };
}

module.exports = { inputBox, parseClaudePrompt, parseCodexPrompt, parseCodexList, detectCodexPrompt, TYPED_OPTION_RE };
