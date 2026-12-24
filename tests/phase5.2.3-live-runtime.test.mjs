import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  PYODIDE_CDN_BASE,
  PYODIDE_VERSION,
  disposePythonRuntime,
  executePythonInBrowser,
  isPythonBrowserRuntimeAvailable,
} from "../src/lib/engine/python-runner.ts";
import {
  UnifiedRuntimeController,
  checkStudioWriteConflict,
  frameUntrustedData,
  redactRuntimeSecrets,
} from "../src/lib/engine/unified-runtime.ts";
import { RuntimeManager } from "../src/lib/runtime-manager.ts";
import { capabilities } from "../src/lib/engine/runtime.ts";
import { preview } from "../src/lib/preview.ts";
import {
  createEventDeduplicator,
  nextReconnectDelayMs,
} from "../src/lib/sse.ts";
import {
  classifyError,
  createSelfHealState,
  markSelfHealRetest,
  recordFailureAndCheckLoop,
} from "../src/lib/engine/self-heal.ts";

const root = process.cwd();

test("Phase 5.2.3: python-runner reuses worker across runs and cleans up on abort/dispose", async () => {
  const src = fs.readFileSync(
    path.join(root, "src/lib/engine/python-runner.ts"),
    "utf8",
  );
  assert.match(src, /let sharedWorker: Worker \| null = null/);
  assert.match(src, /export function disposePythonRuntime/);
  assert.match(src, /if \(mustReset\)/);
  assert.ok(PYODIDE_CDN_BASE.includes(PYODIDE_VERSION));
  assert.equal(typeof disposePythonRuntime, "function");
  disposePythonRuntime();

  if (!isPythonBrowserRuntimeAvailable()) {
    await assert.rejects(
      () => executePythonInBrowser({ code: "print(1 + 1)" }),
      /Python WASM runtime requires a browser environment/,
    );
  }
});

test("Phase 5.2.3: RuntimeManager rejects unsupported extensions and traversal paths", async () => {
  const mgr = new RuntimeManager();
  await assert.rejects(
    () =>
      mgr.execute({
        path: "../evil.js",
        content: "console.log(1)",
        updatedAt: 0,
      }),
    /Only one bounded \.js, \.ts, or \.py script/,
  );
  await assert.rejects(
    () =>
      mgr.execute({
        path: "run.sh",
        content: "echo hi",
        updatedAt: 0,
      }),
    /Only one bounded \.js, \.ts, or \.py script/,
  );
});

test("Phase 5.2.3: runtime capabilities matrix stays honest about remote execution", () => {
  const caps = capabilities();
  const byId = new Map(caps.matrix.map((m) => [m.id, m]));
  assert.equal(byId.get("preview")?.supported, true);
  assert.equal(byId.get("node")?.supported, false);
  assert.equal(byId.get("terminal")?.supported, false);
  assert.equal(byId.get("install")?.supported, false);
  assert.equal(byId.get("build")?.supported, false);
  assert.equal(byId.get("server")?.supported, false);
});

test("Phase 5.2.3: UnifiedRuntimeController is wired into app UI and orivelo-service", () => {
  const useConv = fs.readFileSync(
    path.join(root, "src/components/workspace/use-conversations.ts"),
    "utf8",
  );
  const service = fs.readFileSync(
    path.join(root, "src/lib/orivelo-service.ts"),
    "utf8",
  );
  const mgr = fs.readFileSync(
    path.join(root, "src/lib/runtime-manager.ts"),
    "utf8",
  );

  assert.match(useConv, /UnifiedRuntimeController/);
  assert.match(useConv, /controller\.initialize\(\)/);
  assert.match(useConv, /cancelRuntimeSession/);
  assert.match(service, /createEventDeduplicator/);
  assert.match(service, /\/api\/runtime/);
  assert.match(mgr, /executePythonInBrowser/);
});

test("Phase 5.2.3: UnifiedRuntimeController lifecycle, idempotency, replay, stale detection, and checkpoint recovery", () => {
  const controller = new UnifiedRuntimeController({
    userId: "00000000-0000-4000-8000-000000000001",
    engine: "orivelo",
    staleAfterMs: 1000,
    maxReconnectAttempts: 3,
  });
  try {
    const snap = controller.initialize();
    assert.ok(snap.sessionId);
    assert.equal(snap.engine, "orivelo");

    // Duplicate idempotency claim suppressed
    assert.equal(controller.claimExecution("tool:1"), true);
    assert.equal(controller.claimExecution("tool:1"), false);

    // Start task & test secret redaction + monotonic external sequence deduplication
    const started = controller.recordEvent("task_started", {
      externalSeq: 1,
      message: "Started task",
    });
    assert.ok(started);

    const e1 = controller.recordEvent("tool_requested", {
      externalSeq: 2,
      message: "Authorization: Bearer secret_token_12345",
    });
    assert.ok(e1);
    assert.doesNotMatch(e1.message ?? "", /secret_token_12345/);
    assert.match(e1.message ?? "", /\[REDACTED\]/);

    const dup = controller.recordEvent("tool_executed", {
      externalSeq: 2,
      message: "duplicate replay",
    });
    assert.equal(dup, null);

    const e2 = controller.recordEvent("file_changed", {
      externalSeq: 3,
      message: "Created index.html",
      data: { path: "index.html" },
    });
    assert.ok(e2);

    // Replay only missed events
    const missed = controller.replaySince(snap.sessionId, 2);
    assert.equal(missed.length, 1);
    assert.equal(missed[0].message, "Created index.html");

    // Checkpoint save & recover
    const cp = controller.saveCheckpoint("After file creation", { step: 2 });
    assert.ok(cp);
    const recovered = controller.recoverFromCheckpoint(snap.sessionId, cp.id);
    assert.ok(recovered);
    assert.equal(recovered.checkpoint.id, cp.id);

    // Stale detection & bounded reconnect backoff
    const now = Date.now();
    assert.equal(controller.isSessionStale(now + 5_000), true);
    const r1 = controller.scheduleReconnect();
    const r2 = controller.scheduleReconnect();
    const r3 = controller.scheduleReconnect();
    const r4 = controller.scheduleReconnect();
    assert.equal(r1.shouldRetry, true);
    assert.equal(r2.shouldRetry, true);
    assert.equal(r3.shouldRetry, true);
    assert.equal(r4.shouldRetry, false);
    assert.ok(r1.delayMs >= 100 && r1.delayMs <= 15_000);

    // Cancel
    assert.equal(controller.cancel("User stopped"), true);
  } finally {
    controller.dispose();
  }
});

test("Phase 5.2.3: SSE deduplicator and reconnect backoff bounds", () => {
  const dedupe = createEventDeduplicator(0);
  assert.equal(dedupe.accept({ seq: 1, stage: "Plan" }), true);
  assert.equal(dedupe.accept({ seq: 1, stage: "Plan dup" }), false);
  assert.equal(dedupe.accept({ seq: 2, stage: "Build" }, "k2"), true);
  assert.equal(dedupe.accept({ seq: 3, stage: "Build dup" }, "k2"), false);
  assert.equal(dedupe.cursor, 2);

  const delay = nextReconnectDelayMs(20, { baseMs: 500, maxMs: 5000, jitterRatio: 0 });
  assert.equal(delay, 5000);
});

test("Phase 5.2.3: studio unsaved-edit conflict guard & prompt-injection framing", () => {
  const unsaved = new Set(["src/app.js"]);
  const blocked = checkStudioWriteConflict({
    path: "src/app.js",
    unsavedPaths: unsaved,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "unsaved_user_edits");

  const revBlocked = checkStudioWriteConflict({
    path: "src/util.js",
    unsavedPaths: unsaved,
    expectedRevision: "rev-1",
    currentRevision: "rev-2",
  });
  assert.equal(revBlocked.allowed, false);
  assert.equal(revBlocked.reason, "revision_conflict");

  const framed = frameUntrustedData("user.txt", "sk-or-1234567890abcdef");
  assert.match(framed, /\[UNTRUSTED_DATA:user\.txt\]/);
  assert.doesNotMatch(framed, /sk-or-1234567890abcdef/);
  assert.match(redactRuntimeSecrets("ghp_1234567890123456789012345"), /\[REDACTED_TOKEN\]/);
});

test("Phase 5.2.3: multi-file preview asset resolution and missing resource reporting", () => {
  const out = preview([
    {
      path: "index.html",
      content:
        '<!doctype html><html><head><link rel="stylesheet" href="/styles.css"></head><body><h1 id="t">Hi</h1><script src="./missing.js"></script></body></html>',
      updatedAt: 1,
    },
    {
      path: "styles.css",
      content: "h1 { color: rebeccapurple; }",
      updatedAt: 1,
    },
  ]);
  assert.match(out.html, /rebeccapurple/);
  assert.ok(out.missing.some((m) => m.includes("missing.js")));
});

test("Phase 5.2.3: self-healing engine detects real JS/TS/Python/missing-import errors with bounded retries", () => {
  const jsErr = classifyError("SyntaxError: Unexpected token '}' in app.js", "app.js");
  assert.equal(jsErr.category, "syntax");
  assert.equal(jsErr.autoRepairable, true);

  const tsErr = classifyError("error TS2322: Type 'string' is not assignable to type 'number'", "util.ts");
  assert.equal(tsErr.category, "type");

  const pyErr = classifyError("ZeroDivisionError: division by zero", "calc.py");
  assert.equal(pyErr.category, "runtime");

  const missingAsset = classifyError("Missing referenced resources: styles.css", "index.html");
  assert.equal(missingAsset.category, "missing_asset");

  const state = createSelfHealState(2);
  const first = recordFailureAndCheckLoop(state, jsErr);
  assert.equal(first.allowRepair, true);
  const repeated = recordFailureAndCheckLoop(first.next, jsErr);
  assert.equal(repeated.allowRepair, false);
  assert.match(repeated.reason ?? "", /Repeated/i);

  const recovered = markSelfHealRetest(first.next, true, true);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.verificationMode, "runtime_verified");
});
