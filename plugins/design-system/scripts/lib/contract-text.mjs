// The `components:` contract of a YAML text, read as lines, so a key's lines can move as they are written: its
// comments, quoting and block scalars kept. No YAML parser and no dependency: what it reads is a candidate, and
// the caller that writes checks the result with the project's parser (split-contract.mjs).
//
// A contract is a top-level `components:` in block style, each key a line at one indent with its properties
// below it. A flow-style contract (`components: { … }`) is reported, not read.

/** A mapping key at the start of a line: its indent and its name, bare or quoted. */
const KEY = /^( *)(["']?)([A-Za-z0-9_][\w.-]*)\2\s*:(?=\s|$)/;
const isBlank = (line) => line.trim() === "";
const isComment = (line) => /^\s*#/.test(line);
const indentOf = (line) => /^ */.exec(line)[0].length;

/**
 * The `components:` block of `lines[from, to)`, or why it cannot be read.
 * @param {string[]} lines
 * @param {number} [from]
 * @param {number} [to]
 * @returns {{ found: false } | { found: true, problem: string } | { found: true, line: number, end: number, indent: number, entries: { key: string, from: number, line: number, to: number }[], empty?: true }}
 *   `line` is the `components:` line, `end` the first line after the block; each entry runs from its leading
 *   comments (`from`) through its key (`line`) to the next entry's start (`to`, exclusive). Indices are into `lines`.
 */
export function componentsBlock(lines, from = 0, to = lines.length) {
  let line = -1;
  for (let index = from; index < to; index += 1) {
    const key = KEY.exec(lines[index]);
    if (key && key[1] === "" && key[3] === "components") {
      line = index;
      break;
    }
  }
  if (line === -1) return { found: false };
  const rest = lines[line].slice(KEY.exec(lines[line])[0].length).trim();
  // An empty contract written inline (`components: {}`, setup's template) has no key, and a key added below it
  // needs the `{}` taken off its line first (`empty`).
  if (/^\{\s*\}\s*(#.*)?$/.test(rest)) return { found: true, line, end: line + 1, indent: 2, entries: [], empty: true };
  if (rest !== "" && !rest.startsWith("#")) return { found: true, problem: "`components:` is written in flow style; only a block-style contract can be moved line by line" };

  // The block ends at the next line at column 0 that is not blank and not a comment. Blank lines and comments
  // just before that line are the next key's, so they stay.
  let end = line + 1;
  while (end < to && (isBlank(lines[end]) || isComment(lines[end]) || indentOf(lines[end]) > 0)) end += 1;
  if (end < to) while (end > line + 1 && (isBlank(lines[end - 1]) || (isComment(lines[end - 1]) && indentOf(lines[end - 1]) === 0))) end -= 1;

  const first = lines.slice(line + 1, end).find((text) => !isBlank(text) && !isComment(text));
  if (first === undefined) return { found: true, line, end, indent: 2, entries: [] };
  const indent = indentOf(first);
  const entries = [];
  for (let index = line + 1; index < end; index += 1) {
    const text = lines[index];
    if (isBlank(text) || isComment(text)) continue;
    const own = indentOf(text);
    if (own < indent) return { found: true, problem: `line ${index + 1} is indented less than the contract's keys` };
    if (own > indent) continue;
    const key = KEY.exec(text);
    if (!key) return { found: true, problem: `line ${index + 1} is not a contract key: ${text.trim()}` };
    // A key's leading comments, directly above it, move with it.
    let start = index;
    while (start > line + 1 && isComment(lines[start - 1])) start -= 1;
    if (entries.length > 0) entries.at(-1).to = start;
    entries.push({ key: key[3], from: start, line: index, to: end });
  }
  return { found: true, line, end, indent, entries };
}

/** The keys of a YAML text's `components:` contract, in order, or null when it has none it can read. */
export function contractKeys(text) {
  const block = componentsBlock(text.split(/\r?\n/));
  return block.found && !block.problem ? block.entries.map((entry) => entry.key) : null;
}

/**
 * An entry's lines at a new indent: every line shifted by the same amount, so block scalars and nested maps keep
 * their shape, and the blank lines at its end dropped.
 * @param {string[]} lines the entry's lines
 * @param {number} from the indent its key has
 * @param {number} to the indent its key is to have
 */
export function reindent(lines, from, to) {
  const body = [...lines];
  while (body.length > 0 && isBlank(body.at(-1))) body.pop();
  return body.map((line) => {
    if (isBlank(line)) return "";
    if (to >= from) return " ".repeat(to - from) + line;
    const cut = Math.min(from - to, indentOf(line));
    return line.slice(cut);
  });
}
