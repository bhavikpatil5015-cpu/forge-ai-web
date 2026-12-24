import test from "node:test";
import assert from "node:assert/strict";
import { SandboxFilesystem } from "../src/lib/sandbox/filesystem.ts";
import { SandboxEngine } from "../src/lib/sandbox/engine.ts";
import { buildLivePreview, preview } from "../src/lib/preview.ts";
import { globalToolBridge } from "../src/server/tool-bridge.ts";
import { runClineAgentTurn } from "../src/lib/engine/cline-runtime.ts";
import { SANDBOX_TOOL_NAMES } from "../src/lib/sandbox/types.ts";
import { classifyPrompt } from "../src/lib/route-engine.ts";
import {
  clearModelCache,
  invalidateModelInCache,
  isModelInvalidated,
  normalizeOpenRouterModels,
} from "../src/server/model-registry.ts";
import { executeWithRouteFallback } from "../src/server/route-engine.ts";
import { validateModelSelection } from "../src/lib/models.ts";
import { Problem } from "../src/server/security.ts";

test("Phase 5.4.1 — SandboxFilesystem CRUD, transactions, revisions, security & checkpoints", async () => {
  const fs = new SandboxFilesystem("user-sandbox-a");
  const init = await fs.initialize();
  assert.equal(init.backend, "memory");

  const proj = fs.createProject("Calculator App", "web");
  assert.ok(proj.id);
  assert.ok(fs.listFiles(proj.id).includes("index.html"));

  // Create, read, write, patch
  const created = fs.createFile("calc.js", "export const add = (a, b) => a + b;\n", proj.id);
  assert.equal(created.ok, true);
  assert.equal(created.action, "created");

  const read1 = fs.readFile("calc.js", proj.id);
  assert.match(read1.content, /a \+ b/);

  const patched = fs.patchFile("calc.js", "a + b", "Number(a) + Number(b)", proj.id);
  assert.equal(patched.ok, true);
  assert.equal(patched.revision, read1.revision + 1);
  assert.match(fs.readFile("calc.js", proj.id).content, /Number\(a\) \+ Number\(b\)/);

  // Rename / move
  const renamed = fs.renameOrMoveFile("calc.js", "src/calc.js", proj.id);
  assert.equal(renamed.path, "src/calc.js");
  assert.ok(fs.listFiles(proj.id).includes("src/calc.js"));
  assert.ok(!fs.listFiles(proj.id).includes("calc.js"));

  // Path traversal & sensitive-file protection
  assert.throws(() => fs.writeFile("../escape.js", "bad", proj.id), /Invalid|unsafe/i);
  assert.throws(() => fs.writeFile(".env", "SECRET=1", proj.id), /sensitive/i);

  // Unauthorized delete blocked
  assert.throws(() => fs.deleteFile("src/calc.js", proj.id, false), /Authorization/i);

  // Unsaved editor conflict protection
  fs.setUnsavedPaths(proj.id, ["src/calc.js"]);
  assert.throws(() => fs.writeFile("src/calc.js", "overwrite", proj.id), /unsaved user changes/i);
  fs.setUnsavedPaths(proj.id, []);

  // Multi-file transaction rollback on failure
  const beforeFiles = fs.listFiles(proj.id);
  const tx = fs.applyTransaction(
    [
      { type: "create", path: "ok-temp.js", content: "const x = 1;" },
      { type: "create", path: "../bad.js", content: "boom" },
    ],
    proj.id,
  );
  assert.equal(tx.ok, false);
  assert.deepEqual(fs.listFiles(proj.id), beforeFiles);

  // Checkpoints & rollback
  const cp = fs.createCheckpoint("Before delete", proj.id);
  const del = fs.deleteFile("src/calc.js", proj.id, true);
  assert.equal(del.action, "deleted");
  assert.ok(!fs.listFiles(proj.id).includes("src/calc.js"));

  const restored = fs.rollbackCheckpoint(cp.id, proj.id);
  assert.equal(restored.ok, true);
  assert.ok(fs.listFiles(proj.id).includes("src/calc.js"));

  // User isolation
  const otherFs = new SandboxFilesystem("user-sandbox-b");
  await otherFs.initialize();
  assert.equal(otherFs.listProjects().length, 0);

  fs.dispose();
  otherFs.dispose();
});

test("Phase 5.4.1 — SandboxEngine executes all 13 typed tools sequentially with idempotency", async () => {
  assert.equal(SANDBOX_TOOL_NAMES.length, 13);
  const events = [];
  const engine = new SandboxEngine({
    userId: "user-engine-test",
    onEvent: (e) => events.push(e),
  });
  await engine.initialize();
  const sessionId = crypto.randomUUID();

  const createProj = await engine.executeTool({
    callId: "c1",
    sessionId,
    tool: "create_project",
    input: { name: "Landing Page", template: "web" },
  });
  assert.equal(createProj.ok, true);
  assert.ok(createProj.projectId);

  // Idempotency: replaying same callId returns cached result without side effects
  const replay = await engine.executeTool({
    callId: "c1",
    sessionId,
    tool: "create_project",
    input: { name: "Should Not Duplicate", template: "web" },
  });
  assert.equal(replay.projectId, createProj.projectId);
  assert.equal(engine.fs.listProjects().length, 1);

  // Write valid HTML, CSS, JS
  await engine.executeTool({
    callId: "c2",
    sessionId,
    tool: "write_file",
    input: {
      path: "index.html",
      content: `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1 id="title">Hi</h1><script src="app.js"></script></body></html>`,
    },
  });
  await engine.executeTool({
    callId: "c3",
    sessionId,
    tool: "write_file",
    input: { path: "app.js", content: "document.getElementById('title').textContent = 'Ready';" },
  });

  // Search code
  const search = await engine.executeTool({
    callId: "c4",
    sessionId,
    tool: "search_code",
    input: { query: "Ready" },
  });
  assert.equal(search.ok, true);
  assert.match(search.output, /app\.js/);

  // Compile & validate clean project
  const validateOk = await engine.executeTool({
    callId: "c5",
    sessionId,
    tool: "validate_project",
    input: {},
  });
  assert.equal(validateOk.ok, true);

  // Introduce syntax error and verify genuine detection
  await engine.executeTool({
    callId: "c6",
    sessionId,
    tool: "write_file",
    input: { path: "broken.js", content: "function oops( { return 1; }" },
  });
  const validateFail = await engine.executeTool({
    callId: "c7",
    sessionId,
    tool: "validate_project",
    input: {},
  });
  assert.equal(validateFail.ok, false);
  assert.match(validateFail.output, /broken\.js/);

  // Preview project
  const prevRes = await engine.executeTool({
    callId: "c8",
    sessionId,
    tool: "preview_project",
    input: {},
  });
  assert.equal(prevRes.ok, true);
  assert.match(prevRes.output, /index\.html/);

  // Verify genuine event stream emitted
  assert.ok(events.some((e) => e.type === "sandbox_initialized"));
  assert.ok(events.some((e) => e.type === "project_created"));
  assert.ok(events.some((e) => e.type === "compile_completed"));
  assert.ok(events.some((e) => e.type === "preview_updated"));

  engine.dispose();
});

test("Phase 5.4.1 — buildLivePreview isolates origin, blocks external network, preserves scriptless preview()", () => {
  const files = [
    {
      path: "index.html",
      content: `<!doctype html>
<html>
<head>
  <title>Calc</title>
  <link rel="stylesheet" href="./styles.css" />
  <link rel="stylesheet" href="https://evil.example/a.css" />
  <script src="https://evil.example/tracker.js"></script>
</head>
<body>
  <img src="/logo.svg" alt="logo" />
  <button id="btn">Click</button>
  <div id="out">0</div>
  <script src="app.js"></script>
</body>
</html>`,
      updatedAt: 1,
    },
    {
      path: "styles.css",
      content: `body { background: #111; color: #fff; }`,
      updatedAt: 1,
    },
    {
      path: "logo.svg",
      content: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>`,
      updatedAt: 1,
    },
    {
      path: "app.js",
      content: `document.getElementById("btn").addEventListener("click", () => { document.getElementById("out").textContent = "42"; console.log("clicked"); });`,
      updatedAt: 1,
    },
  ];

  // Live interactive preview
  const live = buildLivePreview(files, { nonce: "test_nonce" });
  assert.equal(live.hasJS, true);
  assert.equal(live.missing.length, 0);
  assert.equal(live.warnings.length, 2);
  assert.match(live.html, /connect-src 'none'/);
  assert.match(live.html, /data:image\/svg\+xml/);
  assert.match(live.html, /addEventListener\("click"/);
  assert.match(live.html, /orivelo-preview/);
  assert.doesNotMatch(live.html, /evil\.example\/tracker\.js/);

  // Legacy scriptless preview() still works for backward compatibility
  const legacy = preview(files);
  assert.equal(legacy.hasJS, true);
  assert.match(legacy.html, /default-src 'none'/);
});

test("Phase 5.4.1 — ServerToolBridge enforces session auth, tool match, dedupe & cancellation", async () => {
  const sessionId = crypto.randomUUID();
  const emitted = [];
  const dispatchPromise = globalToolBridge.dispatch({
    userId: "user-1",
    sessionId,
    tool: "create_file",
    input: { path: "index.html", content: "<h1>Hello</h1>" },
    emit: (ev) => emitted.push(ev),
    timeoutMs: 5000,
  });

  assert.equal(emitted.length, 1);
  const req = emitted[0].toolRequest;
  assert.equal(req.tool, "create_file");

  // Cross-user rejected
  const wrongUser = globalToolBridge.resolveResult("user-2", {
    callId: req.callId,
    sessionId,
    tool: "create_file",
    ok: true,
    output: "spoofed",
  });
  assert.equal(wrongUser.ok, false);
  assert.equal(wrongUser.status, 403);

  // Tool name mismatch rejected
  const wrongTool = globalToolBridge.resolveResult("user-1", {
    callId: req.callId,
    sessionId,
    tool: "patch_file",
    ok: true,
    output: "mismatch",
  });
  assert.equal(wrongTool.ok, false);
  assert.equal(wrongTool.status, 400);

  // Authorized reply succeeds
  const accepted = globalToolBridge.resolveResult("user-1", {
    callId: req.callId,
    sessionId,
    tool: "create_file",
    ok: true,
    output: "Created index.html",
    changedPaths: ["index.html"],
  });
  assert.equal(accepted.ok, true);
  const res = await dispatchPromise;
  assert.equal(res.output, "Created index.html");

  // Duplicate reply ignored idempotently
  const dup = globalToolBridge.resolveResult("user-1", {
    callId: req.callId,
    sessionId,
    tool: "create_file",
    ok: true,
    output: "Created index.html",
  });
  assert.equal(dup.ok, true);
  assert.match(dup.message, /Duplicate/i);
});

test("Phase 5.4.1 — Fixture-based Cline loop creates, validates, repairs, and previews a working calculator project", async () => {
  // Explicitly a fixture-driven test (NOT live OpenRouter inference).
  const engine = new SandboxEngine({ userId: "user-fixture-cline" });
  await engine.initialize();
  const sessionId = crypto.randomUUID();
  let turn = 0;

  const fixtureModel = {
    async *stream() {
      turn += 1;
      if (turn === 1) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "t1",
          toolName: "create_project",
          input: { name: "Fixture Calc", template: "web" },
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      if (turn === 2) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "t2",
          toolName: "write_file",
          input: {
            path: "app.js",
            content: "function calc(a, b) { return a + b; // missing brace",
          },
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      if (turn === 3) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "t3",
          toolName: "validate_project",
          input: {},
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      if (turn === 4) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "t4",
          toolName: "patch_file",
          input: {
            path: "app.js",
            before: "// missing brace",
            content: "}",
          },
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      if (turn === 5) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "t5",
          toolName: "preview_project",
          input: {},
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      yield { type: "text-delta", text: "Created and validated Fixture Calc." };
      yield { type: "finish", reason: "stop" };
    },
  };

  const callTool = async (tool, input) => {
    const res = await engine.executeTool({
      callId: `${tool}_${Math.random().toString(36).slice(2, 7)}`,
      sessionId,
      tool,
      input,
    });
    return res.ok ? res.output : `ERROR: ${res.error}`;
  };

  const out = await runClineAgentTurn({
    userId: "user-fixture-cline",
    prompt: "Build a working calculator",
    model: fixtureModel,
    approvedWrites: true,
    sessionId,
    executor: {
      createProject: (name, template) => callTool("create_project", { name, template }),
      listFiles: async () => JSON.parse(await callTool("list_files", {})),
      readFile: (path) => callTool("read_file", { path }),
      createFile: (path, content) => callTool("create_file", { path, content }),
      writeFile: (path, content) => callTool("write_file", { path, content }),
      patchFile: (path, before, content) => callTool("patch_file", { path, before, content }),
      searchCode: (query) => callTool("search_code", { query }),
      compileProject: () => callTool("compile_project", {}),
      previewProject: () => callTool("preview_project", {}),
      validateProject: () => callTool("validate_project", {}),
      createCheckpoint: (label) => callTool("create_checkpoint", { label }),
      rollbackCheckpoint: (checkpointId) => callTool("rollback_checkpoint", { checkpointId }),
    },
  });

  assert.match(out.text, /Fixture Calc/);
  assert.equal(engine.compileProject().ok, true);
  assert.ok(engine.getLastPreview()?.html.includes("Fixture Calc"));
  engine.dispose();
});

test("P0 Hotfix — Route classifies calculator and app prompts as Agent while keeping chat/questions in Assistant", () => {
  const agentPrompts = [
    "Build a working calculator",
    "Build website",
    "Create an application",
    "Fix my project",
    "Add a login page",
    "Create a todo list",
    "Make a timer",
    "Build a portfolio",
    "Create a game",
  ];
  for (const prompt of agentPrompts) {
    const c = classifyPrompt({ prompt });
    assert.equal(c.pipeline, "agent", `Expected agent pipeline for: ${prompt}`);
    assert.equal(c.requiresTools, true, `Expected requiresTools for: ${prompt}`);
    assert.equal(c.suggestStudio, true, `Expected suggestStudio for: ${prompt}`);
  }

  const assistantPrompts = [
    "Hello",
    "Explain CORS",
    "What is a calculator?",
    "Solve 2x + 3 = 7",
  ];
  for (const prompt of assistantPrompts) {
    const c = classifyPrompt({ prompt });
    assert.equal(c.pipeline, "assistant", `Expected assistant pipeline for: ${prompt}`);
    assert.equal(c.requiresTools, false, `Expected requiresTools=false for: ${prompt}`);
  }
});

test("P0 Hotfix — Live OpenRouter free tool-capable models are marked coding-eligible", () => {
  const normalized = normalizeOpenRouterModels(
    [
      {
        id: "nvidia/nemotron-3.5-lightning:free",
        name: "Nemotron 3.5 Lightning (free)",
        context_length: 1000000,
        pricing: { prompt: "0", completion: "0" },
        supported_parameters: ["tools", "tool_choice", "reasoning"],
      },
      {
        id: "google/gemma-4-31b-it:free",
        name: "Gemma 4 31B IT (free)",
        context_length: 131072,
        pricing: { prompt: "0", completion: "0" },
        supported_parameters: ["tools", "tool_choice"],
      },
    ],
    true,
  );
  const avail = normalized.filter((m) => m.status === "available");
  assert.equal(avail.length, 2);
  for (const m of avail) {
    assert.equal(m.free, true);
    assert.equal(m.capabilities.tools, true);
    assert.equal(m.capabilities.coding, true);
  }
});

test("P0 Hotfix — Live catalog approves live free models, rejects stale Mistral, and auto-recovers on 404", async () => {
  clearModelCache();
  const liveCatalog = normalizeOpenRouterModels(
    [
      {
        id: "nvidia/nemotron-3.5-lightning:free",
        name: "Nemotron 3.5 Lightning (free)",
        context_length: 1000000,
        pricing: { prompt: "0", completion: "0" },
        supported_parameters: ["tools", "tool_choice"],
      },
      {
        id: "google/gemma-4-31b-it:free",
        name: "Gemma 4 31B IT (free)",
        context_length: 131072,
        pricing: { prompt: "0", completion: "0" },
        supported_parameters: ["tools", "tool_choice"],
      },
    ],
    true,
  );

  // Live model is approved when validating against live catalog
  const okLive = validateModelSelection(
    "nvidia/nemotron-3.5-lightning:free",
    true,
    liveCatalog,
  );
  assert.equal(okLive.ok, true);

  // Stale Mistral model is rejected when absent from live catalog
  const staleCheck = validateModelSelection(
    "mistralai/mistral-small-3.1-24b-instruct:free",
    true,
    liveCatalog,
  );
  assert.equal(staleCheck.ok, false);

  // Fallback recovers cleanly from 404 and invalidates the dead model
  const classification = classifyPrompt({ prompt: "Build a working calculator" });
  const staleModel = {
    ...liveCatalog[0],
    id: "mistralai/mistral-small-3.1-24b-instruct:free",
    status: "available",
  };
  let calls = 0;
  const recovered = await executeWithRouteFallback({
    initialModel: staleModel,
    classification,
    catalog: liveCatalog,
    signal: new AbortController().signal,
    freeOnly: true,
    maxFallbacks: 2,
    toolCallAttempted: true,
    run: async (model) => {
      calls += 1;
      if (model.id.includes("mistral-small")) {
        throw new Problem(
          502,
          `Selected free model (${model.id}) is no longer available on the provider.`,
        );
      }
      return { ok: true, id: model.id };
    },
  });
  assert.equal(calls, 2);
  assert.equal(recovered.fallbacksUsed, 1);
  assert.notEqual(
    recovered.modelUsed.id,
    "mistralai/mistral-small-3.1-24b-instruct:free",
  );
  assert.equal(
    isModelInvalidated("mistralai/mistral-small-3.1-24b-instruct:free"),
    true,
  );
  invalidateModelInCache("clear-check", 0);
  clearModelCache();
});
