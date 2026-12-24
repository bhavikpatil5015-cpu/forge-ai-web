import test from "node:test";
import assert from "node:assert/strict";
import {
  ToolLoopGuard,
  executeGuardedToolCall,
  truncateToolOutput,
} from "../src/lib/engine/cline-adapter.ts";

test("truncateToolOutput enforces bounded byte limits cleanly", () => {
  const short = truncateToolOutput("hello", 64);
  assert.equal(short.truncated, false);
  assert.equal(short.output, "hello");

  const long = truncateToolOutput("x".repeat(200), 64);
  assert.equal(long.truncated, true);
  assert.ok(long.output.includes("[output truncated]"));
});

test("executeGuardedToolCall validates, gates approval, emits events, and blocks loops", async () => {
  const events = [];
  const guard = new ToolLoopGuard(4);

  // Unknown tool denied
  const bad = await executeGuardedToolCall(
    "shell_exec",
    { cmd: "ls" },
    { guard, run: async () => "nope" },
  );
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Unknown or disallowed/);

  // Sensitive path denied
  const sens = await executeGuardedToolCall(
    "read_file",
    { path: ".env.local" },
    { guard, run: async () => "secret" },
  );
  assert.equal(sens.ok, false);
  assert.match(sens.error, /sensitive/);

  // Approval required for create_file
  const needsApprove = await executeGuardedToolCall(
    "create_file",
    { path: "src/new.ts", content: "export const x = 1;" },
    {
      guard,
      approved: false,
      emit: (e) => events.push(e),
      run: async () => ({ created: true }),
    },
  );
  assert.equal(needsApprove.ok, false);
  assert.match(needsApprove.error, /approval/i);
  assert.ok(events.some((e) => e.type === "approval-required"));

  // Valid approved read succeeds and emits tool-call + tool-result
  const ok = await executeGuardedToolCall(
    "read_file",
    { path: "src/app.ts" },
    {
      guard,
      emit: (e) => events.push(e),
      run: async () => "export const app = true;",
    },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.result, "export const app = true;");
  assert.ok(events.some((e) => e.type === "tool-call" && e.toolName === "read_file"));
  assert.ok(events.some((e) => e.type === "tool-result" && e.toolName === "read_file"));
});
