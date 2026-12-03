// The design-system gates, with every decision they make: the project's gates
// config (design-system/gates.json, or the legacy design-tokens.gates.json at
// the root), glob matching, which files are generated, the checks a
// changed file gets, and what a commit runs. The git hook, CI and each agent's
// adapter call the same stages (STAGES), through run-gates.mjs or by import;
// an adapter only translates its agent's input and answer. Copied into a
// project by /design-system:harness; the config, not this file, is what a
// project edits. No dependencies, Node 20 or later.

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export const CONFIG_FILES = ["design-system/gates.json", "design-tokens.gates.json"];
export const CONFIG_FILE = CONFIG_FILES[0];

/** The gate log: one JSON line for every catch and every fix. Local to a checkout, never committed. */
export const LOG_FILE = "design-system/gate-log.jsonl";

/** The log is cut to its newer half when it passes this size, so it never grows without bound. */
const LOG_MAX_BYTES = 1024 * 1024;

/**
 * A glob as a regular expression over a relative, forward-slash path:
 * `**` spans folders, `*` and `?` stay within one, `{a,b}` is either.
 * @param {string} glob
 */
export function globToRegExp(glob) {
  let pattern = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      // `**/` matches zero or more folders; a trailing `**` matches the rest.
      if (glob[i + 2] === "/") {
        pattern += "(?:.*/)?";
        i += 2;
      } else {
        pattern += ".*";
        i += 1;
      }
    } else if (char === "*") pattern += "[^/]*";
    else if (char === "?") pattern += "[^/]";
    else if (char === "{") {
      const close = glob.indexOf("}", i);
      if (close === -1) pattern += "\\{";
      else {
        pattern += `(?:${glob.slice(i + 1, close).split(",").map((option) => option.replace(/[.+^$()|[\]\\]/g, "\\$&")).join("|")})`;
        i = close;
      }
    } else pattern += char.replace(/[.+^$()|[\]\\{}]/g, "\\$&");
  }
  return new RegExp(`^${pattern}$`);
}

/** True when `file` (relative, forward slashes) matches any of the globs. */
export function matchesAny(file, globs = []) {
  return globs.some((glob) => globToRegExp(glob).test(file));
}

/** True when a shell command runs `git commit`: at the start, or after `;`, `&&`, `||` or a pipe. */
export function isGitCommit(command) {
  return typeof command === "string" && /(^|[;&|]\s*|\n\s*)git(\s+-[cC]\s+\S+)*\s+commit\b/.test(command);
}

/**
 * Where a gates config breaks its shape, as one sentence each; empty when it holds.
 * @param {unknown} config
 */
export function gatesProblems(config) {
  const problems = [];
  if (!config || typeof config !== "object") return [`${CONFIG_FILE} is not a JSON object`];
  const c = /** @type {Record<string, any>} */ (config);
  const list = (key) => {
    if (c[key] === undefined) return;
    if (!Array.isArray(c[key]) || c[key].some((item) => typeof item !== "string" || !item.trim())) problems.push(`${key} must be a list of non-empty strings`);
  };
  for (const key of ["generated", "sources", "onSourceEdit", "beforeCommit"]) list(key);
  if (c.build !== undefined && (typeof c.build !== "string" || !c.build.trim())) problems.push("build must be the command that rewrites the generated outputs");
  for (const [index, lint] of lintsOf(c).entries()) {
    const at = Array.isArray(c.lint) ? `lint[${index}]` : "lint";
    if (!Array.isArray(lint?.files) || typeof lint?.command !== "string") problems.push(`${at} needs files (globs) and command (the linter, which receives the edited files as its last arguments)`);
    if (lint?.strictEnv !== undefined && (typeof lint.strictEnv !== "object" || Object.values(lint.strictEnv).some((value) => typeof value !== "string"))) problems.push(`${at}.strictEnv must map variable names to strings`);
  }
  if ((c.sources?.length ?? 0) > 0 && (c.onSourceEdit?.length ?? 0) === 0) problems.push("sources is set but onSourceEdit runs nothing");
  if (c.log !== undefined && typeof c.log !== "boolean") problems.push(`log must be true or false: false stops the gates writing ${LOG_FILE}`);
  if (c.turnEnd !== undefined && !["hold", "report"].includes(c.turnEnd)) problems.push('turnEnd must be "hold" (an agent\'s turn does not end while a file it changed still fails) or "report" (the turn ends, and the person is told)');
  if (c.primitives !== undefined && (!Array.isArray(c.primitives?.paths) || c.primitives.paths.some((path) => typeof path !== "string" || !path.trim()) || (c.primitives.elements !== undefined && (!Array.isArray(c.primitives.elements) || c.primitives.elements.some((element) => typeof element !== "string"))))) problems.push("primitives needs paths (the globs of the primitives' folders), and elements as a list of element names when it names any");
  return problems;
}

/**
 * The linters an edited file gets: `lint` is one `{ files, command, strictEnv }`, or a list of them when a project
 * lints its scripts and its stylesheets with different tools (ESLint and Stylelint).
 * @param {Record<string, any>} gates
 */
export function lintsOf(gates) {
  return gates?.lint === undefined ? [] : Array.isArray(gates.lint) ? gates.lint : [gates.lint];
}

/** The project's gates config; throws with every problem when it is malformed. */
export function readGates(root = process.cwd()) {
  const file = CONFIG_FILES.find((candidate) => existsSync(join(root, candidate)));
  if (!file) throw new Error(`no gates config: write  (/design-system:harness writes it)`);
  const config = JSON.parse(readFileSync(join(root, file), "utf8"));
  const problems = gatesProblems(config);
  if (problems.length > 0) throw new Error(`${file}:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  return config;
}

/** `file` relative to `root`, forward slashes; undefined when it is outside the root or is the root. */
export function projectPath(file, root = process.cwd()) {
  const path = relative(root, resolve(root, file)).split("\\").join("/");
  return path && path !== ".." && !path.startsWith("../") && !isAbsolute(path) ? path : undefined;
}

/** The paths a caller passed, relative to `root`, once each; paths outside the root are left out. */
export function projectPaths(files, root = process.cwd()) {
  const paths = files.filter((file) => typeof file === "string" && file).map((file) => projectPath(file, root));
  return [...new Set(paths.filter((path) => path !== undefined))];
}

/**
 * The checks a changed file gets, for one file or many, absolute or relative: for each linter in `lint`, the files in
 * its `files` that still exist are linted in one call of its `command` (the files are its last arguments), and `onSourceEdit` runs once when
 * any file is in `sources` or `generated`. A generated output passes the staleness check when the build wrote it and
 * fails it when a hand did. The first failure as a message, or undefined when every check passes.
 * @param {string[]} files
 * @param {Record<string, any>} gates
 */
export function checkFiles(files, gates, { root = process.cwd(), exists = (file) => existsSync(join(root, file)), runCommand = run, runCommands = runAll } = {}) {
  const paths = projectPaths(files, root);
  for (const lint of lintsOf(gates)) {
    const lintable = paths.filter((file) => matchesAny(file, lint.files) && exists(file));
    if (lintable.length === 0) continue;
    const result = runCommand(`${lint.command} ${lintable.map((file) => JSON.stringify(file)).join(" ")}`, lint.strictEnv ?? {}, root);
    if (result.status !== 0) return `The design lint failed for ${lintable.join(", ")}:\n${result.output}`;
  }
  const source = paths.find((file) => matchesAny(file, gates.sources) || matchesAny(file, gates.generated));
  if (source !== undefined) {
    const failure = runCommands(gates.onSourceEdit, {}, root);
    if (failure) return `After editing ${source}, \`${failure.command}\` failed:\n${failure.output}\nValues live in the token files; rebuild the outputs${gates.build ? ` with \`${gates.build}\`` : ""} instead of editing them.`;
  }
  return undefined;
}

/**
 * Why a file must not be edited by hand, for the first of `files` in `generated`; undefined when none is. It names
 * `build`, the command that rewrites the outputs, and no command when the config has none: `onSourceEdit` holds
 * checks, and a check named as the rebuild sends the agent to run something that rewrites nothing.
 * @param {string[]} files
 * @param {Record<string, any>} gates
 */
export function generatedReason(files, gates, { root = process.cwd() } = {}) {
  const file = projectPaths(files, root).find((path) => matchesAny(path, gates.generated));
  if (file === undefined) return undefined;
  const rebuild = gates.build ? `rebuild with \`${gates.build}\`` : "rebuild the outputs with the project's token build";
  return `${file} is generated from the design tokens. Change the token files (or the build's template), then ${rebuild}.`;
}

/** The environment a stage's commands run in: the design lint rules as errors. */
const STRICT_ENV = { DESIGN_LINT_STRICT: "1" };

/** The commands of one config key, in order; the first failure as a message, or undefined when all pass. */
function commandsProblem(commands, { root = process.cwd(), runCommands = runAll } = {}) {
  const failure = runCommands(commands, STRICT_ENV, root);
  return failure ? `\`${failure.command}\` failed:\n${failure.output}` : undefined;
}

const CHECKS = {
  "before-commit": (gates, _files, options) => commandsProblem(gates.beforeCommit, options),
  "on-source-edit": (gates, _files, options) => commandsProblem(gates.onSourceEdit, options),
  "check-files": (gates, files, options) => checkFiles(files, gates, options),
  "check-generated": (gates, files, options) => generatedReason(files, gates, options),
};

/**
 * The stages every caller shares: the git hook and CI through run-gates.mjs, an agent's adapter by import.
 * Each takes the gates, the paths it was given (absolute or relative) and options, and returns a message on
 * failure, or undefined. A failure's first line says what the gate caught, in one sentence a person can read
 * without the tool's output, and every catch and fix is written to the gate log (`LOG_FILE`). The options
 * `by` (who called: an agent's name, or the command line) and `session` are recorded with the event.
 */
export const STAGES = Object.fromEntries(Object.entries(CHECKS).map(([stage, check]) => [stage, (gates, files = [], options = {}) => caught(stage, check(gates, files, options), gates, files, options)]));

/** A rule of the design system: the lint's own (`design-system/no-raw-color`) or the rubric's (`tiers/contrast-pairs`). */
export function isDesignRule(rule) {
  return /^(?:design-system|naming|tiers|format|docs)\//.test(rule);
}

/**
 * True when a catch's rules are all known and none is the design system's: the project's lint caught something else
 * (`react/jsx-no-undef`). A catch with no rule named stays the design system's, as the gate cannot tell.
 */
export function outsideDesign(rules = []) {
  return rules.length > 0 && !rules.some(isDesignRule);
}

/**
 * The rule ids a tool's output names, each once, in the order they appear: the rule at the end of an ESLint or
 * Stylelint error line (`react/jsx-no-undef`), a `design-system/…` rule anywhere, and a rubric id that starts a
 * token check's problem (`  - tiers/contrast-pairs: …`). A path (`design-system/gates.json`) is not a rule.
 */
export function rulesIn(output) {
  const found = [];
  for (const line of String(output ?? "").split("\n")) {
    const lint = line.match(/^\s*\d+:\d+\s+(?:error|✖)\s.*\s{2}(\S+)\s*$/);
    if (lint && /^(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*$/.test(lint[1])) found.push(lint[1]);
    found.push(...(line.match(/\bdesign-system\/[a-z][a-z0-9-]*(?![\w./-])/g) ?? []));
    const rubric = line.match(/^\s*(?:-\s+)?((?:naming|tiers|format|docs)\/[a-z][a-z0-9-]*):/);
    if (rubric) found.push(rubric[1]);
  }
  return [...new Set(found)];
}

/**
 * One sentence for a catch: what the gate caught, and the rules, before any tool output. A catch by rules outside the
 * design system says the lint caught it, so a broken import is not counted as the design system's.
 */
export function headline(stage, files, rules) {
  const named = rules.length > 0 ? `: ${rules.join(", ")}` : "";
  const gate = outsideDesign(rules) ? "Lint" : "Design-system gate";
  if (stage === "before-commit") return `${gate} stopped the commit${named}.`;
  if (files.length === 0) return `${gate} caught the token sources${named}.`;
  return `${gate} caught ${files.join(", ")}${named}.`;
}

/**
 * What a stage answers after its check ran: the problem under its headline, with the project's own path taken out of
 * the tool's output, or undefined. Writes the catch, or the fix of a file the log holds as caught, to the gate log.
 */
function caught(stage, problem, gates, files, options) {
  const root = options.root ?? process.cwd();
  const paths = projectPaths(files, root);
  if (!problem) {
    if (stage === "check-files") writeFixes(paths, gates, options);
    return undefined;
  }
  const rules = rulesIn(problem);
  // A shell command changes many files and the linter's output names the ones that fail; the check's own
  // first line names every file it linted, so it is left out.
  const output = problem.slice(problem.indexOf("\n") + 1);
  const named = paths.filter((path) => output.includes(path));
  const failing = stage === "check-files" && named.length > 0 ? named : paths;
  writeEvent(gates, { stage, result: "caught", files: failing, rules }, options);
  if (stage === "check-generated") return problem;
  return `${headline(stage, failing, rules)}\n${problem.split(`${resolve(root)}/`).join("")}`;
}

/**
 * Where the gate log is written, or undefined when nothing is: the project set `"log": false`, CI runs the gates
 * (its checkout is thrown away), or the project has no design-system folder.
 */
export function logPath(gates, { root = process.cwd(), env = process.env } = {}) {
  if (gates?.log === false || env.CI) return undefined;
  return existsSync(join(root, "design-system")) ? join(root, LOG_FILE) : undefined;
}

/** The log's events, oldest first; a line that is not JSON is skipped. */
export function readLog(file) {
  if (!file || !existsSync(file)) return [];
  const events = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // A torn line (two writers, a full disk) loses one event, never the log.
    }
  }
  return events;
}

/** The files the log holds as caught and not fixed since, each with the rules of its last catch. */
export function openCatches(events) {
  const open = new Map();
  for (const event of events) {
    if (event.stage !== "check-files") continue;
    for (const file of event.files ?? []) {
      if (event.result === "caught") open.set(file, event.rules ?? []);
      else if (event.result === "fixed") open.delete(file);
    }
  }
  return open;
}

/** Appends one event to the gate log. A log that cannot be written never fails a gate. */
function writeEvent(gates, event, options = {}) {
  try {
    const file = logPath(gates, options);
    if (!file) return;
    const { now = () => new Date(), by = "command-line", session, maxBytes = LOG_MAX_BYTES } = options;
    if (existsSync(file) && statSync(file).size > maxBytes) {
      const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
      writeFileSync(file, `${lines.slice(Math.floor(lines.length / 2)).join("\n")}\n`);
    }
    appendFileSync(file, `${JSON.stringify({ at: now().toISOString(), ...event, by, ...(session ? { session } : {}) })}\n`);
  } catch {
    // The gate's answer is what matters; the log is a record of it.
  }
}

/** Records as fixed the files that pass now and that the log holds as caught. */
function writeFixes(paths, gates, options) {
  try {
    const file = logPath(gates, options);
    if (!file || paths.length === 0) return;
    const open = openCatches(readLog(file));
    const fixed = paths.filter((path) => open.has(path));
    if (fixed.length > 0) writeEvent(gates, { stage: "check-files", result: "fixed", files: fixed }, options);
  } catch {
    // As in writeEvent.
  }
}

/**
 * What the gates caught since the last summary of this `session` (or of the command line, without one), as one
 * paragraph for a person, or undefined when they caught nothing. A file the log holds as caught is checked again
 * first, so a fix made outside the gates (a `git restore`, an editor) counts as fixed and "still open" is true now.
 * @param {Record<string, any>} gates
 */
export function summarize(gates, options = {}) {
  const file = logPath(gates, options);
  if (!file) return undefined;
  const { session } = options;
  const mine = (event) => (event.session ?? undefined) === (session ?? undefined);
  const events = readLog(file);
  const last = events.findLastIndex((event) => event.stage === "summary" && mine(event));
  const catches = events.slice(last + 1).filter((event) => event.result === "caught" && mine(event));
  if (catches.length === 0) return undefined;

  const files = [...new Set(catches.filter((event) => event.stage === "check-files").flatMap((event) => event.files ?? []))];
  const open = openCatches(events);
  for (const path of files.filter((path) => open.has(path))) {
    if (checkFiles([path], gates, options) === undefined) {
      writeEvent(gates, { stage: "check-files", result: "fixed", files: [path] }, options);
      open.delete(path);
    }
  }
  const stillOpen = files.filter((path) => open.has(path));
  const commits = catches.filter((event) => event.stage === "before-commit").length;
  const generated = catches.filter((event) => event.stage === "check-generated").length;
  const times = (count) => (count === 1 ? "once" : `${count} times`);

  const parts = [];
  if (files.length > 0) {
    const edits = catches.filter((event) => event.stage === "check-files").length;
    parts.push(`caught ${times(edits)} in ${files.length === 1 ? "1 file" : `${files.length} files`}, ${files.length - stillOpen.length} fixed`);
  }
  if (generated > 0) parts.push(`an edit to a generated file was denied ${times(generated)}`);
  if (commits > 0) parts.push(`a commit was stopped ${times(commits)}`);
  const sources = catches.filter((event) => event.stage === "on-source-edit").length;
  if (sources > 0) parts.push(`the token sources failed ${times(sources)}`);
  const openList = stillOpen.map((path) => `${path}${open.get(path).length > 0 ? ` (${open.get(path).join(", ")})` : ""}`);
  const still = openList.length > 0 ? ` Still open: ${openList.join("; ")}.` : "";
  writeEvent(gates, { stage: "summary", result: "shown" }, options);
  return `Design-system gates: ${parts.join("; ")}.${outsideNote(catches)}${still} Log: ${LOG_FILE}`;
}

/** How many catches were by rules outside the design system, and which, so the count above is not read as its. */
function outsideNote(catches) {
  const outside = catches.filter((event) => outsideDesign(event.rules));
  if (outside.length === 0) return "";
  const rules = [...new Set(outside.flatMap((event) => event.rules))];
  const named = `outside the design system: ${rules.join(", ")}.`;
  if (outside.length < catches.length) return ` ${outside.length} of ${catches.length} catches were by rules ${named}`;
  return ` ${catches.length === 1 ? "The catch was" : "Every catch was"} by ${rules.length === 1 ? "a rule" : "rules"} ${named}`;
}

// ---------- the end of an agent's turn ----------

/**
 * The files this `session` changed that the gates caught and that still fail, each with the rules of its last catch.
 * Each is checked again first, so a fix made outside the gates counts, and is written as fixed. A file another
 * session caught is not this one's to fix. Empty when the log is off, since then nothing was recorded.
 * @param {Record<string, any>} gates
 * @returns {{ file: string, rules: string[] }[]}
 */
export function openInSession(gates, options = {}) {
  const file = logPath(gates, options);
  if (!file) return [];
  const { session } = options;
  const events = readLog(file);
  const mine = events.filter((event) => event.stage === "check-files" && event.result === "caught" && (event.session ?? undefined) === (session ?? undefined));
  const touched = [...new Set(mine.flatMap((event) => event.files ?? []))];
  const open = openCatches(events);
  const still = [];
  for (const path of touched.filter((path) => open.has(path))) {
    if (checkFiles([path], gates, options) === undefined) writeEvent(gates, { stage: "check-files", result: "fixed", files: [path] }, options);
    else still.push({ file: path, rules: open.get(path) });
  }
  return still;
}

/**
 * Why an agent's turn may not end yet: the files it changed that still fail, as the reason the agent reads, its first
 * line written for the person. Undefined when nothing is open, or when `turnEnd` is "report". The agent fixes them, or
 * says why one stays, and the turn may then end: the adapter holds a turn once, never twice in a row.
 * @param {Record<string, any>} gates
 */
export function turnEndReason(gates, options = {}) {
  if (gates?.turnEnd === "report") return undefined;
  const open = openInSession(gates, options);
  if (open.length === 0) return undefined;
  const list = open.map(({ file, rules }) => `${file}${rules.length > 0 ? ` (${rules.join(", ")})` : ""}`);
  const one = open.length === 1;
  const broken = open.every(({ rules }) => outsideDesign(rules)) ? `${one ? "fails" : "fail"} the lint` : `${one ? "breaks" : "break"} the design-system rules`;
  return [
    `Design-system gate holds the turn: ${list.join("; ")}.`,
    `${one ? "This file" : `These ${open.length} files`}, changed in this session, still ${broken}. Fix ${one ? "it" : "them"} before ending the turn. If one must stay as it is, say which and why, so the person can record an exemption or a suppression; the turn can then end.`,
  ].join("\n");
}

// ---------- what an agent is told when a session starts ----------

/** The elements a design system's primitives usually own, when `primitives.elements` names none (as in eslint-token-rules.mjs). */
export const PRIMITIVE_ELEMENTS = ["button", "input", "select", "textarea", "dialog"];

/**
 * Which primitives the globs `paths` hold draw each element: a component file that writes the tag, or whose name ends
 * with the element's (`IconButton`), by name. The same reading as eslint-token-rules.mjs's `primitivesDrawing`, kept
 * here so the core needs no profile file; a test holds the two to one answer.
 */
export function primitiveOwners(paths, elements = PRIMITIVE_ELEMENTS, root = process.cwd()) {
  const owners = Object.fromEntries(elements.map((element) => [element, new Set()]));
  const walk = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(path);
        continue;
      }
      if (!entry.isFile() || !/\.(tsx|jsx)$/.test(entry.name) || /(^|[\\/])(__tests__|__mocks__)[\\/]|\.(test|spec|stories)\.[cm]?[jt]sx?$/.test(path)) continue;
      if (!matchesAny(relative(root, path).split("\\").join("/"), paths)) continue;
      const base = basename(path).split(".")[0];
      const name = base === "index" ? basename(dirname(path)) : base;
      const text = readFileSync(path, "utf8");
      for (const element of elements) if (new RegExp(`<${element}(?=[\\s>/]|$)`, "m").test(text) || name.toLowerCase().endsWith(element)) owners[element].add(name);
    }
  };
  for (const folder of new Set(paths.map(globFolder))) walk(join(root, folder));
  return Object.fromEntries(Object.entries(owners).map(([element, names]) => [element, [...names].sort()]));
}

/** The folder a glob names before its first wildcard: `components/ui/**` → `components/ui`. */
const globFolder = (glob) => {
  const parts = glob.split("/");
  const head = parts.findIndex((part) => /[*?[{]/.test(part));
  return (head === -1 ? glob : parts.slice(0, head).join("/")).replace(/\/+$/, "");
};

/**
 * What an agent is told when a session starts, before it writes anything: that the gates are on and what they do,
 * where the rules are, and which primitives draw each interactive element, read from the code now. Plain text.
 * @param {Record<string, any>} gates
 */
export function sessionContext(gates, { root = process.cwd() } = {}) {
  const hold = gates?.turnEnd !== "report" && gates?.log !== false;
  const lines = [
    `Design-system gates are on in this project (${CONFIG_FILE}): every edit is checked, a commit that breaks the rules is stopped${hold ? ", and a turn does not end while a file this session changed still breaks them" : ""}.`,
  ];
  const rules = gates?.tokens?.rulesDocument ?? "DESIGN.md";
  if (existsSync(join(root, rules))) lines.push(`The rules are in ${rules}: read them before changing the interface.`);
  const paths = gates?.primitives?.paths;
  if (Array.isArray(paths) && paths.length > 0) {
    const folders = [...new Set(paths.map(globFolder))];
    const owners = primitiveOwners(paths, gates.primitives.elements ?? PRIMITIVE_ELEMENTS, root);
    const drawn = Object.entries(owners).filter(([, names]) => names.length > 0);
    lines.push(`Interactive elements are drawn through the design system's primitives (${folders.join(", ")}), never by hand elsewhere:`);
    for (const [element, names] of drawn) lines.push(`- <${element}>: ${names.join(", ")}`);
    lines.push("When none fits, say so: it is a primitive the system is missing, added there with its contract key, not one drawn by hand.");
  }
  return lines.join("\n");
}

/** Runs a shell command at `root`, the project's node_modules/.bin first on PATH. */
export function run(command, env = {}, root = process.cwd()) {
  const result = spawnSync(command, {
    shell: true,
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PATH: `${resolve(root, "node_modules/.bin")}:${process.env.PATH ?? ""}`, ...env },
  });
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

/** Runs commands in order; the first failure, or undefined when all pass. */
export function runAll(commands = [], env = {}, root = process.cwd()) {
  for (const command of commands) {
    const result = run(command, env, root);
    if (result.status !== 0) return { command, output: result.output };
  }
  return undefined;
}
