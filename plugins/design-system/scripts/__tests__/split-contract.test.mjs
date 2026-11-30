import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assignKeys, contractTarget, sameContract, splitTexts, staleContractChecks } from "../split-contract.mjs";

describe("contractTarget", () => {
  it("names the contract file after the component, an index file after its folder", () => {
    assert.equal(contractTarget("components/ui/Button/Button.tsx"), "components/ui/Button/Button.design.yaml");
    assert.equal(contractTarget("components/Card/index.tsx"), "components/Card/Card.design.yaml");
    assert.equal(contractTarget("app/about/page.tsx"), "app/about/page.design.yaml");
    assert.equal(contractTarget("routes/about/+page.svelte"), "routes/about/+page.design.yaml");
    assert.equal(contractTarget("Root.tsx"), "Root.design.yaml");
  });
});

describe("assignKeys", () => {
  const components = ["components/Button.tsx", "components/ButtonGroup.tsx", "app/about/page.tsx", "components/Card.tsx", "legacy/Card.tsx"];

  it("moves each key to the component whose name starts it, the longest name first", () => {
    const { moves } = assignKeys(["button", "button-primary-hover", "button-group-item", "about-page"], components);
    assert.deepEqual(moves, [
      { target: "app/about/page.design.yaml", component: "app/about/page.tsx", keys: ["about-page"], exists: false },
      { target: "components/Button.design.yaml", component: "components/Button.tsx", keys: ["button", "button-primary-hover"], exists: false },
      { target: "components/ButtonGroup.design.yaml", component: "components/ButtonGroup.tsx", keys: ["button-group-item"], exists: false },
    ]);
  });

  it("keeps a key with no component, one two components take, one already stated, and one --keep names", () => {
    const { moves, stays } = assignKeys(["link", "card", "button", "about-page"], components, { keep: ["about-page"], stated: { button: "components/Button.design.yaml" } });
    assert.deepEqual(moves, []);
    assert.deepEqual(stays, [
      { key: "link", reason: "no component file's name starts it" },
      { key: "card", reason: "2 component files take card: components/Card.tsx, legacy/Card.tsx" },
      { key: "button", reason: "also stated in components/Button.design.yaml; a key is stated once, and which one holds is a person's choice" },
      { key: "about-page", reason: "kept by --keep" },
    ]);
  });

  it("joins the contract file a component already has, whatever its extension", () => {
    const { moves } = assignKeys(["button-primary"], components, { existing: ["components/Button.design.yml"] });
    assert.deepEqual(moves, [{ target: "components/Button.design.yml", component: "components/Button.tsx", keys: ["button-primary"], exists: true }]);
  });
});

const markdown = [
  "---",
  "name: App",
  "imports: ./design-system/tokens/design.resolver.json",
  "components:",
  "  link:",
  "    textColor: \"{colors.link}\"",
  "  # The main action.",
  "  button:",
  "    backgroundColor: \"{colors.primary}\"",
  "",
  "  button-hover:",
  "    backgroundColor: \"{colors.primary-hover}\"",
  "---",
  "",
  "# App",
  "",
].join("\n");

describe("splitTexts", () => {
  const moves = [{ target: "components/Button.design.yaml", component: "components/Button.tsx", keys: ["button", "button-hover"], exists: false }];

  it("moves the keys' lines as they are written, comments included, blank lines between keys dropped, and leaves the rest of the document alone", () => {
    const result = splitTexts(markdown, moves);
    assert.deepEqual(result.problems, []);
    assert.equal(result.files["components/Button.design.yaml"], ["components:", "  # The main action.", "  button:", "    backgroundColor: \"{colors.primary}\"", "  button-hover:", "    backgroundColor: \"{colors.primary-hover}\"", ""].join("\n"));
    assert.equal(result.markdown, ["---", "name: App", "imports: ./design-system/tokens/design.resolver.json", "components:", "  link:", "    textColor: \"{colors.link}\"", "---", "", "# App", ""].join("\n"));
  });

  it("takes `components:` out of the front matter when no key is left", () => {
    const all = [...moves, { target: "components/Link.design.yaml", component: "components/Link.tsx", keys: ["link"], exists: false }];
    assert.equal(splitTexts(markdown, all).markdown, ["---", "name: App", "imports: ./design-system/tokens/design.resolver.json", "---", "", "# App", ""].join("\n"));
  });

  it("adds the keys to a contract file there is, at its indent, and fills an empty one", () => {
    const joined = [{ ...moves[0], keys: ["button-hover"], exists: true }];
    const there = { "components/Button.design.yaml": "components:\n    button:\n      backgroundColor: \"{colors.primary}\"\n\n" };
    assert.equal(splitTexts(markdown, joined, there).files["components/Button.design.yaml"], "components:\n    button:\n      backgroundColor: \"{colors.primary}\"\n    button-hover:\n      backgroundColor: \"{colors.primary-hover}\"\n\n");
    const empty = { "components/Button.design.yaml": "components: {}\n" };
    assert.equal(splitTexts(markdown, joined, empty).files["components/Button.design.yaml"], "components:\n  button-hover:\n    backgroundColor: \"{colors.primary-hover}\"\n");
  });

  it("keeps the document's line endings", () => {
    const crlf = splitTexts(markdown.replaceAll("\n", "\r\n"), moves);
    assert.ok(crlf.markdown.includes("\r\n") && !/[^\r]\n/.test(crlf.markdown));
    assert.ok(crlf.files["components/Button.design.yaml"].startsWith("components:\r\n"));
  });

  it("refuses what it cannot move line by line", () => {
    assert.deepEqual(splitTexts("# No front matter\n", moves).problems, ["the rules document has no front matter"]);
    assert.match(splitTexts("---\ncomponents: { button: {} }\n---\n", moves).problems[0], /flow style/);
    assert.deepEqual(splitTexts(markdown, [{ ...moves[0], exists: true }], { "components/Button.design.yaml": "name: x\n" }).problems, ["components/Button.design.yaml: it has no `components:`"]);
  });
});

describe("sameContract", () => {
  it("compares keys and properties, not their order", () => {
    assert.ok(sameContract({ a: { x: 1 }, b: { y: 2 } }, { b: { y: 2 }, a: { x: 1 } }));
    assert.ok(!sameContract({ a: { x: 1 } }, { a: { x: 2 } }));
    assert.ok(!sameContract({ a: { x: 1 } }, { a: { x: 1 }, b: {} }));
  });
});

describe("staleContractChecks", () => {
  it("names the project's copies of the contract check that do not read contract files", () => {
    const texts = {
      "design-system/checks/check-rules-contract.mjs": "const CONTRACT_FILE = /\\.design\\.ya?ml$/;",
      ".claude/hooks/design-system/check-rules-contract.mjs": "// before 0.17.0: the front matter only",
      "design-system/checks/check-tokens.mjs": "",
    };
    assert.deepEqual(staleContractChecks(Object.keys(texts), (file) => texts[file]), [".claude/hooks/design-system/check-rules-contract.mjs"]);
  });
});
