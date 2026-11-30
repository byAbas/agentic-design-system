import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { classesOf, contractFilesOf, countRawColors, primitivesOf, tagsOf, frontMatterKeys, harnessLayoutOf, isRulesDocumentCandidate, listFiles, lockfileVersionOf, scanProject } from "../scan.mjs";
import { writeProjectFixture } from "./projectFixture.mjs";

describe("countRawColors", () => {
  it("counts hex values and colour functions with a literal channel", () => {
    assert.equal(countRawColors('a = "#fff"; b = "#1a2b3c80"; c = "rgb(1, 2, 3)"; d = "oklch(0.5 0.1 200)"'), 4);
  });

  it("counts what the lint reports: color() and color-mix(), and a function with the ones nested in it once", () => {
    assert.equal(countRawColors('a = "color(display-p3 1 0 0)"; b = "color-mix(in oklch, rgb(1 2 3) 50%, blue)"; c = "rgb(var(--r) 0 0)"'), 3);
  });

  it("does not count a colour built in code, digits inside ${…} included", () => {
    assert.equal(countRawColors("x = `oklch(${(l * 100).toFixed(4)}% ${c} ${h})`; y = `rgb(${r} ${g} ${b} / 0.5)`"), 1);
  });

  it("ignores ids, entities, and colour functions built from variables", () => {
    assert.equal(countRawColors('const id = "#main-nav"; const a = "#feed-section"; const e = "&#123;"; const c = `rgb(${r}, ${g}, ${b})`; x = "#abcdefg"'), 0);
  });
});

describe("frontMatterKeys", () => {
  it("lists the top-level keys, not nested ones", () => {
    assert.deepEqual(frontMatterKeys("---\nname: A\ncomponents:\n  card:\n    backgroundColor: x\n---\nbody"), ["name", "components"]);
  });

  it("is null without a closed front matter", () => {
    assert.equal(frontMatterKeys("# Title\n"), null);
    assert.equal(frontMatterKeys("---\nname: A\n"), null);
  });
});

describe("isRulesDocumentCandidate", () => {
  it("accepts names that suggest a design rules document", () => {
    for (const file of ["DESIGN.md", "docs/design-system.md", "design-tokens.mdx", "src/StyleGuide.mdx", "stories/tokens.mdx", "docs/ui/design-principles.md"]) assert.ok(isRulesDocumentCandidate(file), file);
  });

  it("refuses other documents and files that are not Markdown", () => {
    for (const file of ["README.md", "docs/getting-started.md", "design-system.ts", "notes/design.txt", "src/design-review.md", ".agents/skills/x/design-system.md", "public/topics/design-tokens.md"]) assert.ok(!isRulesDocumentCandidate(file), file);
  });
});

describe("scanProject", () => {
  let fixture;
  let scan;
  before(() => {
    fixture = writeProjectFixture();
    scan = scanProject(fixture.root);
  });
  after(() => fixture.cleanup());

  it("never walks node_modules", () => {
    assert.ok(!listFiles(fixture.root).some((file) => file.startsWith("node_modules/")));
  });

  it("reads installed versions from node_modules, not the declared range", () => {
    assert.deepEqual(scan.dependencies.tailwindcss, { declared: "^4.1.0", installed: "4.1.3" });
    assert.equal(scan.dependencies.lodash, undefined);
  });

  it("reports the lock file, its format and the declared package manager", () => {
    assert.equal(scan.packageJson.lockfile, "package-lock.json");
    assert.equal(scan.packageJson.lockfileVersion, "3");
    assert.equal(scan.packageJson.packageManager, null);
    const pinned = writeProjectFixture({ "package.json": JSON.stringify({ name: "pinned", packageManager: "pnpm@10.18.0" }) });
    try {
      assert.equal(scanProject(pinned.root).packageJson.packageManager, "pnpm@10.18.0");
    } finally {
      pinned.cleanup();
    }
  });

  it("reports the Terrazzo + Tailwind v4 profile", () => {
    assert.equal(scan.profile, "terrazzo-tailwind-v4");
  });

  it("finds token files, the resolver and the rules document's keys", () => {
    assert.deepEqual(scan.tokens.dtcgFiles, ["tokens/themes/light.tokens.json"]);
    assert.deepEqual(scan.tokens.resolvers, ["tokens/design.resolver.json"]);
    assert.deepEqual(scan.rulesDocument, { path: "DESIGN.md", frontMatterKeys: ["name", "imports", "colors", "components"] });
  });

  it("lists other files that may be the rules document, with why each was picked and its front matter keys", () => {
    assert.deepEqual(scan.rulesDocumentCandidates, [
      { path: "DESIGN.md", why: "named DESIGN.md, the design.md format's file", frontMatterKeys: ["name", "imports", "colors", "components"] },
      { path: "docs/design-system.md", why: "its name says design-system", frontMatterKeys: ["title"] },
    ]);
  });

  it("lists the peer ranges installed packages hold a listed package to", () => {
    const fixture = writeProjectFixture({
      "package.json": JSON.stringify({ name: "peers", devDependencies: { eslint: "^9.39.1", "eslint-config-next": "16.4.0" } }),
      "node_modules/eslint/package.json": JSON.stringify({ name: "eslint", version: "9.39.1" }),
      "node_modules/eslint-plugin-react/package.json": JSON.stringify({ name: "eslint-plugin-react", version: "7.37.5", peerDependencies: { eslint: "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7" } }),
      "node_modules/@next/eslint-plugin-next/package.json": JSON.stringify({ name: "@next/eslint-plugin-next", version: "16.4.0" }),
      "node_modules/@scope/eslint-thing/package.json": JSON.stringify({ name: "@scope/eslint-thing", version: "1.0.0", peerDependencies: { eslint: ">=9" } }),
    });
    try {
      assert.deepEqual(scanProject(fixture.root).dependencies.eslint.peers, [
        { package: "@scope/eslint-thing", version: "1.0.0", range: ">=9" },
        { package: "eslint-plugin-react", version: "7.37.5", range: "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7" },
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  it("counts raw colours in source, skipping tests and generated outputs", () => {
    assert.deepEqual(scan.rawColors, { total: 3, files: 1, top: [{ file: "src/components/Card.tsx", count: 3 }], exempted: [] });
    assert.deepEqual(scan.styles.generated, ["src/styles/theme.generated.css"]);
    assert.equal(scan.styles.tailwindThemeFiles.length, 2);
  });

  it("leaves the files gates.json exempts out of the count, and lists them", () => {
    const exempt = writeProjectFixture({
      "design-system/gates.json": JSON.stringify({ exempt: [{ paths: ["src/flags/**"], reason: "Flag artwork" }] }),
      "src/flags/Es.tsx": 'export const Es = () => <svg fill="#aa151b" />;\n',
    });
    try {
      const { rawColors } = scanProject(exempt.root);
      assert.equal(rawColors.files, 1);
      assert.deepEqual(rawColors.exempted, ["src/flags/Es.tsx"]);
    } finally {
      exempt.cleanup();
    }
  });

  it("keeps agent configuration, static content and earlier audits out", () => {
    assert.ok(!scan.rulesDocumentCandidates.some((candidate) => candidate.path.startsWith(".agents/") || candidate.path.startsWith("public/")));
    assert.deepEqual(scan.gates.gitHooks, [".husky/pre-commit"]);
    assert.ok(!listFiles(fixture.root).some((file) => file.startsWith("design-system/audits/")));
  });

  it("finds the existing gates", () => {
    assert.deepEqual(scan.gates.claudeSettings, [".claude/settings.json"]);
    assert.deepEqual(scan.gates.ciWorkflows, [".github/workflows/ci.yml"]);
    assert.equal(scan.gates.gatesConfig, null);
  });

  it("reports no profile without Terrazzo", () => {
    const plain = writeProjectFixture({ "package.json": JSON.stringify({ name: "plain", dependencies: { tailwindcss: "^4.1.0" } }) });
    try {
      assert.equal(scanProject(plain.root).profile, null);
    } finally {
      plain.cleanup();
    }
  });
});

describe("lockfileVersionOf", () => {
  it("reads each manager's lock file format", () => {
    assert.equal(lockfileVersionOf("package-lock.json", '{"lockfileVersion": 2}'), "2");
    assert.equal(lockfileVersionOf("pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nsettings:\n"), "9.0");
    assert.equal(lockfileVersionOf("yarn.lock", "# THIS IS AN AUTOGENERATED FILE.\n# yarn lockfile v1\n"), "yarn-v1");
    assert.equal(lockfileVersionOf("yarn.lock", '__metadata:\n  version: 8\n  cacheKey: 10c0\n'), "8");
  });

  it("is null for a lock file without a format version, or one it cannot read", () => {
    assert.equal(lockfileVersionOf("bun.lockb", "binary"), null);
    assert.equal(lockfileVersionOf("package-lock.json", "{"), null);
    assert.equal(lockfileVersionOf("package-lock.json", "{}"), null);
  });
});

describe("harnessLayoutOf", () => {
  it("tells the canonical layout from the three older ones, and a project without the plugin's harness", () => {
    assert.equal(harnessLayoutOf(["design-system/harness/run-gates.mjs", "design-system/harness/with-node.sh", ".claude/hooks/design-system/check-on-edit.mjs"]), "canonical");
    assert.equal(harnessLayoutOf(["design-system/harness/run-gates.mjs", "design-system/harness/claude/with-node.sh"]), "legacy-0.7");
    assert.equal(harnessLayoutOf([".claude/hooks/design-system/run-gates.mjs"]), "legacy-0.6");
    assert.equal(harnessLayoutOf([".claude/hooks/design-tokens/run-gates.mjs"]), "legacy-0.5");
    assert.equal(harnessLayoutOf([".claude/hooks/lintEditedFile.mjs", ".githooks/pre-commit"]), null);
  });
});

describe("contractFilesOf", () => {
  it("lists each contract file with its keys, and whether the contract check reads it", () => {
    const texts = { "src/components/Button.design.yaml": "components:\n  button:\n    backgroundColor: x\n  button-hover:\n    backgroundColor: y\n", "legacy/Card.design.yml": "colors:\n  a: b\ncomponents: {}\n" };
    assert.deepEqual(contractFilesOf(["README.md", ...Object.keys(texts)], ["src/"], (file) => texts[file]), [
      { path: "src/components/Button.design.yaml", underCode: true, keys: ["components"], components: ["button", "button-hover"] },
      { path: "legacy/Card.design.yml", underCode: false, keys: ["colors", "components"], components: [] },
    ]);
  });

  it("is part of the scan, with the code folders and the size of the rules document's own contract", () => {
    const fixture = writeProjectFixture({ "DESIGN.md": "---\nname: F\ncomponents:\n  card:\n    textColor: x\n  link:\n    textColor: y\n---\n", "src/components/Card.design.yaml": "components:\n  card-title:\n    textColor: z\n" });
    try {
      assert.deepEqual(scanProject(fixture.root).contract, {
        codeFolders: ["src", "app", "components", "pages"],
        rulesDocumentKeys: 2,
        files: [{ path: "src/components/Card.design.yaml", underCode: true, keys: ["components"], components: ["card-title"] }],
      });
    } finally {
      fixture.cleanup();
    }
  });
});

describe("tagsOf and classesOf", () => {
  it("reads each opening tag to its own `>`, braces counted, and its literal class list sorted", () => {
    const text = 'a <button onClick={() => go(1)} className="px-2 text-link">x</button> <buttonGroup> <button\n  className={"b a"}\n/>';
    assert.deepEqual(tagsOf(text, "button"), ['<button onClick={() => go(1)} className="px-2 text-link">', '<button\n  className={"b a"}\n/>']);
    assert.equal(classesOf('<button className="text-link px-2">'), "px-2 text-link");
    assert.equal(classesOf('<button className={"b a"}/>'), "a b");
    assert.equal(classesOf("<button className={cn(a)}>"), undefined);
  });
});

describe("primitivesOf", () => {
  const files = [
    { path: "src/components/ui/Button/Button.tsx", text: "<button {...p} />" },
    { path: "src/components/ui/TextInput/TextInput.tsx", text: "<Field />" },
    { path: "src/components/site/Header.tsx", text: '<button className="text-link px-2" /> <input type="hidden" name="x" /> <input />' },
    { path: "src/components/site/Footer.tsx", text: '<button className="px-2 text-link" />' },
    { path: "src/components/site/Footer.stories.tsx", text: "<button />" },
  ];

  it("infers the ui folders, names the primitives per element, and lists what is drawn by hand outside them", () => {
    const found = primitivesOf(files, undefined);
    assert.deepEqual([found.paths, found.folders, found.inferred, found.configured], [["src/components/ui/**"], ["src/components/ui"], true, null]);
    assert.deepEqual(found.elements.button, {
      drawnBy: ["Button"],
      outside: [{ file: "src/components/site/Footer.tsx", count: 1 }, { file: "src/components/site/Header.tsx", count: 1 }],
      repeated: [{ classes: "px-2 text-link", places: 2, files: ["src/components/site/Header.tsx", "src/components/site/Footer.tsx"] }],
    });
    assert.deepEqual(found.elements.input, { drawnBy: ["TextInput"], outside: [{ file: "src/components/site/Header.tsx", count: 1 }], repeated: [] });
  });

  it("reads the configured folders and elements", () => {
    const found = primitivesOf(files, { paths: ["src/components/**"], elements: ["button"] });
    assert.deepEqual([found.folders, found.inferred, Object.keys(found.elements)], [["src/components"], false, ["button"]]);
    assert.deepEqual(found.elements.button.outside, []);
  });

  it("reads a narrower glob: a component the glob leaves out is outside, and what it draws is listed", () => {
    const narrow = primitivesOf(files, { paths: ["src/components/ui/{Button}/**"] });
    assert.deepEqual([narrow.folders, narrow.elements.input.drawnBy], [["src/components/ui"], []]);
    assert.deepEqual(narrow.elements.input.outside.map((entry) => entry.file), ["src/components/site/Header.tsx"]);
  });
});
