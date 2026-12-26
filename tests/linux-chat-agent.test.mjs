import test from "node:test";
import assert from "node:assert/strict";
import {
  LINUX_TOOL_NAMES,
  LINUX_ACTION_INSTRUCTIONS,
  normalizeSafeRelPath,
  parseLinuxStructuredActions,
} from "../src/lib/linux-actions.ts";
import { runLinuxChatAgent } from "../src/lib/linux-chat-agent.ts";

test("linux-actions parses valid <orivelo_action> blocks and blocks unsafe paths", () => {
  assert.equal(LINUX_TOOL_NAMES.includes("write_file"), true);
  assert.equal(LINUX_TOOL_NAMES.includes("exec"), true);
  assert.equal(normalizeSafeRelPath("index.html"), "index.html");
  assert.equal(normalizeSafeRelPath("../etc/passwd"), null);
  assert.equal(normalizeSafeRelPath(".env.local"), null);
  assert.doesNotMatch(LINUX_ACTION_INSTRUCTIONS, /daytona/i);

  const parsed = parseLinuxStructuredActions(`
Creating app.
<orivelo_action>{"tool":"write_file","input":{"path":"index.html","content":"<h1>Hi</h1>"}}</orivelo_action>
<orivelo_action>{"tool":"write_file","input":{"path":".env","content":"SECRET=1"}}</orivelo_action>
<orivelo_action>{"tool":"exec","input":{"cmd":"ls -la /workspace"}}</orivelo_action>
`);
  assert.equal(parsed.actions.length, 2);
  assert.equal(parsed.actions[0].tool, "write_file");
  assert.equal(parsed.actions[1].tool, "exec");
  assert.equal(parsed.actions[1].input.command, "ls -la /workspace");
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0], /Unsafe or invalid workspace path/);
});

test("runLinuxChatAgent drives file write, patch, exec, and preview against Orivelo Linux runtime", async () => {
  const files = new Map();
  const execCalls = [];
  const fakeRuntime = {
    getSnapshot: () => ({
      state: "ready",
      storageBackend: "opfs",
      metrics: { allocatedMemoryMb: 64 },
      error: null,
    }),
    start: async () => ({ ok: true }),
    syncFilesToGuest: async (entries) => {
      const synced = [];
      for (const e of entries) {
        files.set(e.path, e.content);
        synced.push(e.path);
      }
      return { ok: true, synced, skipped: [] };
    },
    readFileFromGuest: async (p) =>
      files.has(p) ? { ok: true, content: files.get(p) } : { ok: false, error: "not found" },
    exec: async (cmd) => {
      execCalls.push(cmd);
      return {
        ok: true,
        exitCode: 0,
        stdout: "index.html\n",
        stderr: "",
        durationMs: 12,
        cwd: "/workspace",
        interrupted: false,
        timedOut: false,
        truncated: false,
      };
    },
  };

  let turn = 0;
  const fakeFetch = async (url, init) => {
    assert.equal(url, "/api/runtime");
    const body = JSON.parse(init.body);
    assert.equal(body.runtimeTarget, "linux");
    turn++;
    if (turn === 1) {
      return new Response(
        JSON.stringify({
          ok: true,
          modelUsed: "test-model",
          text: "Writing index.html",
          toolCalls: [
            {
              id: "c1",
              type: "function",
              function: {
                name: "write_file",
                arguments: JSON.stringify({ path: "index.html", content: "<h1>Hello</h1>" }),
              },
            },
            {
              id: "c2",
              type: "function",
              function: {
                name: "patch_file",
                arguments: JSON.stringify({ path: "index.html", before: "Hello", after: "Orivelo" }),
              },
            },
            {
              id: "c3",
              type: "function",
              function: {
                name: "exec",
                arguments: JSON.stringify({ command: "ls /workspace" }),
              },
            },
            {
              id: "c4",
              type: "function",
              function: {
                name: "preview_url",
                arguments: JSON.stringify({ port: 3000 }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({ ok: true, modelUsed: "test-model", text: "Done.", toolCalls: [] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const progressStages = [];
  const res = await runLinuxChatAgent({
    userId: "u1",
    conversationId: "conv1",
    sessionId: "00000000-0000-4000-8000-000000000001",
    prompt: "Build a hello page",
    signal: new AbortController().signal,
    onProgress: (p) => progressStages.push(p.stage),
    fetchImpl: fakeFetch,
    runtimeOverride: fakeRuntime,
  });

  assert.equal(files.get("index.html"), "<h1>Orivelo</h1>");
  assert.deepEqual(execCalls, ["ls /workspace"]);
  assert.equal(res.commandsExecuted, 1);
  assert.equal(res.previewUrl, null);
  assert.ok(res.artifacts.some((a) => a.kind === "files"));
  assert.ok(res.artifacts.some((a) => a.kind === "preview" && a.status === "ready"));
  assert.ok(res.artifacts.some((a) => a.kind === "terminal"));
  assert.ok(progressStages.includes("Orivelo Linux ready"));
});
