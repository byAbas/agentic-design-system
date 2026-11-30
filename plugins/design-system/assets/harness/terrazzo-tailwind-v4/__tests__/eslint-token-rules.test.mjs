import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NAMED_COLORS, cssDeclarationProblem, declaredVariables, designSystemPlugin, exemptionConfigs, primitivesConfigs, primitivesDrawing, usePrimitives, hasRawColor, isColorProperty, judgeClass, namedColorAt, namedColorIn, namedColorInDeclarations, parseClass, parseThemeTokens } from "../eslint-token-rules.mjs";

const theme = parseThemeTokens(`
@theme { --color-*: initial; }
@theme {
  --color-surface: #fff;
  --color-on-surface: #111;
  --text-body-md: 1rem;
  --text-body-md--line-height: 1.5;
  --radius-md: 0.5rem;
  --shadow-raised: 0 1px 2px #0002;
}`);
const tokens = { theme, variables: new Set(["color-surface", "motion-duration-short", "palette-gray-9"]), palette: "palette" };
const verdict = (raw) => {
  const parsed = parseClass(raw);
  return judgeClass(parsed.base, tokens, parsed.modifier)?.messageId;
};

describe("parseThemeTokens", () => {
  it("registers each namespace's names and skips a reset", () => {
    assert.deepEqual([...theme.get("color")], ["surface", "on-surface"]);
    assert.deepEqual([...theme.get("text")], ["body-md", "body-md--line-height"]);
  });
});

describe("parseClass", () => {
  it("splits variants, keeps colons inside brackets, and reads the modifier", () => {
    assert.deepEqual(parseClass("dark:hover:bg-surface/50"), { raw: "dark:hover:bg-surface/50", variants: ["dark", "hover"], base: "bg-surface", modifier: "50" });
    assert.equal(parseClass("[&:hover]:text-[color:var(--color-surface)]").base, "text-[color:var(--color-surface)]");
    assert.equal(parseClass("!-mt-2").base, "mt-2");
  });
});

describe("judgeClass", () => {
  it("accepts tokens, static keywords, layout utilities and token variables", () => {
    for (const raw of ["bg-surface", "text-on-surface", "text-body-md", "rounded-md", "shadow-raised", "text-center", "border-b", "ring-2", "bg-linear-to-b", "p-4", "grid-cols-3", "duration-(--motion-duration-short)", "bg-[var(--color-surface)]", "leading-(--text-body-md--line-height)"]) {
      assert.equal(verdict(raw), undefined, raw);
    }
  });

  it("refuses unknown tokens, Tailwind defaults and bare utilities", () => {
    assert.equal(verdict("bg-red-500"), "unknownToken");
    assert.equal(verdict("text-body-md--line-height"), "unknownToken");
    assert.equal(verdict("rounded"), "bareUtility");
    assert.equal(verdict("shadow"), "bareUtility");
  });

  it("refuses arbitrary values, modifiers and the palette", () => {
    assert.equal(verdict("text-[13px]"), "arbitraryValue");
    assert.equal(verdict("bg-[#ffffff]"), "arbitraryValue");
    assert.equal(verdict("bg-surface/60"), "modifier");
    assert.equal(verdict("text-(--palette-gray-9)"), "paletteReference");
    assert.equal(verdict("bg-[var(--palette-gray-9)]"), "paletteReference");
  });
});

describe("hasRawColor", () => {
  it("finds hex values and colour functions with literal channels", () => {
    for (const text of ["#fff", "color: #1a2b3c80", "rgb(1 2 3)", "oklch(0.5 0.1 200)", "color-mix(in srgb, red 50%, blue)"]) assert.ok(hasRawColor(text), text);
  });

  it("ignores ids, entities and colours built from variables", () => {
    for (const text of ["#main", "#feed-section", "&#123;", "rgb(\u0000, \u0000, \u0000)", "var(--color-surface)"]) assert.ok(!hasRawColor(text), text);
  });

  it("reads a digit inside ${…} as code, and one outside it as a literal", () => {
    for (const text of ["oklch(${(l * 100).toFixed(4)}% ${c} ${h})", "color-mix(in srgb, ${color} ${(alpha * 100).toFixed(2)}%, transparent)", "rgb(${f({ a: 1 })} ${g} ${b})"]) assert.ok(!hasRawColor(text), text);
    for (const text of ["rgb(${r} ${g} ${b} / 0.5)", "color-mix(in srgb, ${color} 50%, transparent)"]) assert.ok(hasRawColor(text), text);
  });
});

describe("named colours", () => {
  it("knows the 148 CSS Color 4 names, and not the keywords that state no colour", () => {
    assert.equal(NAMED_COLORS.size, 148);
    for (const name of ["red", "rebeccapurple", "grey", "lightgoldenrodyellow"]) assert.ok(NAMED_COLORS.has(name), name);
    for (const keyword of ["transparent", "currentcolor", "inherit", "none"]) assert.ok(!NAMED_COLORS.has(keyword), keyword);
  });

  it("knows which properties and attributes take a colour, in camel or kebab case", () => {
    for (const name of ["color", "backgroundColor", "background", "border-top", "borderInlineStartColor", "boxShadow", "fill", "stopColor", "WebkitTextFillColor"]) assert.ok(isColorProperty(name), name);
    for (const name of ["fontFamily", "variant", "colorScheme", "className", "tone"]) assert.ok(!isColorProperty(name), name);
  });

  it("finds a named colour in a value, but not in a URL or quoted text", () => {
    assert.equal(namedColorIn("1px solid Red"), "red");
    assert.equal(namedColorIn("linear-gradient(to right, white, var(--x))"), "white");
    assert.equal(namedColorIn("url(/img/red/bg.png) no-repeat"), undefined);
    assert.equal(namedColorIn("transparent"), undefined);
  });

  it("finds a declaration that gives a colour property a name, and leaves prose and classes alone", () => {
    assert.equal(namedColorInDeclarations("display: flex; color: rebeccapurple;"), "rebeccapurple");
    assert.equal(namedColorInDeclarations("a:hover { border: 1px solid navy }"), "navy");
    for (const text of ["The red team won", "variant: red", "hover:text-red-500 md:bg-surface", "color: var(--color-on-surface)"]) assert.equal(namedColorInDeclarations(text), undefined, text);
  });

  it("reads a string by where it stands: a colour property, an element's colour attribute, or a declaration", () => {
    const literal = (value, parent) => {
      const node = { type: "Literal", value, parent };
      if (parent?.type === "Property") parent.value = node;
      return node;
    };
    const property = (key, computed = false) => ({ type: "Property", key: { type: "Identifier", name: key }, computed });
    const attribute = (name, element) => ({ type: "JSXAttribute", name: { name }, parent: { name: { type: "JSXIdentifier", name: element } } });
    assert.equal(namedColorAt(literal("red", property("backgroundColor")), "red"), "red");
    assert.equal(namedColorAt(literal("red", property("variant")), "red"), undefined);
    assert.equal(namedColorAt(literal("red", property("color", true)), "red"), undefined);
    assert.equal(namedColorAt(literal("white", attribute("fill", "path")), "white"), "white");
    assert.equal(namedColorAt(literal("red", attribute("color", "Badge")), "red"), undefined);
    assert.equal(namedColorAt(literal("color: red", undefined), "color: red"), "red");
    assert.equal(namedColorAt(literal("red", undefined), "red"), undefined);
  });
});

describe("declaredVariables", () => {
  it("lists declared custom properties, not their uses", () => {
    assert.deepEqual([...declaredVariables(":root{--a:1;--b-c: var(--a);}")], ["a", "b-c"]);
  });
});

describe("exemptionConfigs", () => {
  it("turns every rule off for an exemption that names none, and the rules that hold the named ones otherwise", () => {
    const gates = { exempt: [{ paths: ["public/flags/**"], reason: "Flag artwork" }, { paths: ["emails/**"], rules: ["tiers/no-primitive-in-code"], reason: "Email HTML" }, { paths: ["docs/**"], rules: ["docs/current"], reason: "Not code" }] };
    assert.deepEqual(exemptionConfigs(gates), [
      { name: "design-system/exempt: Flag artwork", files: ["public/flags/**"], rules: { "design-system/token-classes": "off", "design-system/no-raw-color": "off", "design-system/use-primitives": "off" } },
      { name: "design-system/exempt: Email HTML", files: ["emails/**"], rules: { "design-system/token-classes": "off" } },
    ]);
    assert.deepEqual(exemptionConfigs({}), []);
  });
});

describe("cssDeclarationProblem", () => {
  it("reports what a stylesheet states that the tokens do not know", () => {
    assert.deepEqual(cssDeclarationProblem("border", "1px solid rgb(0 0 0 / 10%)"), { messageId: "rawColor" });
    assert.deepEqual(cssDeclarationProblem("--color-brand", " #d4a017"), { messageId: "rawColor" });
    assert.deepEqual(cssDeclarationProblem("--local", " oklch(0.5 0.1 200)"), { messageId: "rawColor" });
    assert.deepEqual(cssDeclarationProblem("color", "red"), { messageId: "namedColor", data: { name: "red" } });
    assert.deepEqual(cssDeclarationProblem("--accent", " RebeccaPurple"), { messageId: "namedColor", data: { name: "rebeccapurple" } });
  });

  it("passes what reads the tokens, the keywords, and a custom property whose words only contain a colour's name", () => {
    for (const [property, value] of [["background", "var(--color-surface)"], ["color", "currentColor"], ["fill", "transparent"], ["--color-*", " initial"], ["--font", " Red Hat Display"], ["font-family", "Red Hat Display"], ["border", "1px solid var(--color-outline)"]]) {
      assert.equal(cssDeclarationProblem(property, value), undefined, `${property}: ${value}`);
    }
  });
});

describe("use-primitives", () => {
  const project = () => {
    const root = mkdtempSync(join(tmpdir(), "design-system-primitives-"));
    const files = {
      "components/ui/Button/Button.tsx": "export const Button = (p) => <button {...p} />;\n",
      "components/ui/Switch/index.tsx": 'export const Switch = () => <button role="switch" />;\n',
      "components/ui/Field/Field.tsx": "export const Field = () => (\n  <input\n    id=\"x\"\n  />\n);\n",
      "components/ui/Button/Button.stories.tsx": "export const A = () => <select />;\n",
      "components/ui/ButtonGroup/ButtonGroup.tsx": "export const ButtonGroup = () => <buttonGroup />;\n",
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return root;
  };
  const element = (name, attributes = {}) => ({ type: "JSXOpeningElement", name: { type: "JSXIdentifier", name }, attributes: Object.entries(attributes).map(([key, value]) => ({ type: "JSXAttribute", name: { name: key }, value: { type: "Literal", value } })) });
  const lint = (options, filename, nodes) => {
    const reports = [];
    const visitor = usePrimitives.create({ options: options === undefined ? [] : [options], filename, cwd: options?.cwd ?? "/", report: (report) => reports.push(report) });
    for (const node of nodes) visitor.JSXOpeningElement?.(node);
    return reports;
  };

  it("names the primitives that draw an element drawn by hand outside them", () => {
    const root = project();
    try {
      const options = { paths: ["components/ui/**"] };
      const found = [];
      const visitor = usePrimitives.create({ options: [options], filename: join(root, "components/site/Header.tsx"), cwd: root, report: (report) => found.push(report) });
      for (const node of [element("button"), element("input"), element("input", { type: "hidden" }), element("select"), element("div"), element("Button")]) visitor.JSXOpeningElement(node);
      assert.deepEqual(found.map((report) => [report.data.element, report.data.owners]), [
        ["button", "`Button`, `Switch`"],
        ["input", "`Field`"],
        ["select", "the primitive that draws it (none does yet: add one under components/ui)"],
      ]);
      const narrow = [];
      const only = usePrimitives.create({ options: [{ paths: ["components/ui/{Button,Field}/**"] }], filename: join(root, "components/site/Footer.tsx"), cwd: root, report: (report) => narrow.push(report) });
      only.JSXOpeningElement(element("button"));
      assert.equal(narrow[0].data.owners, "`Button`", "a narrower glob leaves Switch out");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("checks nothing without folders, in a test or a story, or for an element the project does not name", () => {
    assert.deepEqual(lint(undefined, "/p/components/site/Header.tsx", [element("button")]), []);
    assert.deepEqual(lint({ paths: ["components/ui/**"] }, "/p/components/site/Header.test.tsx", [element("button")]), []);
    assert.deepEqual(lint({ paths: ["components/ui/**"] }, "/p/components/site/Header.stories.tsx", [element("button")]), []);
    assert.equal(lint({ paths: ["components/ui/**"], elements: ["dialog"], cwd: "/nowhere" }, "/p/components/site/Header.tsx", [element("button"), element("dialog")]).length, 1);
  });
});

describe("primitivesDrawing", () => {
  it("lists, per element, the primitives whose code draws it, leaving tests and stories out", () => {
    const files = [
      { path: "ui/Button/Button.tsx", text: "<button" },
      { path: "ui/Dialog/index.tsx", text: "<dialog open>" },
      { path: "ui/Button/Button.test.tsx", text: "<select>" },
      { path: "ui/tokens.ts", text: "<button>" },
      { path: "ui/IconButton/IconButton.tsx", text: 'const Comp = asChild ? Slot : "button"; return <Comp />;' },
      { path: "ui/Popover/Popover.tsx", text: '<div type="button" />' },
    ];
    assert.deepEqual(primitivesDrawing(files, ["button", "dialog", "select"]), { button: ["Button", "IconButton"], dialog: ["Dialog"], select: [] });
  });
});

describe("primitivesConfigs", () => {
  it("turns the rule on with the folders, and off where the primitives are drawn", () => {
    assert.deepEqual(primitivesConfigs({ primitives: { paths: ["components/ui/**"], elements: ["button"] } }, true), [
      { name: "design-system/primitives", plugins: { "design-system": designSystemPlugin }, rules: { "design-system/use-primitives": ["error", { paths: ["components/ui/**"], elements: ["button"] }] } },
      { name: "design-system/primitives: where they are drawn", files: ["components/ui/**"], rules: { "design-system/use-primitives": "off" } },
    ]);
    assert.equal(primitivesConfigs({ primitives: { paths: ["src/ui/**"] } })[0].rules["design-system/use-primitives"][0], "warn");
    assert.deepEqual(primitivesConfigs({}), []);
  });

  it("is left out of the presets, and an exemption for tiers/components-reused turns it off", () => {
    assert.equal(designSystemPlugin.configs.strict.rules["design-system/use-primitives"], undefined);
    assert.deepEqual(exemptionConfigs({ exempt: [{ paths: ["components/dev/**"], rules: ["tiers/components-reused"], reason: "a developer playground" }] })[0].rules, { "design-system/use-primitives": "off" });
  });
});
