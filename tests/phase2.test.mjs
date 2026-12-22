import test from "node:test";
import assert from "node:assert/strict";
import { evaluateScript } from "../src/lib/quick.ts";
import { unpack, validTree } from "../src/lib/archive.ts";
import {
  createProject,
  buildZipBlob,
  normalizePath,
} from "../src/lib/dev-workspace.ts";
import { inspect, diagnose } from "../src/lib/cortex.ts";
import { codingRoute, providerCapabilities } from "../src/server/providers.ts";
import { preview } from "../src/lib/preview.ts";
import { repair, applyReviewed } from "../src/lib/changes.ts";
import { interrupted } from "../src/lib/studio-task.ts";
const js = (code) => evaluateScript(code, "test.js", "input", () => {});
test("real QuickJS streams, isolation, exit and deadline", async () => {
  const r = await js(
    "console.log(stdin,typeof process,typeof fetch,typeof document,typeof require,typeof WebAssembly); console.error('warn')",
  );
  assert.equal(
    r.stdout,
    "input undefined undefined undefined undefined undefined\n",
  );
  assert.equal(r.stderr, "warn\n");
  assert.equal(r.exitCode, 0);
  assert.equal((await js("throw Error('failed')")).exitCode, 1);
  assert.equal((await js("while(true){}")).exitCode, 1);
  assert.ok((await js("console.log('x'.repeat(80000))")).truncated);
});
test("archive limits, paths, executable types, symlinks, checksums", async () => {
  const files = createProject("app", "web").files;
  assert.deepEqual(
    (await unpack(buildZipBlob(files))).map((f) => f.content),
    files.map((f) => f.content),
  );
  for (const path of [
    "/a.js",
    "../a.js",
    "a/../b.js",
    "a.exe",
    "C:/a.js",
    "a/".repeat(17) + "a.js",
    ".env.js",
  ])
    await assert.rejects(unpack(buildZipBlob([{ path, content: "x" }])));
  assert.equal(normalizePath("//evil.js"), null);
  assert.equal(validTree(["src", "src/app.js"]), false);
  const blob = buildZipBlob([{ path: "a.js", content: "1" }]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  bytes[35] ^= 1;
  await assert.rejects(unpack(new Blob([bytes])));
  bytes[35] ^= 1;
  bytes[36 + 41] = 0xa0;
  await assert.rejects(unpack(new Blob([bytes])));
  await assert.rejects(
    unpack(buildZipBlob([{ path: "a.js", content: "x".repeat(262145) }])),
  );
  await assert.rejects(unpack(new Blob([new Uint8Array(2097153)])));
});
test("sandboxed preview strips active markup and external navigation", () => {
  const p = preview([
    {
      path: "index.html",
      content:
        '<meta http-equiv=refresh content="0;url=/api"><iframe src="/api"></iframe><script>fetch("/api")</script><a href="/api" onclick=x>safe</a>',
    },
  ]);
  assert.doesNotMatch(p.html, /href|onclick|iframe|script|refresh|\/api/);
  assert.match(p.html, /default-src 'none'/);
  assert.match(p.code, /fetch/);
});
test("reviewed fixes protect revisions, restore prior snapshot and rerun", async () => {
  const p = createProject("demo", "web");
  const f = p.files.find((f) => f.path === "app.js");
  f.content = 'consol.log("ok")';
  const failure = await js(f.content);
  assert.equal(diagnose(failure.stderr).kind, "missing dependency or binding");
  const edit = {
    tool: "write",
    path: f.path,
    before: f.content,
    content: repair(f.path, f.content, failure.stderr),
  };
  const next = applyReviewed(p, edit);
  assert.equal(
    next.checkpoints.at(-1).files.find((x) => x.path === f.path).content,
    f.content,
  );
  assert.throws(() => applyReviewed(next, edit), /Revision/);
  assert.equal((await js(edit.content)).stdout, "ok\n");
  assert.throws(() => applyReviewed(p, { ...edit, tool: "shell" }));
  assert.equal(inspect(p.files).graph["index.html"].includes("app.js"), true);
});
test("no unauthorized provider and recover interrupted tasks only", () => {
  assert.equal(codingRoute(100), null);
  assert.equal(
    codingRoute(
      100,
      providerCapabilities()
        .filter((p) => p.id === "kado")
        .map((p) => ({
          ...p,
          configured: true,
          supportsToolExecution: true,
          supportsAutonomousCoding: true,
          contextLimit: 1000,
        })),
    ),
    null,
  );
  assert.equal(interrupted({ state: "running", heartbeat: 1 }), true);
  assert.equal(interrupted({ state: "completed", heartbeat: 1 }), false);
});

test("deflate output is checked during inflation even with false metadata", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const content = "hello from orivelo ".repeat(80);
  const raw = new Uint8Array(
    await buildZipBlob([{ path: "a.js", content }]).arrayBuffer(),
  );
  const compressed = deflateRawSync(content);
  const bytes = new Uint8Array([
    ...raw.slice(0, 34),
    ...compressed,
    ...raw.slice(34 + content.length),
  ]);
  const view = new DataView(bytes.buffer),
    central = 34 + compressed.length;
  view.setUint16(8, 8, true);
  view.setUint16(central + 10, 8, true);
  view.setUint32(18, compressed.length, true);
  view.setUint32(central + 20, compressed.length, true);
  view.setUint32(bytes.length - 6, central, true);
  assert.equal((await unpack(new Blob([bytes])))[0].content, content);
  view.setUint32(central + 24, 1, true);
  await assert.rejects(unpack(new Blob([bytes])));
});
