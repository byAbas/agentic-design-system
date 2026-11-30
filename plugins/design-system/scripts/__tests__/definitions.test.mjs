import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareDefinitions, documentDefinitions, normalized, renderDefinitions } from "../definitions.mjs";

const ids = new Set(["colors.canvas", "colors.surface", "colors.on-canvas", "rounded.md", "motion.duration.quick"]);
const markdown = [
  "---",
  "components:",
  "  page:",
  "    backgroundColor: \"{colors.canvas}\"",
  "---",
  "",
  "| Role               | Use                                                 |",
  "| ------------------ | --------------------------------------------------- |",
  "| `colors.canvas`    | The page background.                                |",
  "| `colors.surface`   | Panels and cards on the `colors.canvas`: job cards. |",
  "| `colors.unknown`   | A role the tokens do not have, so not a definition. |",
  "",
  "| Text               | Surface            | Measured by |",
  "| ------------------ | ------------------ | ----------- |",
  "| `colors.on-canvas` | `colors.surface`   | `app-layout` |",
  "",
  "- **`rounded.md`:** Buttons, inputs and selects.",
  "- `motion.duration.quick` — a press going in and back.",
  "- `colors.on-canvas`: short",
  "",
  "```md",
  "| `colors.on-canvas` | Body text, in an example the document shows. |",
  "```",
].join("\n");

describe("documentDefinitions", () => {
  it("reads definition rows and list items, and leaves pairing rows, unknown ids, short notes and code blocks", () => {
    assert.deepEqual(documentDefinitions(markdown, ids), [
      { id: "colors.canvas", line: 9, text: "The page background." },
      { id: "colors.surface", line: 10, text: "Panels and cards on the `colors.canvas`: job cards." },
      { id: "rounded.md", line: 17, text: "Buttons, inputs and selects." },
      { id: "motion.duration.quick", line: 18, text: "a press going in and back." },
    ]);
  });
});

describe("compareDefinitions", () => {
  const token = (description) => ({ $type: "color", $value: "#000000", ...(description ? { $description: description } : {}) });
  const contexts = {
    light: { "colors.canvas": token("The page background."), "colors.surface": token("Subtle panels on the canvas."), "rounded.md": token(), "colors.on-canvas": token("Body text."), "motion.duration.quick": token() },
    dark: { "colors.canvas": token("The page background."), "colors.surface": token("Subtle panels on the canvas."), "rounded.md": token(), "colors.on-canvas": token("Body text, light on dark."), "motion.duration.quick": token() },
  };
  const result = compareDefinitions(documentDefinitions(markdown, ids), contexts, { palette: "palette", roles: "colors" });

  it("says, for each definition the document restates, whether the token says the same", () => {
    assert.deepEqual(result.document.map(({ id, status }) => [id, status]), [["colors.canvas", "same"], ["colors.surface", "differs"], ["rounded.md", "token-has-none"], ["motion.duration.quick", "token-has-none"]]);
    assert.deepEqual(result.document[1].token, ["Subtle panels on the canvas."]);
  });

  it("names the tokens whose definition differs between contexts, and the roles with none", () => {
    assert.deepEqual(result.acrossContexts, ["colors.on-canvas"]);
    assert.deepEqual(result.undefined, []);
    const bare = { light: { "colors.link": token() }, dark: { "colors.link": token() } };
    assert.deepEqual(compareDefinitions([], bare, { palette: "palette", roles: "colors" }).undefined, ["colors.link"]);
  });

  it("renders what the fix batch has to settle", () => {
    const text = renderDefinitions(result, "DESIGN.md");
    assert.match(text, /^definitions: DESIGN\.md restates 4 token definitions: 1 as the token says, 1 differently, 2 the token does not have\./);
    assert.match(text, /colors\.surface \(line 10\)\n {4}token: {4}"Subtle panels on the canvas\."\n {4}document: "Panels and cards on the `colors\.canvas`: job cards\."/);
    assert.match(text, /The same: the document's row goes\. colors\.canvas/);
    assert.match(text, /Differs between contexts: one text for every context\. colors\.on-canvas/);
    assert.doesNotMatch(text, /No definition anywhere/);
  });
});

describe("normalized", () => {
  it("drops backticks and collapses whitespace", () => {
    assert.equal(normalized("  On `colors.canvas`,\n  always. "), "On colors.canvas, always.");
  });
});
