import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  consumePendingIdeOpen,
  getLocalProjectFileSummary,
  isDestructiveCommand,
  setPendingIdeOpen,
  syncCloudFilesToLocalProject,
  syncLocalFileToCloud,
} from "../src/lib/ide/sync-bridge.ts";
import { runCloudChatAgent } from "../src/lib/cloud-runtime/chat-agent.ts";

function installMockLocalStorage() {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return () => {
    globalThis.localStorage = prev;
  };
}

test("syncCloudFilesToLocalProject syncs files with exact projectId and protects unsaved edits", () => {
  const restore = installMockLocalStorage();
  try {
    const first = syncCloudFilesToLocalProject(
      "u-sync",
      "proj_chat_1",
      "My App",
      [
        { path: "src/App.jsx", content: "export default () => <h1>v1</h1>;" },
        { path: "package.json", content: '{"name":"my-app"}' },
      ],
      { checkpointLabel: "Initial snapshot" },
    );
    assert.deepEqual(first.synced.sort(), ["package.json", "src/App.jsx"]);
    assert.equal(first.skipped.length, 0);

    const summary = getLocalProjectFileSummary("u-sync", "proj_chat_1");
    assert.equal(summary.count, 2);
    assert.equal(summary.projectName, "My App");

    // Attempt overwrite while src/App.jsx has unsaved IDE edits.
    const second = syncCloudFilesToLocalProject(
      "u-sync",
      "proj_chat_1",
      "My App",
      [
        { path: "src/App.jsx", content: "export default () => <h1>v2</h1>;" },
        { path: "README.md", content: "# My App" },
      ],
      { unsavedPaths: new Set(["src/App.jsx"]) },
    );
    assert.deepEqual(second.synced, ["README.md"]);
    assert.deepEqual(second.skipped, ["src/App.jsx"]);

    const stored = JSON.parse(globalThis.localStorage.getItem("forge:dev-projects:u-sync"));
    const appFile = stored[0].files.find((f) => f.path === "src/App.jsx");
    assert.equal(appFile.content, "export default () => <h1>v1</h1>;");
  } finally {
    restore();
  }
});

test("setPendingIdeOpen and consumePendingIdeOpen perform one-shot handoff", () => {
  const restore = installMockLocalStorage();
  try {
    setPendingIdeOpen("u-open", "proj_abc", "src/index.css");
    const got = consumePendingIdeOpen("u-open");
    assert.equal(got?.projectId, "proj_abc");
    assert.equal(got?.filePath, "src/index.css");
    assert.equal(consumePendingIdeOpen("u-open"), null);
  } finally {
    restore();
  }
});

test("syncLocalFileToCloud pushes saved edits and skips honestly when unconfigured", async () => {
  const okRes = await syncLocalFileToCloud(
    "u-cloud",
    "proj_1",
    "src/main.js",
    "console.log(1);",
    async (_u, _p, tool, input) => {
      assert.equal(tool, "write_file");
      assert.equal(input.path, "src/main.js");
      return { ok: true, state: "ready", durationMs: 5, operationId: "1", tool, statusLabel: "Cloud Runtime Ready" };
    },
  );
  assert.equal(okRes.ok, true);

  const skippedRes = await syncLocalFileToCloud(
    "u-cloud",
    "proj_1",
    "src/main.js",
    "console.log(2);",
    async () => ({
      ok: false,
      state: "idle",
      durationMs: 2,
      operationId: "2",
      tool: "write_file",
      statusLabel: "Cloud Runtime Ready",
      error: { category: "unconfigured", message: "E2B_API_KEY missing", retryable: false },
    }),
  );
  assert.equal(skippedRes.ok, false);
  assert.equal(skippedRes.skipped, true);
});

test("isDestructiveCommand flags dangerous commands and permits normal dev commands", () => {
  assert.equal(isDestructiveCommand("rm -rf /"), true);
  assert.equal(isDestructiveCommand("git reset --hard HEAD~1"), true);
  assert.equal(isDestructiveCommand("git push --force origin main"), true);
  assert.equal(isDestructiveCommand("DROP TABLE users;"), true);
  assert.equal(isDestructiveCommand("sudo apt install foo"), true);
  assert.equal(isDestructiveCommand("npm run build"), false);
  assert.equal(isDestructiveCommand("npm test"), false);
  assert.equal(isDestructiveCommand("ls -la src"), false);
});

test("runCloudChatAgent executes sequential pipeline, blocks unapproved destructive ops, and syncs to IDE", async () => {
  const restore = installMockLocalStorage();
  try {
    let turnIdx = 0;
    const executedCmds = [];
    const approvalPrompts = [];

    const turns = [
      {
        text: "Creating files and attempting destructive command.",
        toolCalls: [
          {
            id: "c1",
            type: "function",
            function: {
              name: "write_file",
              arguments: JSON.stringify({
                path: "package.json",
                content: JSON.stringify({ scripts: { build: "vite build", test: "node --test" } }),
              }),
            },
          },
          // Identical duplicate mutation in same turn — should be suppressed.
          {
            id: "c1_dup",
            type: "function",
            function: {
              name: "write_file",
              arguments: JSON.stringify({
                path: "package.json",
                content: JSON.stringify({ scripts: { build: "vite build", test: "node --test" } }),
              }),
            },
          },
          {
            id: "c_danger",
            type: "function",
            function: {
              name: "execute_command",
              arguments: JSON.stringify({ command: "rm -rf /" }),
            },
          },
          {
            id: "c_build",
            type: "function",
            function: {
              name: "execute_command",
              arguments: JSON.stringify({ command: "npm run build" }),
            },
          },
          {
            id: "c_install",
            type: "function",
            function: {
              name: "install_dependencies",
              arguments: JSON.stringify({ packageManager: "npm" }),
            },
          },
          {
            id: "c_srv",
            type: "function",
            function: {
              name: "start_dev_server",
              arguments: JSON.stringify({ port: 5173 }),
            },
          },
        ],
      },
      { text: "Built and verified.", toolCalls: [] },
    ];

    const fetchImpl = async () => {
      const turn = turns[Math.min(turnIdx++, turns.length - 1)];
      return new Response(JSON.stringify({ ok: true, modelUsed: "kado-mock", ...turn }), {
        status: 200,
      });
    };

    const invokeTool = async (_u, _p, tool, input) => {
      if (tool === "create_workspace") {
        return { ok: true, state: "ready", durationMs: 5, operationId: "1", tool, statusLabel: "Cloud Runtime Ready", data: { record: { sandboxId: "sbx_int_1" } } };
      }
      if (tool === "execute_command") {
        executedCmds.push(input.command);
        return {
          ok: true,
          state: "ready",
          durationMs: 10,
          operationId: "2",
          tool,
          statusLabel: "Cloud Runtime Ready",
          data: { command: input.command, cwd: "/home/user/workspace", stdout: "ok", stderr: "", exitCode: 0, durationMs: 10 },
        };
      }
      if (tool === "start_dev_server") {
        return {
          ok: true,
          state: "preview_running",
          durationMs: 10,
          operationId: "3",
          tool,
          statusLabel: "Preview Ready",
          data: { ready: true, previewUrl: "https://5173-sbxint1.e2b.app", config: { port: 5173 } },
        };
      }
      return { ok: true, state: "ready", durationMs: 5, operationId: "4", tool, statusLabel: "Cloud Runtime Ready", data: { checkpointId: "chk_int_1" } };
    };

    const res = await runCloudChatAgent({
      userId: "u-int",
      conversationId: "conv-int-1",
      sessionId: "sess-int-1",
      prompt: "Build a dashboard app",
      includeResearch: true,
      signal: new AbortController().signal,
      fetchImpl,
      invokeTool,
      onApprovalRequired: async (req) => {
        approvalPrompts.push(req);
        return false; // Deny destructive command!
      },
      onProgress: () => {},
    });

    assert.equal(approvalPrompts.length, 1);
    assert.equal(approvalPrompts[0].detail, "rm -rf /");
    assert.equal(executedCmds.includes("rm -rf /"), false);
    assert.equal(executedCmds.includes("npm run build"), true);

    const stepIds = res.timeline.map((s) => s.id);
    assert.ok(stepIds.includes("analyze"));
    assert.ok(stepIds.includes("plan"));
    assert.ok(stepIds.includes("research"));
    assert.ok(stepIds.includes("build"));
    assert.ok(stepIds.includes("verify"));
    assert.ok(stepIds.includes("preview"));
    assert.equal(res.timeline.find((s) => s.id === "verify")?.status, "done");

    // Verify synced into localStorage for immediate "Open in IDE" handoff.
    const syncedSummary = getLocalProjectFileSummary("u-int", res.projectId);
    assert.equal(syncedSummary.count, 1);
    assert.deepEqual(syncedSummary.paths, ["package.json"]);
  } finally {
    restore();
  }
});

test("Chat -> IDE UI wiring preserves optional Open in IDE and passes userId to AssistantWorkspace", () => {
  const layout = fs.readFileSync("src/components/workspace/layout.tsx", "utf8");
  const artifacts = fs.readFileSync("src/components/workspace/chat-artifacts.tsx", "utf8");
  const messages = fs.readFileSync("src/components/workspace/messages.tsx", "utf8");
  const ide = fs.readFileSync("src/components/workspace/ide/ide-workspace.tsx", "utf8");

  assert.match(layout, /<AssistantWorkspace[\s\S]*?userId=\{userId\}/);
  assert.match(layout, /setPendingIdeOpen\(userId, projectId, filePath\)/);
  assert.match(artifacts, /Open in IDE/);
  assert.match(messages, /onOpenIde=\{onOpenIde\}/);
  assert.match(ide, /consumePendingIdeOpen\(userId\)/);
  assert.match(ide, /syncLocalFileToCloud/);
});
