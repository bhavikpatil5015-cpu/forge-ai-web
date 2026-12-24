import test from "node:test";
import assert from "node:assert/strict";
import {
  CLINE_LICENSE,
  CLINE_TARGET_SDK_VERSION,
  ToolLoopGuard,
  createOriveloToolRegistry,
  selectActiveAgentEngine,
} from "../src/lib/engine/cline-adapter.ts";

test("Single active engine invariant and honest Cline Worker fallback", () => {
  const disabled = selectActiveAgentEngine({
    clineEnabled: false,
    clineRuntimeReady: false,
  });
  assert.equal(disabled.active, "orivelo");
  assert.equal(disabled.status, "disabled");
  assert.equal(disabled.fallbackUsed, false);

  const unavailable = selectActiveAgentEngine({
    clineEnabled: true,
    clineRuntimeReady: false,
  });
  assert.equal(unavailable.requested, "cline");
  assert.equal(unavailable.active, "orivelo");
  assert.equal(unavailable.fallbackUsed, true);
  assert.equal(unavailable.status, "unavailable");
  assert.match(unavailable.reason, /14\.56 MB/);

  const active = selectActiveAgentEngine({
    clineEnabled: true,
    clineRuntimeReady: true,
  });
  assert.equal(active.active, "cline");
  assert.equal(active.status, "active");
  assert.equal(active.sdkVersion, CLINE_TARGET_SDK_VERSION);
  assert.equal(CLINE_LICENSE, "Apache-2.0");
});

test("ToolLoopGuard blocks duplicate tool calls and enforces bounded iterations", () => {
  const guard = new ToolLoopGuard(3);
  assert.equal(guard.check("read_file", { path: "src/app.ts" }).allow, true);
  assert.equal(guard.check("read_file", { path: "src/app.ts" }).allow, false);
  assert.equal(guard.check("search_code", { query: "cart" }).allow, true);
  // 4th call exceeds maxIterations=3
  const over = guard.check("detect_cycles", {});
  assert.equal(over.allow, false);
  assert.match(over.reason, /iteration limit/);
});

test("Cline tool registry blocks path traversal, sensitive files, and excludes shell/node", () => {
  const tools = createOriveloToolRegistry();
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("read_file"));
  assert.ok(names.includes("patch_file"));
  assert.ok(names.includes("search_code"));
  assert.ok(names.includes("run_script"));
  assert.equal(names.includes("execute_shell"), false);
  assert.equal(names.includes("install_packages"), false);

  const readTool = tools.find((t) => t.name === "read_file");
  assert.equal(readTool.validateArgs({ path: "src/index.ts" }).ok, true);
  assert.equal(readTool.validateArgs({ path: "../etc/passwd" }).ok, false);
  assert.equal(readTool.validateArgs({ path: ".env.local" }).ok, false);

  const createTool = tools.find((t) => t.name === "create_file");
  assert.equal(createTool.requiresApproval, true);
});
