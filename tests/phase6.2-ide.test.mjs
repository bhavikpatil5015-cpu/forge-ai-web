import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

test("Phase 6.2: obsolete Code Studio components are removed", () => {
  assert.equal(fs.existsSync(path.join(root, "src/components/workspace/code-studio.tsx")), false);
  assert.equal(fs.existsSync(path.join(root, "src/components/workspace/source-editor.tsx")), false);
});

test("Phase 6.2: workspace layout routes legacy 'studio' view to IdeWorkspace", () => {
  const layout = fs.readFileSync(path.join(root, "src/components/workspace/layout.tsx"), "utf8");
  const sidebar = fs.readFileSync(path.join(root, "src/components/workspace/sidebar.tsx"), "utf8");
  const brand = fs.readFileSync(path.join(root, "src/lib/brand.ts"), "utf8");

  assert.equal(layout.includes("CodeStudio"), false);
  assert.equal(layout.includes("IdeWorkspace"), true);
  assert.match(layout, /view === "studio"/);
  assert.match(sidebar, /studio:\s*"IDE"/);
  assert.match(brand, /studio:\s*"Orivelo IDE"/);
});

test("Phase 6.2: heavy IDE dependencies are dynamically imported without SSR", () => {
  const ide = fs.readFileSync(
    path.join(root, "src/components/workspace/ide/ide-workspace.tsx"),
    "utf8",
  );
  assert.match(ide, /dynamic\(\(\) => import\("\.\/monaco-editor"\),\s*\{[\s\S]*?ssr:\s*false/);
  assert.match(ide, /dynamic\(\(\) => import\("\.\/ide-terminal"\),\s*\{[\s\S]*?ssr:\s*false/);
  assert.match(ide, /dynamic\(\(\) => import\("\.\.\/site-preview"\),\s*\{[\s\S]*?ssr:\s*false/);
  // Must preserve existing project storage key for safe migration
  assert.equal(ide.includes("forge:dev-projects:${userId}"), true);
  // Must publish unsaved paths to protect from Agent overwrites
  assert.equal(ide.includes("setUnsavedPaths"), true);
});

test("Phase 6.2: IDE language metadata maps Monaco languages accurately", async () => {
  const { getLanguageForPath } = await import("../src/lib/ide/languages.ts");

  assert.equal(getLanguageForPath("src/app.ts").id, "typescript");
  assert.equal(getLanguageForPath("src/app.tsx").richIntelligence, true);
  assert.equal(getLanguageForPath("index.js").id, "javascript");
  assert.equal(getLanguageForPath("package.json").id, "json");
  assert.equal(getLanguageForPath("styles.css").id, "css");
  assert.equal(getLanguageForPath("index.html").id, "html");
  assert.equal(getLanguageForPath("main.py").id, "python");
  assert.equal(getLanguageForPath("main.py").richIntelligence, false);
  assert.equal(getLanguageForPath("Dockerfile").id, "dockerfile");
  assert.equal(getLanguageForPath("README.md").id, "markdown");
  assert.equal(getLanguageForPath("notes.unknown").id, "plaintext");
});

test("Phase 6.2: IDE terminal uses Orivelo Linux runtime adapter with honest fallback and never simulates execution", () => {
  const term = fs.readFileSync(
    path.join(root, "src/components/workspace/ide/ide-terminal.tsx"),
    "utf8",
  );
  const adapter = fs.readFileSync(
    path.join(root, "src/lib/ide/runtime-adapter.ts"),
    "utf8",
  );
  assert.equal(term.includes("@xterm/xterm"), true);
  assert.equal(term.includes("@xterm/addon-fit"), true);
  assert.equal(term.includes("getOrCreateLinuxRuntime"), true);
  assert.equal(term.includes("Orivelo Linux Engine"), true);
  assert.equal(term.includes("daytona"), false);
  assert.equal(adapter.includes("orivelo-linux"), true);
  assert.equal(adapter.includes("local-disabled"), true);
  assert.equal(adapter.includes("daytona"), false);
  assert.equal(adapter.includes("e2b"), false);
});

test("Phase 6.2: IDE project state keys isolate users and projects strictly", async () => {
  const { ideSettingsKey, ideProjectStateKey } = await import("../src/lib/ide/workspace-state.ts");
  assert.notEqual(ideSettingsKey("user-a"), ideSettingsKey("user-b"));
  assert.notEqual(
    ideProjectStateKey("user-a", "proj-1"),
    ideProjectStateKey("user-b", "proj-1"),
  );
  assert.notEqual(
    ideProjectStateKey("user-a", "proj-1"),
    ideProjectStateKey("user-a", "proj-2"),
  );
});

test("Phase 6.2: outline extractor parses genuine symbols from Markdown, TS, and Python", async () => {
  const { extractOutline } = await import("../src/lib/ide/outline.ts");

  const md = extractOutline("README.md", "# Orivelo AI\n\n## Features\n\n### Config\n");
  assert.equal(md.length, 3);
  assert.equal(md[0].name, "Orivelo AI");
  assert.equal(md[1].depth, 1);

  const ts = extractOutline(
    "src/app.ts",
    "export interface User { id: string }\nexport function greet() {}\nexport const VERSION = 1;\n",
  );
  assert.equal(ts.length, 3);
  assert.equal(ts[0].kind, "interface");
  assert.equal(ts[1].kind, "function");
  assert.equal(ts[2].kind, "const");

  const py = extractOutline("main.py", "class Runner:\n  def start(self):\n    pass\n");
  assert.equal(py.length, 2);
  assert.equal(py[0].kind, "class");
  assert.equal(py[1].kind, "method");
});

test("Phase 6.2: IDE retains Codespaces layout panels (activity, explorer, editor, terminal) on mobile", () => {
  const ide = fs.readFileSync(
    path.join(root, "src/components/workspace/ide/ide-workspace.tsx"),
    "utf8",
  );
  const css = fs.readFileSync(path.join(root, "src/app/ide.css"), "utf8");

  assert.equal(ide.includes("useState(true)"), true);
  assert.equal(ide.includes("Debug Console"), true);
  assert.equal(ide.includes("IdeMarkdownPreview"), true);
  assert.equal(ide.includes("[Preview]"), true);
  assert.equal(ide.includes("ide-watermark"), true);
  assert.equal(css.includes("--ide-bg: #0d1117"), true);
  assert.equal(css.includes("--ide-chrome: #010409"), true);
  assert.equal(css.includes(".ide-drag-v"), true);
  assert.equal(css.includes(".ide-drag-h"), true);
});
