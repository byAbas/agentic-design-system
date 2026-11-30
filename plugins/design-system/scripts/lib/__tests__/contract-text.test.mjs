import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { componentsBlock, contractKeys, reindent } from "../contract-text.mjs";

const front = [
  "# The rules.",
  "name: App",
  "components:",
  "  # The page itself.",
  "  page:",
  "    backgroundColor: \"{colors.surface}\"",
  "",
  "  button:",
  "    backgroundColor: '{colors.primary}'",
  "    description: |",
  "      A block scalar",
  "        keeps its shape.",
  "  \"button-hover\": { backgroundColor: \"{colors.primary-hover}\" }",
  "",
  "# Who owns it.",
  "owner: me",
];

describe("componentsBlock", () => {
  it("finds each key with its leading comments, up to the next key", () => {
    const block = componentsBlock(front);
    assert.equal(block.line, 2);
    assert.equal(block.indent, 2);
    assert.deepEqual(block.entries, [
      { key: "page", from: 3, line: 4, to: 7 },
      { key: "button", from: 7, line: 7, to: 12 },
      { key: "button-hover", from: 12, line: 12, to: 13 },
    ]);
  });

  it("ends before the blank lines and comments that belong to the next top-level key", () => {
    assert.equal(componentsBlock(front).end, 13);
  });

  it("reads a block that runs to the end of the text", () => {
    const block = componentsBlock(["components:", "    card:", "      textColor: x", ""]);
    assert.equal(block.indent, 4);
    assert.deepEqual(block.entries, [{ key: "card", from: 1, line: 1, to: 4 }]);
  });

  it("reads `components: {}` as an empty contract, and refuses any other flow style", () => {
    assert.deepEqual(componentsBlock(["components: {}"]), { found: true, line: 0, end: 1, indent: 2, entries: [], empty: true });
    assert.match(componentsBlock(["components: { card: { textColor: x } }"]).problem, /flow style/);
  });

  it("refuses a line it cannot place, and finds nothing without `components:`", () => {
    assert.match(componentsBlock(["components:", "    card:", "      textColor: x", "  - stray"]).problem, /line 4 is indented less/);
    assert.match(componentsBlock(["components:", "  card:", "  - stray"]).problem, /line 3 is not a contract key/);
    assert.deepEqual(componentsBlock(["name: App", "  components:"]), { found: false });
  });

  it("looks only inside the range it is given", () => {
    assert.deepEqual(componentsBlock(["components:", "---", "name: x"], 1, 3), { found: false });
  });
});

describe("contractKeys", () => {
  it("lists the keys in order, or null when the contract cannot be read", () => {
    assert.deepEqual(contractKeys(front.join("\n")), ["page", "button", "button-hover"]);
    assert.deepEqual(contractKeys("components: {}\n"), []);
    assert.equal(contractKeys("name: x\n"), null);
  });
});

describe("reindent", () => {
  it("shifts every line by the same amount and drops the blank lines at the end", () => {
    assert.deepEqual(reindent(["    card:", "      textColor: x", "        # deep", "", ""], 4, 2), ["  card:", "    textColor: x", "      # deep"]);
    assert.deepEqual(reindent(["card:", "  textColor: x"], 0, 2), ["  card:", "    textColor: x"]);
  });
});
