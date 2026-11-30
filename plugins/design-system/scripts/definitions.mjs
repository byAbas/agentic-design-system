#!/usr/bin/env node
// Where each token's definition is: on the token (`$description`), in the rules document's prose, or both, and
// whether the two say the same. Read only: it is the evidence for docs/token-descriptions and the plan of the fix
// batch that moves definitions onto the tokens (references/conventions.md, The design source).
//
//   node definitions.mjs [--json] [--resolver <path>] [--palette <group>] [--modifier <name>] …
//   exit 0 with the report; 2 when the tokens or the rules document cannot be read
//
// A definition in the rules document is a table row whose first cell is one token id in backticks and whose
// other cell is prose (`| colors.canvas | The page background. |`), or a list item that starts with one
// (`- **colors.canvas:** The page background.`). A row whose cells are only ids and names (a pairing table) is a
// rule, not a definition, and is left alone. Code blocks are skipped. Settings as check-tokens.mjs.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { descriptionProblems, readProjectTokens } from "./check-tokens.mjs";
import { flagSettings, tokenSettings } from "./lib/project-modules.mjs";

const ID = /^`([a-z][\w-]*(?:\.[\w-]+)+)`$/;

/** A text as compared: backticks dropped, whitespace collapsed, ends trimmed. */
export const normalized = (text) => String(text ?? "").replace(/`/g, "").replace(/\s+/g, " ").trim();

/** True for a cell that says something in words: at least three words once its backticked ids are taken out. */
const isProse = (cell) => cell.replace(/`[^`]*`/g, " ").split(/\s+/).filter((word) => /[A-Za-z]{2,}/.test(word)).length >= 3;

/**
 * The definitions the rules document's prose gives, one per token id it defines, in order, with their line numbers.
 * @param {string} markdown the rules document
 * @param {ReadonlySet<string>} ids the token ids there are; any other id is not a token's definition
 * @returns {{ id: string, line: number, text: string }[]}
 */
export function documentDefinitions(markdown, ids) {
  const lines = markdown.split(/\r?\n/);
  const found = [];
  let fence = false;
  let start = 0;
  if (lines[0] === "---") start = lines.indexOf("---", 1) + 1;
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    let id;
    let text;
    if (/^\s*\|/.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      id = ID.exec(cells[0])?.[1];
      text = cells.slice(1).find(isProse);
    } else {
      const item = /^\s*[-*]\s+(?:\*\*)?`([a-z][\w-]*(?:\.[\w-]+)+)`(?:\*\*)?\s*(?::|—|–|-)\s*(?:\*\*)?\s*(.+)$/.exec(line) ?? /^\s*[-*]\s+\*\*`([a-z][\w-]*(?:\.[\w-]+)+)`:\*\*\s*(.+)$/.exec(line);
      if (item) [, id, text] = item;
      if (text !== undefined && !isProse(text)) text = undefined;
    }
    if (id && text && ids.has(id) && !found.some((entry) => entry.id === id)) found.push({ id, line: index + 1, text: text.trim() });
  }
  return found;
}

/**
 * Each definition the rules document gives, against the token's own: `same`, `differs`, or `token-has-none`; the
 * tokens whose definition differs between contexts; and those that have none anywhere.
 * @param {{ id: string, line: number, text: string }[]} restated
 * @param {Record<string, Record<string, any>>} contexts
 * @param {{ palette: string }} settings
 */
export function compareDefinitions(restated, contexts, settings) {
  const names = Object.keys(contexts);
  const tokenTexts = (id) => [...new Set(names.map((context) => contexts[context][id]?.$description).filter((text) => typeof text === "string" && text.trim() !== "").map((text) => text.trim()))];
  const document = restated.map(({ id, line, text }) => {
    const own = tokenTexts(id);
    const status = own.length === 0 ? "token-has-none" : own.length === 1 && normalized(own[0]) === normalized(text) ? "same" : "differs";
    return { id, line, document: text, token: own, status };
  });
  const { problems } = descriptionProblems(contexts, settings);
  const ids = (pattern) => problems.filter((problem) => pattern.test(problem)).map((problem) => /^docs\/token-descriptions: ([^\s:]+)/.exec(problem)[1]);
  return { document, acrossContexts: ids(/differs across contexts/), undefined: ids(/has no \$description/) };
}

/** The report a person reads: what the fix batch has to settle, grouped. */
export function renderDefinitions({ document, acrossContexts, undefined: missing }, rulesDocument) {
  const by = (status) => document.filter((entry) => entry.status === status);
  const lines = [`definitions: ${rulesDocument} restates ${document.length} token definition${document.length === 1 ? "" : "s"}: ${by("same").length} as the token says, ${by("differs").length} differently, ${by("token-has-none").length} the token does not have.`];
  const show = (text) => JSON.stringify(text.length > 140 ? `${text.slice(0, 137)}...` : text);
  if (by("differs").length > 0) {
    lines.push("", "Differs: a person chooses the token's text, the document's, or a new one.");
    for (const entry of by("differs")) lines.push(`  ${entry.id} (line ${entry.line})`, ...entry.token.map((text) => `    token:    ${show(text)}`), `    document: ${show(entry.document)}`);
  }
  if (by("token-has-none").length > 0) lines.push("", "The token has none: the document's text is the proposal.", ...by("token-has-none").map((entry) => `  ${entry.id} (line ${entry.line}): ${show(entry.document)}`));
  if (by("same").length > 0) lines.push("", `The same: the document's row goes. ${by("same").map((entry) => entry.id).join(", ")}`);
  if (acrossContexts.length > 0) lines.push("", `Differs between contexts: one text for every context. ${acrossContexts.join(", ")}`);
  const unrestated = missing.filter((id) => !document.some((entry) => entry.id === id));
  if (unrestated.length > 0) lines.push("", `No definition anywhere: ${unrestated.length} role${unrestated.length === 1 ? "" : "s"}. ${unrestated.join(", ")}`);
  return lines.join("\n");
}

function main(argv) {
  const root = process.cwd();
  const settings = tokenSettings(root, flagSettings(argv));
  const { contexts, problems } = readProjectTokens(root, settings);
  if (Object.keys(contexts).length === 0) {
    console.error(`definitions: the tokens cannot be read:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    return 2;
  }
  let markdown;
  try {
    markdown = readFileSync(join(root, settings.rulesDocument), "utf8");
  } catch {
    console.error(`definitions: there is no rules document at ${settings.rulesDocument}; set tokens.rulesDocument in design-system/gates.json`);
    return 2;
  }
  const ids = new Set(Object.values(contexts).flatMap((tokens) => Object.keys(tokens)).filter((id) => id.split(".")[0] !== settings.palette));
  const result = compareDefinitions(documentDefinitions(markdown, ids), contexts, settings);
  process.stdout.write(argv.includes("--json") ? `${JSON.stringify(result, null, 2)}\n` : `${renderDefinitions(result, settings.rulesDocument)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
