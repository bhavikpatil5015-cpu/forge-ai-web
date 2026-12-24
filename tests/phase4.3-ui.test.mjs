import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tokenizeCode } from "../src/lib/code-highlight.ts";

test("globals.css contains zero undefined --color-surface references", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.equal(css.includes("--color-surface"), false);
  assert.ok(css.includes(".studio-explorer-backdrop"));
  assert.ok(css.includes(".agent-tools-disclosure"));
});

test("layout.tsx configures validated metadataBase and landing page reflects OpenRouter free-only", () => {
  const layout = readFileSync("src/app/layout.tsx", "utf8");
  assert.ok(layout.includes("metadataBase: resolveMetadataBase()"));
  const page =
    readFileSync("src/app/page.tsx", "utf8") +
    readFileSync("src/components/landing/landing-experience.tsx", "utf8");
  assert.ok(page.includes("OpenRouter"));
  assert.ok(page.includes("free-only"));
});

test("empty Agent workspace puts welcome and composer before collapsible development panels", () => {
  const src = readFileSync("src/components/workspace/chat-workspace.tsx", "utf8");
  const emptyBlock = src.slice(src.indexOf("if (isEmpty)"), src.indexOf("return (\n    <div className=\"chat-shell\">"));
  assert.ok(emptyBlock.indexOf("{welcome}") < emptyBlock.indexOf("agent-tools-disclosure"));
  assert.ok(emptyBlock.indexOf("{composer}") < emptyBlock.indexOf("agent-tools-disclosure"));
});

test("tokenizeCode highlights syntax safely and round-trips exact source text", () => {
  const sample = `// comment\nexport function Foo(x) { return "hi" + 42; }`;
  const tokens = tokenizeCode(sample);
  assert.equal(tokens.map((t) => t.text).join(""), sample);
  assert.ok(tokens.some((t) => t.kind === "cmt" && t.text === "// comment"));
  assert.ok(tokens.some((t) => t.kind === "kw" && t.text === "export"));
  assert.ok(tokens.some((t) => t.kind === "type" && t.text === "Foo"));
  assert.ok(tokens.some((t) => t.kind === "str" && t.text === '"hi"'));
  assert.ok(tokens.some((t) => t.kind === "num" && t.text === "42"));

  // Safe against raw HTML injection (returned as plain text tokens)
  const xss = `<script>alert("x")</script>`;
  assert.equal(tokenizeCode(xss).map((t) => t.text).join(""), xss);
});
