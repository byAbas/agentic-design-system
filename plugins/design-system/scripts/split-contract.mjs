#!/usr/bin/env node
// Moves the rules document's contract keys into the components' own contract files: each key to
// `<Name>.design.yaml` beside the one component file its name starts with (references/conventions.md,
// The contract). The key's lines move as they are written, comments and quoting kept.
//
//   node split-contract.mjs [--write] [--keep <key>,<key>…] [--rules-document <path>]
//
// Without --write it prints the plan and changes nothing. With it, it writes the rules document and the
// contract files. Either way it first proves the move: it parses the contract before and after with the
// project's `yaml`, merges each as check-rules-contract.mjs does, and stops, writing nothing, unless the
// two contracts hold the same keys with the same properties and the move adds no problem.
//
// It writes nothing either while the project runs a copy of the contract check that does not read
// contract files (one copied by harness before 0.17.0): after the move that copy would fail every
// component whose keys left. And it says when design-system/gates.json's `sources` names no contract
// file, so an edit to one would run no check.
//
// A key stays in the rules document when no component file's name starts it (a pattern used inline, such
// as `link`), when two component files take the same name, when it is already stated in a contract file,
// or when --keep names it. Exit 0 with the plan or the move, 1 when the move cannot be proved, 2 on usage.
//
// The settings come from design-system/gates.json (`tokens.rulesDocument`, `tokens.code`).

import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { componentFiles, contractFiles, contractPrefix, frontMatterText, mergedContract } from "./check-rules-contract.mjs";
import { componentsBlock, reindent } from "./lib/contract-text.mjs";
import { importFromProject, readConfig, tokenSettings } from "./lib/project-modules.mjs";
import { listFiles } from "./scan.mjs";

/**
 * The contract file a component file's keys go to: `<Name>.design.yaml` beside it, an `index` file taking its
 * folder's name (`Button/index.tsx` → `Button/Button.design.yaml`), a route file its own (`about/page.tsx` →
 * `about/page.design.yaml`), so the contract file's prefix is the component's.
 * @param {string} file relative, forward slashes
 */
export function contractTarget(file) {
  const folder = dirname(file);
  const base = basename(file).split(".")[0];
  const name = base === "index" && folder !== "." ? basename(folder) : base;
  return `${folder === "." ? "" : `${folder}/`}${name}.design.yaml`;
}

/**
 * Which component each contract key moves to, and which keys stay, with why. A key goes to the component whose
 * prefix is the longest that starts it (`button-group-item` → `ButtonGroup.tsx`, not `Button.tsx`).
 * @param {string[]} keys the rules document's contract keys, in order
 * @param {string[]} components the component files under the code folders
 * @param {{ keep?: string[], stated?: Record<string, string>, existing?: string[] }} [options] `stated`: key → the
 *   contract file that already states it; `existing`: the contract files there are
 * @returns {{ moves: { target: string, component: string, keys: string[], exists: boolean }[], stays: { key: string, reason: string }[] }}
 */
export function assignKeys(keys, components, { keep = [], stated = {}, existing = [] } = {}) {
  const byPrefix = new Map();
  for (const file of components) byPrefix.set(contractPrefix(file), [...(byPrefix.get(contractPrefix(file)) ?? []), file]);
  const prefixes = [...byPrefix.keys()].sort((a, b) => b.length - a.length);
  const moves = new Map();
  const stays = [];
  for (const key of keys) {
    if (keep.includes(key)) {
      stays.push({ key, reason: "kept by --keep" });
      continue;
    }
    if (stated[key]) {
      stays.push({ key, reason: `also stated in ${stated[key]}; a key is stated once, and which one holds is a person's choice` });
      continue;
    }
    const prefix = prefixes.find((candidate) => key === candidate || key.startsWith(`${candidate}-`));
    if (prefix === undefined) {
      stays.push({ key, reason: "no component file's name starts it" });
      continue;
    }
    const files = byPrefix.get(prefix);
    if (files.length > 1) {
      stays.push({ key, reason: `${files.length} component files take ${prefix}: ${files.join(", ")}` });
      continue;
    }
    // A contract file the component already has is the one its keys join, whatever its extension.
    const own = existing.find((path) => dirname(path) === dirname(files[0]) && contractPrefix(path) === prefix);
    const target = own ?? contractTarget(files[0]);
    if (contractPrefix(target) !== prefix) {
      stays.push({ key, reason: `${files[0]}'s contract file would be ${target}, whose name does not give ${prefix}` });
      continue;
    }
    if (!moves.has(target)) moves.set(target, { target, component: files[0], keys: [], exists: Boolean(own) });
    moves.get(target).keys.push(key);
  }
  return { moves: [...moves.values()].sort((a, b) => a.target.localeCompare(b.target)), stays };
}

/**
 * The rules document and the contract files after the move, as text, or the problems that stop it. Only text:
 * it parses nothing, so the caller proves the result with a YAML parser.
 * @param {string} markdown the rules document
 * @param {ReturnType<typeof assignKeys>["moves"]} moves
 * @param {Record<string, string>} texts the text of each existing contract file a move joins, by path
 * @returns {{ markdown: string, files: Record<string, string>, problems: string[] }}
 */
export function splitTexts(markdown, moves, texts = {}) {
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);
  const close = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  if (close === -1) return { markdown, files: {}, problems: ["the rules document has no front matter"] };
  const block = componentsBlock(lines, 1, close);
  if (!block.found) return { markdown, files: {}, problems: ["the front matter has no `components:`"] };
  if (block.problem) return { markdown, files: {}, problems: [block.problem] };

  const entries = new Map(block.entries.map((entry) => [entry.key, entry]));
  const moving = new Set(moves.flatMap((move) => move.keys));
  const problems = [];
  const files = {};
  for (const move of moves) {
    const moved = move.keys.flatMap((key) => {
      const entry = entries.get(key);
      return entry ? reindent(lines.slice(entry.from, entry.to), block.indent, 2) : [];
    });
    if (!move.exists) {
      files[move.target] = ["components:", ...moved, ""].join(eol);
      continue;
    }
    const text = texts[move.target] ?? "";
    const own = text.split(/\r?\n/);
    const target = componentsBlock(own);
    if (!target.found || target.problem) {
      problems.push(`${move.target}: ${target.found ? target.problem : "it has no `components:`"}`);
      continue;
    }
    if (target.empty) own[target.line] = "components:";
    let at = target.end;
    while (at > target.line + 1 && own[at - 1].trim() === "") at -= 1;
    const shifted = moved.map((line) => (line === "" ? "" : " ".repeat(Math.max(0, target.indent - 2)) + line));
    files[move.target] = [...own.slice(0, at), ...shifted, ...own.slice(at)].join(text.includes("\r\n") ? "\r\n" : "\n");
  }

  // What stays: every line but the moved keys'. A contract with no key left leaves the front matter.
  const left = block.entries.filter((entry) => !moving.has(entry.key));
  const removed = new Set();
  if (left.length === 0) for (let index = block.line; index < block.end; index += 1) removed.add(index);
  else for (const entry of block.entries) if (moving.has(entry.key)) for (let index = entry.from; index < entry.to; index += 1) removed.add(index);
  return { markdown: lines.filter((_, index) => !removed.has(index)).join(eol), files, problems };
}

/**
 * The project's own copies of the contract check that do not read component contract files: any
 * `check-rules-contract.mjs` whose text never names `.design.yaml` (harness before 0.17.0).
 * @param {string[]} files the project's files
 * @param {(file: string) => string} read
 */
export function staleContractChecks(files, read) {
  return files.filter((file) => file.endsWith("/check-rules-contract.mjs") || file === "check-rules-contract.mjs").filter((file) => !/design\\?\.ya/.test(read(file)));
}

/** True when two merged contracts hold the same keys with the same properties, in any order. */
export function sameContract(before, after) {
  const keys = (contract) => Object.keys(contract).sort();
  if (JSON.stringify(keys(before)) !== JSON.stringify(keys(after))) return false;
  return keys(before).every((key) => JSON.stringify(before[key]) === JSON.stringify(after[key]));
}

const lineCount = (text) => text.split(/\r?\n/).length - (text.endsWith("\n") ? 1 : 0);

async function main(argv) {
  const root = process.cwd();
  const flag = (name) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  const known = new Set(["--write", "--keep", "--rules-document"]);
  const unknown = argv.filter((arg, index) => arg.startsWith("--") && !known.has(arg) && !["--keep", "--rules-document"].includes(argv[index - 1]));
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(", ")}\nnode split-contract.mjs [--write] [--keep <key>,<key>…] [--rules-document <path>]`);
    return 2;
  }
  const settings = tokenSettings(root, flag("--rules-document") ? { rulesDocument: flag("--rules-document") } : {});
  const keep = (flag("--keep") ?? "").split(",").map((key) => key.trim()).filter(Boolean);
  const { parse } = await importFromProject("yaml", root);

  const markdown = readFileSync(join(root, settings.rulesDocument), "utf8");
  const frontText = frontMatterText(markdown);
  if (frontText === undefined) {
    console.error(`split-contract: ${settings.rulesDocument} has no front matter, so it has no contract to move`);
    return 1;
  }
  const block = componentsBlock(markdown.split(/\r?\n/), 1, markdown.split(/\r?\n/).indexOf("---", 1));
  if (!block.found || block.problem) {
    console.error(`split-contract: ${settings.rulesDocument}: ${block.found ? block.problem : "the front matter has no `components:`"}`);
    return 1;
  }

  const parse1 = (text) => parse(text) ?? {};
  const parts = contractFiles(root, settings.code);
  const parsed = [];
  for (const { path, text } of parts) {
    try {
      parsed.push({ path, data: parse1(text) });
    } catch (error) {
      console.error(`split-contract: ${path} is not valid YAML, so nothing moves until it is: ${String(error.message).split("\n")[0]}`);
      return 1;
    }
  }
  const stated = {};
  for (const { path, data } of parsed) for (const key of Object.keys(data?.components ?? {})) stated[key] = path;
  const keys = block.entries.map((entry) => entry.key);
  const plan = assignKeys(keys, componentFiles(root, settings.code).map((file) => file.path), { keep, stated, existing: parts.map((part) => part.path) });
  const moved = plan.moves.reduce((sum, move) => sum + move.keys.length, 0);

  const head = `split-contract: ${settings.rulesDocument} states ${keys.length} contract key${keys.length === 1 ? "" : "s"}`;
  if (moved === 0) {
    console.log(`${head}; none moves.${plan.stays.length > 0 ? `\n${plan.stays.map((stay) => `  stays: ${stay.key}: ${stay.reason}`).join("\n")}` : ""}`);
    return 0;
  }

  const texts = Object.fromEntries(parts.map(({ path, text }) => [path, text]));
  const after = splitTexts(markdown, plan.moves, texts);
  if (after.problems.length > 0) {
    console.error(`split-contract: the move cannot be written:\n${after.problems.map((problem) => `  - ${problem}`).join("\n")}`);
    return 1;
  }

  // The proof: the same contract, read the way the check reads it, before and after.
  const front = parse1(frontText);
  const before = mergedContract(front, parsed, settings.rulesDocument);
  let result;
  let newFront;
  try {
    newFront = parse1(frontMatterText(after.markdown) ?? "");
    const newParts = [...parts.filter((part) => !(part.path in after.files)).map(({ path, text }) => ({ path, data: parse1(text) })), ...Object.entries(after.files).map(([path, text]) => ({ path, data: parse1(text) }))];
    result = mergedContract(newFront, newParts, settings.rulesDocument);
  } catch (error) {
    console.error(`split-contract: the moved text does not parse, so nothing was written: ${String(error.message).split("\n")[0]}`);
    return 1;
  }
  const { components: _a, ...rest } = front;
  const { components: _b, ...newRest } = newFront;
  const added = result.problems.filter((problem) => !before.problems.includes(problem));
  const failures = [
    ...(sameContract(before.components, result.components) ? [] : ["the merged contract after the move is not the one before it"]),
    ...(JSON.stringify(rest) === JSON.stringify(newRest) ? [] : ["the front matter's other keys changed"]),
    ...added.map((problem) => `the move adds a problem: ${problem}`),
  ];
  if (failures.length > 0) {
    console.error(`split-contract: the move is not proved, so nothing was written:\n${failures.map((failure) => `  - ${failure}`).join("\n")}`);
    return 1;
  }

  const stale = staleContractChecks(listFiles(root), (file) => readFileSync(join(root, file), "utf8"));
  const { config } = readConfig(root);
  const sources = Array.isArray(config.sources) ? config.sources : null;
  const warnings = [
    ...stale.map((file) => `${file} is a copy of the contract check that does not read contract files (harness before 0.17.0): after the move it fails every component whose keys left. Upgrade the harness first (/design-system:harness).`),
    ...(sources && !sources.some((glob) => /design\.ya/.test(glob)) ? ["design-system/gates.json: `sources` names no contract file, so an edit to one runs no check; add \"**/*.design.yaml\"."] : []),
  ];
  const lines = [
    `${head}; ${moved} move into ${plan.moves.length} contract file${plan.moves.length === 1 ? "" : "s"}, ${plan.stays.length} stay.`,
    ...plan.moves.map((move) => `  ${move.target} (${move.exists ? "joins the file there" : "new"}, for ${move.component}): ${move.keys.join(", ")}`),
    ...plan.stays.map((stay) => `  stays: ${stay.key}: ${stay.reason}`),
    `${settings.rulesDocument} goes from ${lineCount(markdown)} lines to ${lineCount(after.markdown)}. Proved: the merged contract after the move holds the same ${Object.keys(before.components).length} keys with the same properties, and the move adds no problem.`,
  ];
  const warned = warnings.map((warning) => `warning: ${warning}`);
  if (!argv.includes("--write")) {
    console.log([...lines, ...warned, "Nothing written. Run again with --write to move them."].join("\n"));
    return 0;
  }
  if (stale.length > 0) {
    console.error([...lines, ...warned, "Nothing written: the project's own contract check would fail after the move."].join("\n"));
    return 1;
  }
  for (const [path, text] of Object.entries(after.files)) writeFileSync(join(root, path), text);
  writeFileSync(join(root, settings.rulesDocument), after.markdown);
  console.log([...lines, ...warned, "Written. Run the contract check: it reports what it reported before."].join("\n"));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => (process.exitCode = code), (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
