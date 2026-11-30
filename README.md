# Agentic Design System

A Claude Code plugin that sets up, audits, fixes and gates a web project's design system, so AI coding agents stay on it:
- W3C Design Tokens (DTCG) as the one source of values;
- a rules document (`DESIGN.md`) that explains the tokens and holds no values;
- code that reads roles, never the palette;
- gates that catch an agent as soon as it writes a value outside the tokens, and hold its turn and the commit until it is fixed, for agents, people and CI alike.

The checks are plain Node scripts, so the pre-commit hook and CI hold the same rules without any agent.

## Install

```bash
claude plugin marketplace add byAbas/agentic-design-system
```

```bash
claude plugin install design-system@abasturabli
```

## Commands

| Command | What it does |
|---|---|
| `/design-system:setup` | Plans a token architecture for a new project, waits for approval, then builds it: resolver, palette from seeds, roles per theme, derived states, `DESIGN.md`, and the build |
| `/design-system:audit` | Checks the project against the Token Architecture rubric and writes a report with stable finding ids to `design-system/audits/`. Changes nothing else |
| `/design-system:fix` | Plans a fix for chosen findings in commits that each leave the project working, waits for approval, implements, then re-audits and compares the reports |
| `/design-system:harness` | Installs the gates: token and rules checks, a staleness check, lint rules, Claude Code hooks, a git pre-commit hook and CI, all from one `design-system/gates.json` |
| `/design-system:figma-export` | Writes the tokens as the variable files Figma's own "Import mode" reads; they are also the baseline for the way back |
| `/design-system:figma-propose` | Turns a designer's Figma changes, exported or read through Figma's MCP server, into a proposal for the tokens, reviewed and gated, never written over them |

The audit runs its analysis in a read-only subagent, `design-system:token-auditor`.

While a skill of this plugin is in use, a hook keeps its searches inside the project, the plugin and the session scratchpad: a search of the whole disk (`find /`, `rg ~`, a Glob at `/`) is blocked with the reason. Sessions that never invoke the plugin's skills are not affected.

## Stack and dependencies

The plugin is opinionated in two layers: standards every skill applies, and one tool profile that its ready-made gates are written for.

### Standards every skill applies

| Standard | What the plugin expects |
|---|---|
| [W3C Design Tokens (DTCG) 2025.10](https://www.designtokens.org/tr/2025.10/) | Token values live in DTCG files. The audit reports other formats (Sass variables, a JS theme object, design.md front matter) as a finding with a migration path |
| [DESIGN.md](https://github.com/google-labs-code/design.md) | The recommended rules document. Another document qualifies when it holds the rules and no values |
| [WCAG 2.1 AA](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html) | Contrast between text or icons and the surfaces they sit on |

### What each part needs, and what it adds to your project

| Part | Works with | Adds to your project |
|---|---|---|
| The plugin itself | Claude Code, Node.js 20 or later | Nothing. Its scripts bring no packages of their own, including its DTCG reader and colour maths; the rules-document and contract checks read YAML with the project's `yaml` |
| `audit` | Any web stack. On a project with DTCG files it also runs the token check, with no install | Only its reports, in `design-system/audits/` |
| `fix` | Any web stack | What the approved plan names. Every new dependency is asked for first |
| `setup` | Web. It proposes the Terrazzo + Tailwind v4 profile; other stacks choose a build tool with you | Token files, `DESIGN.md`, the build config, and the approved dependencies |
| `harness`, core gates and checks | Any web stack that runs Node | `design-system/gates.json`, `design-system/checks/`, `design-system/harness/`, `.claude/hooks/design-system/`, a git pre-commit hook, an optional CI job. Changes to `.claude/settings.json`, git hooks, `package.json` or CI are asked for first |
| `harness`, profile checks | The profile below | The build staleness check and the lint rules, adapted from the plugin |

### Profile: Terrazzo + Tailwind CSS v4

The only profile. It builds the Tailwind v4 theme from DTCG tokens with Terrazzo. A skill adds these packages only after you approve each one; the token check needs none of them.

| Package | Why | License |
|---|---|---|
| `@terrazzo/cli`, `@terrazzo/parser`, `@terrazzo/plugin-css`, `@terrazzo/plugin-tailwind` | Build the CSS and the Tailwind theme from the tokens, and lint the token files | MIT |
| `@terrazzo/plugin-js` | Optional: resolved values for server code that cannot read CSS variables (OG images, metadata) | MIT |
| `yaml` | Read `DESIGN.md`'s front matter and the component contract files | ISC |
| ESLint (flat config) | Run the plugin's lint rules. The project's own ESLint is used | MIT |
| `@eslint/css`, `tailwind-csstree` | Lint stylesheets with the same rules, in a project that lints with ESLint | Apache-2.0 |
| Stylelint | Optional, instead of `@eslint/css` where Stylelint already lints the stylesheets | MIT |
| `@google/design.md` | Optional: lint `DESIGN.md` and its contrast pairs | Apache-2.0 |

The skills read the documentation of the version a project has installed, or the latest stable one for a new project, and report the gap ([references/sources.md](plugins/design-system/references/sources.md)).

### Without a matching profile

Sass, CSS Modules, CSS-in-JS, Style Dictionary, Vue or Svelte get the core rubric: the token and rules-document checks work as they are, and `harness` writes the code lint and build check with that stack's own tools, asking before it adds anything. Native platforms (iOS, Android, React Native) and agents other than Claude Code are not covered.

## The hooks `harness` installs

| Hook | When | What it can do |
|---|---|---|
| `context-on-start` | When a session starts | Tells the agent the gates are on, where the rules are, and which primitives draw each interactive element |
| `protect-generated` | Before an Edit or Write | Denies an edit to a generated output |
| `check-on-edit` | After an Edit or Write | Lints the file, or runs the token checks after a token or rules edit, and reports a failure to the agent |
| `check-after-bash` | After a Bash command | The same checks on the files the command changed, from Claude Code's changed-file list |
| `guard-commit` | Before an agent's `git commit` | Runs the commit gates and refuses the commit when one fails |
| `summary-on-stop` | When the agent ends a turn | Holds the turn once while a file the agent changed still fails, then tells the person what the gates caught |

A hook that runs after a tool cannot undo the write. What stops an agent is the end of its turn, which waits for the fix, and the commit gates. Every catch and fix is one line in `design-system/gate-log.jsonl`, and `node design-system/harness/run-gates.mjs summary` reports them.

The hooks only translate: each reads Claude Code's input, runs one stage of the agent-agnostic core in `design-system/harness/`, and answers, so another agent needs only its own adapters.

## Reference

- The rubric, its parts and rule ids: [references/rubric.md](plugins/design-system/references/rubric.md)
- The layout `setup` creates and the checks default to: [references/conventions.md](plugins/design-system/references/conventions.md)
- Why each rule exists, with sources: [references/principles.md](plugins/design-system/references/principles.md) and [references/decisions.md](plugins/design-system/references/decisions.md)
- Every change, with its reason: [CHANGELOG](plugins/design-system/CHANGELOG.md)

## Tests

From `plugins/design-system`, with no path argument:

```bash
node --test
```

## About

Built by [Abas Turabli](https://abasturabli.com) · [LinkedIn](https://www.linkedin.com/in/turabli/) · MIT License.
