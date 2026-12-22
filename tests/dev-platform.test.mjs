import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTree,
  buildZipBlob,
  computeDiff,
  createProject,
  diffStats,
  normalizePath,
  searchProject,
} from "../src/lib/dev-workspace.ts";
import { analyzeProject } from "../src/lib/cortex.ts";
import { getExecutionRuntimeStatus } from "../src/server/execution-runtime.ts";
import { providerCapabilities } from "../src/server/providers.ts";

test("normalizePath blocks traversal, absolute paths, and null bytes", () => {
  assert.equal(normalizePath("src/index.ts"), "src/index.ts");
  assert.equal(normalizePath("src\\app\\page.tsx"), "src/app/page.tsx");
  assert.equal(normalizePath("../secret"), null);
  assert.equal(normalizePath("src/../secret"), null);
  assert.equal(normalizePath("/etc/passwd"), "etc/passwd");
  assert.equal(normalizePath("bad\0name"), null);
  assert.equal(normalizePath(""), null);
});

test("project creation, tree building, search, diff, and ZIP export", async () => {
  const proj = createProject("Demo", "ts-api");
  assert.equal(proj.files.length, 3);
  assert.equal(proj.checkpoints.length, 1);

  const tree = buildTree(proj.files);
  assert.equal(tree[0].kind, "folder");
  assert.equal(tree[0].name, "src");

  const hits = searchProject(proj.files, "HealthResponse");
  assert.ok(hits.length >= 1);
  assert.equal(hits[0].path, "src/index.ts");

  const diff = computeDiff("a\nb\nc", "a\nB\nc\nd");
  assert.deepEqual(diffStats(diff), { added: 2, removed: 1 });

  const zip = buildZipBlob(proj.files);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  assert.equal(bytes[0], 0x50); // 'P'
  assert.equal(bytes[1], 0x4b); // 'K'
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
});

test("cortex analyzer detects dependencies, secrets, and token estimates", () => {
  const report = analyzeProject([
    {
      path: "package.json",
      content: '{"dependencies":{"zod":"4.0.0"}}',
      updatedAt: 1,
    },
    {
      path: "src/app.js",
      content: '// TODO fix\neval("1+1")\nconst k = "kado_live_1234567890";\n',
      updatedAt: 1,
    },
  ]);
  assert.ok(report.dependencies.includes("zod@4.0.0"));
  assert.ok(report.estimatedTokens > 0);
  assert.ok(report.findings.some((f) => f.severity === "high"));
  assert.ok(report.findings.some((f) => f.severity === "warn"));
  assert.ok(report.findings.some((f) => f.severity === "info"));
});

test("execution runtime honestly reports unavailable sandbox", () => {
  const status = getExecutionRuntimeStatus();
  assert.equal(status.available, false);
  assert.ok(status.capabilities.every((c) => c.supported === false));
});

test("provider registry preserves Kado restrictions", () => {
  const list = providerCapabilities();
  const kado = list.find((p) => p.id === "kado");
  assert.ok(kado);
  assert.equal(kado.supportsAutonomousCoding, false);
  assert.equal(kado.requiresSafetyIdentifier, true);
});
