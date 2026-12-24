import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { isValidE2BPreviewUrl } from "../src/lib/cloud-runtime/types.ts";
import { parseCloudStructuredActions } from "../src/lib/cloud-runtime/structured-actions.ts";
import { runCloudChatAgent } from "../src/lib/cloud-runtime/chat-agent.ts";
import {
  _resetMemoryCloudPersistenceForTests,
  acquireSandboxSlot,
  transitionSandboxState,
} from "../src/server/cloud-runtime/persistence.ts";

test("parseCloudStructuredActions validates E2B tools and rejects unsafe input", () => {
  const raw = [
    "Creating workspace now.",
    '<orivelo_action>{"tool":"create_workspace","input":{"template":"base"}}</orivelo_action>',
    '<orivelo_action>{"tool":"write_file","input":{"path":"src/App.jsx","content":"export default () => null;"}}</orivelo_action>',
    '<orivelo_action>{"tool":"write_file","input":{"path":"../etc/passwd","content":"nope"}}</orivelo_action>',
    '<orivelo_action>{"tool":"unknown_tool","input":{}}</orivelo_action>',
    "<orivelo_action>{bad json</orivelo_action>",
  ].join("\n");

  const parsed = parseCloudStructuredActions(raw, 0);
  assert.equal(parsed.actions.length, 2);
  assert.equal(parsed.actions[0].tool, "create_workspace");
  assert.equal(parsed.actions[1].tool, "write_file");
  assert.equal(parsed.errors.length, 3);
  assert.match(parsed.errors[0], /failed validation/i);
  assert.match(parsed.errors[1], /unsupported cloud tool/i);
  assert.match(parsed.errors[2], /invalid JSON/i);
});

test("isValidE2BPreviewUrl strictly enforces HTTPS E2B origins", () => {
  assert.equal(isValidE2BPreviewUrl("https://5173-sbxabc123.e2b.app"), true);
  assert.equal(isValidE2BPreviewUrl("https://3000-my-box.e2b.dev/todo"), true);
  assert.equal(isValidE2BPreviewUrl("http://5173-sbxabc123.e2b.app"), false);
  assert.equal(isValidE2BPreviewUrl("javascript:alert(1)"), false);
  assert.equal(isValidE2BPreviewUrl("https://evil.example.com"), false);
  assert.equal(isValidE2BPreviewUrl("https://user:pass@5173-sbx.e2b.app"), false);
  assert.equal(isValidE2BPreviewUrl("https://5173-sbx.e2b.app.evil.com"), false);
  assert.equal(isValidE2BPreviewUrl(null), false);
});

function createMockRuntimeEnv(modelTurns) {
  let turnIdx = 0;
  const toolCalls = [];
  const sentMessages = [];

  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.runtimeTarget, "cloud");
    sentMessages.push(body.messages);
    const turn = modelTurns[Math.min(turnIdx, modelTurns.length - 1)];
    turnIdx += 1;
    return new Response(JSON.stringify({ ok: true, modelUsed: "kado-mock", ...turn }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  return { fetchImpl, toolCalls, sentMessages };
}

test("runCloudChatAgent runs full mocked React todo workflow and attaches artifacts", async () => {
  const { fetchImpl, toolCalls } = createMockRuntimeEnv([
    {
      text: "Creating Vite + React project files.",
      toolCalls: [
        {
          id: "c1",
          type: "function",
          function: {
            name: "write_file",
            arguments: JSON.stringify({
              path: "package.json",
              content: JSON.stringify({
                name: "react-todo",
                scripts: { dev: "vite", build: "vite build", test: "node --test" },
                dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
                devDependencies: { vite: "^6.0.0" },
              }),
            }),
          },
        },
        {
          id: "c2",
          type: "function",
          function: {
            name: "write_file",
            arguments: JSON.stringify({
              path: "src/App.jsx",
              content: "export default function App() { return <h1>Todo</h1>; }",
            }),
          },
        },
      ],
    },
    {
      text: "Installing dependencies and building.",
      toolCalls: [
        {
          id: "c3",
          type: "function",
          function: {
            name: "install_dependencies",
            arguments: JSON.stringify({ packageManager: "npm" }),
          },
        },
        {
          id: "c4",
          type: "function",
          function: {
            name: "execute_command",
            arguments: JSON.stringify({ command: "npm run build" }),
          },
        },
        {
          id: "c5",
          type: "function",
          function: {
            name: "execute_command",
            arguments: JSON.stringify({ command: "npm test" }),
          },
        },
        {
          id: "c6",
          type: "function",
          function: {
            name: "start_dev_server",
            arguments: JSON.stringify({ port: 5173 }),
          },
        },
      ],
    },
    {
      text: "Your React to-do app is built, tested, and running in the live preview.",
      toolCalls: [],
    },
  ]);

  const invokeTool = async (_userId, _projectId, tool, input) => {
    toolCalls.push({ tool, input });
    if (tool === "create_workspace") {
      return {
        ok: true,
        state: "ready",
        durationMs: 120,
        operationId: "op1",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: { record: { sandboxId: "sbx_todo_1234", state: "ready" }, created: true },
      };
    }
    if (tool === "install_dependencies") {
      return {
        ok: true,
        state: "ready",
        durationMs: 2500,
        operationId: "op2",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: {
          skipped: false,
          output: {
            command: "npm install",
            cwd: "/home/user/workspace",
            stdout: "added 42 packages",
            stderr: "",
            exitCode: 0,
            durationMs: 2400,
            timedOut: false,
            cancelled: false,
            truncated: false,
          },
        },
      };
    }
    if (tool === "execute_command") {
      return {
        ok: true,
        state: "ready",
        durationMs: 800,
        operationId: "op3",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: {
          command: input.command,
          cwd: "/home/user/workspace",
          stdout: input.command.includes("build") ? "dist/assets/index.js built" : "tests 1 pass 1",
          stderr: "",
          exitCode: 0,
          durationMs: 750,
          timedOut: false,
          cancelled: false,
          truncated: false,
        },
      };
    }
    if (tool === "start_dev_server") {
      return {
        ok: true,
        state: "preview_running",
        durationMs: 1100,
        operationId: "op4",
        tool,
        statusLabel: "Preview Ready",
        data: {
          ready: true,
          statusCode: 200,
          previewUrl: "https://5173-sbxtodo1234.e2b.app",
          config: { port: 5173, framework: "vite" },
        },
      };
    }
    if (tool === "create_checkpoint") {
      return {
        ok: true,
        state: "ready",
        durationMs: 150,
        operationId: "op5",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: { checkpointId: "chk_todo_1" },
      };
    }
    return {
      ok: true,
      state: "ready",
      durationMs: 40,
      operationId: "op_w",
      tool,
      statusLabel: "Cloud Runtime Ready",
      data: { path: input.path, size: String(input.content ?? "").length },
    };
  };

  const progressEvents = [];
  const res = await runCloudChatAgent({
    userId: "user-1",
    conversationId: "conv-todo-1",
    sessionId: "sess-1",
    prompt: "Build a React to-do list application with task creation, completion, deletion, and persistent local storage.",
    signal: new AbortController().signal,
    fetchImpl,
    invokeTool,
    onProgress: (p) => progressEvents.push(p),
  });

  assert.equal(res.sandboxId, "sbx_todo_1234");
  assert.equal(res.previewUrl, "https://5173-sbxtodo1234.e2b.app");
  assert.equal(res.commandsExecuted, 3);
  assert.deepEqual(res.changedFiles.sort(), ["package.json", "src/App.jsx"]);
  assert.equal(res.artifacts.some((a) => a.kind === "preview" && a.status === "running"), true);
  assert.equal(res.artifacts.some((a) => a.kind === "files" && a.totalFiles === 2), true);
  assert.equal(res.artifacts.some((a) => a.kind === "terminal" && a.entries.length === 3), true);
  assert.equal(res.artifacts.some((a) => a.kind === "build" && a.report.success === true), true);
  assert.equal(res.artifacts.some((a) => a.kind === "tests" && a.report.success === true), true);
  assert.equal(progressEvents.some((p) => p.stage === "Live preview ready"), true);
  assert.equal(toolCalls.some((c) => c.tool === "create_checkpoint"), true);
});

test("runCloudChatAgent prevents premature termination and recovers from build error", async () => {
  const { fetchImpl, sentMessages } = createMockRuntimeEnv([
    {
      text: "Wrote initial app.",
      toolCalls: [
        {
          id: "e1",
          type: "function",
          function: {
            name: "write_file",
            arguments: JSON.stringify({ path: "package.json", content: '{"scripts":{"build":"vite build"}}' }),
          },
        },
        {
          id: "e2",
          type: "function",
          function: {
            name: "write_file",
            arguments: JSON.stringify({ path: "src/App.jsx", content: "broken(" }),
          },
        },
      ],
    },
    // Premature stop attempt — should trigger automatic continuation!
    { text: "All done!", toolCalls: [] },
    // Continues after nudge, installs & tries build (which fails first)
    {
      text: "Installing and building.",
      toolCalls: [
        { id: "e3", type: "function", function: { name: "install_dependencies", arguments: "{}" } },
        { id: "e4", type: "function", function: { name: "execute_command", arguments: JSON.stringify({ command: "npm run build" }) } },
      ],
    },
    // Patches file and rebuilds + starts preview
    {
      text: "Fixing syntax error and starting server.",
      toolCalls: [
        { id: "e5", type: "function", function: { name: "patch_file", arguments: JSON.stringify({ path: "src/App.jsx", before: "broken(", after: "export default () => null;" }) } },
        { id: "e6", type: "function", function: { name: "execute_command", arguments: JSON.stringify({ command: "npm run build" }) } },
        { id: "e7", type: "function", function: { name: "start_dev_server", arguments: JSON.stringify({ port: 5173 }) } },
      ],
    },
    { text: "Fixed and running.", toolCalls: [] },
  ]);

  let buildAttempt = 0;
  const invokeTool = async (_u, _p, tool, input) => {
    if (tool === "create_workspace") {
      return { ok: true, state: "ready", durationMs: 10, operationId: "1", tool, statusLabel: "Cloud Runtime Ready", data: { record: { sandboxId: "sbx_fix_1234" } } };
    }
    if (tool === "execute_command" && input.command === "npm run build") {
      buildAttempt += 1;
      if (buildAttempt === 1) {
        return {
          ok: false,
          state: "ready",
          durationMs: 20,
          operationId: "b1",
          tool,
          statusLabel: "Cloud Runtime Ready",
          data: { command: "npm run build", cwd: "/home/user/workspace", stdout: "", stderr: "SyntaxError: Unexpected EOF", exitCode: 1, durationMs: 20 },
          error: { category: "command_failed", message: "SyntaxError: Unexpected EOF", retryable: false },
        };
      }
      return {
        ok: true,
        state: "ready",
        durationMs: 20,
        operationId: "b2",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: { command: "npm run build", cwd: "/home/user/workspace", stdout: "built ok", stderr: "", exitCode: 0, durationMs: 20 },
      };
    }
    if (tool === "start_dev_server") {
      return {
        ok: true,
        state: "preview_running",
        durationMs: 20,
        operationId: "s1",
        tool,
        statusLabel: "Preview Ready",
        data: { ready: true, previewUrl: "https://5173-sbxfix1234.e2b.app", config: { port: 5173 } },
      };
    }
    return { ok: true, state: "ready", durationMs: 10, operationId: "x", tool, statusLabel: "Cloud Runtime Ready", data: { checkpointId: "chk_1" } };
  };

  const res = await runCloudChatAgent({
    userId: "user-1",
    conversationId: "conv-fix-1",
    sessionId: "sess-fix-1",
    prompt: "Build React app",
    signal: new AbortController().signal,
    fetchImpl,
    invokeTool,
    onProgress: () => {},
  });

  assert.equal(buildAttempt, 2);
  assert.equal(res.previewUrl, "https://5173-sbxfix1234.e2b.app");
  // Continuation nudge message should have been appended after turn 2
  assert.equal(
    sentMessages.some((msgs) => msgs.some((m) => m.content.includes("Do not stop yet."))),
    true,
  );
  // Error fix step should be marked done
  const fixStep = res.timeline.find((s) => s.id === "fix");
  assert.equal(fixStep?.status, "done");
});

test("runCloudChatAgent reports honest blocker when E2B is unconfigured", async () => {
  await assert.rejects(
    () =>
      runCloudChatAgent({
        userId: "user-1",
        conversationId: "conv-unconf",
        sessionId: "sess-unconf",
        prompt: "Build React app",
        signal: new AbortController().signal,
        fetchImpl: async () => new Response("should not be called", { status: 500 }),
        invokeTool: async () => ({
          ok: false,
          state: "failed",
          durationMs: 5,
          operationId: "u1",
          tool: "create_workspace",
          statusLabel: "Runtime Error",
          error: {
            category: "unconfigured",
            message: "E2B_API_KEY is not configured.",
            retryable: false,
          },
        }),
        onProgress: () => {},
      }),
    /E2B_API_KEY/,
  );
});

test("automatic Code Studio redirection is completely disabled", () => {
  const clientAgent = fs.readFileSync("src/lib/sandbox/client-agent.ts", "utf8");
  const bridgeClient = fs.readFileSync("src/lib/sandbox/bridge-client.ts", "utf8");
  const useConvs = fs.readFileSync("src/components/workspace/use-conversations.ts", "utf8");
  const chatAgent = fs.readFileSync("src/lib/cloud-runtime/chat-agent.ts", "utf8");

  assert.equal(clientAgent.includes("options.onOpenStudio?.()"), false);
  assert.equal(bridgeClient.includes("options.onOpenStudio?.()"), false);
  assert.equal(useConvs.includes("runClientSandboxAgent"), false);
  assert.equal(useConvs.includes("runCloudChatAgent"), true);
  assert.equal(chatAgent.includes("onOpenStudio"), false);
});

test("hardened Supabase migration enforces service_role RPCs, advisory locks, stale expiry & artifacts RLS", () => {
  const sql = fs.readFileSync("supabase/migrations/20261224020000_cloud_runtime.sql", "utf8");

  // Privileged RPCs must be revoked from authenticated and granted only to service_role
  assert.match(sql, /revoke all on function public\.cloud_sandbox_acquire\(.*\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.cloud_sandbox_acquire\(.*\) to service_role;/i);
  assert.match(sql, /revoke all on function public\.cloud_sandbox_transition\(.*\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.cloud_sandbox_transition\(.*\) to service_role;/i);
  assert.match(sql, /revoke all on function public\.cloud_usage_check_and_record\(.*\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.cloud_usage_check_and_record\(.*\) to service_role;/i);

  // Per-user advisory lock prevents concurrent budget bypass
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended\('orivelo:cloud_usage:'/i);

  // Stale provisioning reservations are expired before counting capacity
  assert.match(sql, /interval '5 minutes'/i);

  // Strict sandbox_id / domain / preview_url format validation
  assert.match(sql, /Invalid sandbox domain/i);
  assert.match(sql, /Invalid preview URL origin/i);

  // Hard SQL ceilings
  assert.match(sql, /least\(greatest\(1, coalesce\(p_max_global/i);
  assert.match(sql, /least\(greatest\(1, coalesce\(p_daily_limit_seconds/i);

  // Durable chat artifacts table with RLS
  assert.match(sql, /create table if not exists public\.cloud_artifacts/i);
  assert.match(sql, /alter table public\.cloud_artifacts enable row level security;/i);
  assert.match(sql, /revoke all on public\.cloud_artifacts from public, anon;/i);
});

test("memory persistence expires stale reservations and blocks forged preview URLs", async () => {
  _resetMemoryCloudPersistenceForTests();

  const first = await acquireSandboxSlot(null, {
    userId: "u1",
    projectId: "p1",
    templateId: "base",
    maxGlobal: 1,
    maxPerUser: 1,
  });
  assert.equal(first.acquired, true);

  // Forged preview URL must be ignored
  await transitionSandboxState(null, {
    userId: "u1",
    projectId: "p1",
    state: "preview_running",
    previewUrl: "https://evil.example.com/phish",
  });

  // Expired sandbox frees slot for another acquisition
  await transitionSandboxState(null, {
    userId: "u1",
    projectId: "p1",
    state: "ready",
    expiresAt: Date.now() - 1000,
  });

  const second = await acquireSandboxSlot(null, {
    userId: "u2",
    projectId: "p2",
    templateId: "base",
    maxGlobal: 1,
    maxPerUser: 1,
  });
  assert.equal(second.acquired, true);
});

test("Phase 6.1.2: parseCloudStructuredActions normalizes patch_file/write_file/execute_command aliases and ./ paths", () => {
  const raw = [
    '<orivelo_action>{"tool":"write_file","input":{"path":"./src/App.jsx","code":"export default () => <h1>Hi</h1>;"}}</orivelo_action>',
    '<orivelo_action>{"tool":"patch_file","input":{"path":"./src/index.css","search":"body {}","content":"body { margin: 0; }"}}</orivelo_action>',
    '<orivelo_action>{"tool":"execute_command","input":{"cmd":"npm run build"}}</orivelo_action>',
  ].join("\n");

  const parsed = parseCloudStructuredActions(raw, 1);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.actions.length, 3);
  assert.deepEqual(parsed.actions[0].input, {
    path: "src/App.jsx",
    content: "export default () => <h1>Hi</h1>;",
    encoding: "utf8",
  });
  assert.deepEqual(parsed.actions[1].input, {
    path: "src/index.css",
    before: "body {}",
    after: "body { margin: 0; }",
  });
  assert.equal(parsed.actions[2].input.command, "npm run build");
});

test("Phase 6.1.2: eliminates legacy browser-only TaskPanel from Agent chat and fixes false 0-script completion", () => {
  const chatWs = fs.readFileSync("src/components/workspace/chat-workspace.tsx", "utf8");
  const studioTask = fs.readFileSync("src/lib/studio-task.ts", "utf8");
  const runtimeRoute = fs.readFileSync("src/app/api/runtime/route.ts", "utf8");

  assert.equal(chatWs.includes("<TaskPanel"), false);
  assert.match(studioTask, /if \(task\.step === 0\)/);
  assert.match(studioTask, /task\.state = "failed"/);
  assert.match(runtimeRoute, /input\.runtimeTarget !== "browser"/);
});

test("Phase 6.1.2: runCloudChatAgent refuses completion when package.json exists without successful build", async () => {
  const { fetchImpl } = createMockRuntimeEnv([
    {
      text: "Wrote package.json.",
      toolCalls: [
        {
          id: "nb1",
          type: "function",
          function: {
            name: "write_file",
            arguments: JSON.stringify({
              path: "package.json",
              content: JSON.stringify({ scripts: { build: "vite build" } }),
            }),
          },
        },
        {
          id: "nb2",
          type: "function",
          function: {
            name: "install_dependencies",
            arguments: "{}",
          },
        },
      ],
    },
    { text: "Done without running build.", toolCalls: [] },
  ]);

  const invokeTool = async (_u, _p, tool, input) => {
    if (tool === "create_workspace") {
      return {
        ok: true,
        state: "ready",
        durationMs: 10,
        operationId: "1",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: { record: { sandboxId: "sbx_nb_1234" } },
      };
    }
    return {
      ok: true,
      state: "ready",
      durationMs: 10,
      operationId: "2",
      tool,
      statusLabel: "Cloud Runtime Ready",
      data: { path: input.path, skipped: true },
    };
  };

  await assert.rejects(
    () =>
      runCloudChatAgent({
        userId: "user-1",
        conversationId: "conv-nb",
        sessionId: "sess-nb",
        prompt: "Build React app",
        signal: new AbortController().signal,
        maxIterations: 4,
        fetchImpl,
        invokeTool,
        onProgress: () => {},
      }),
    /npm run build|Refusing to report success/i,
  );
});

test("invokeCloudRuntimeTool handles non-JSON HTML and Problem error payloads safely", async () => {
  const { invokeCloudRuntimeTool } = await import("../src/lib/cloud-runtime/client.ts");
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response("<html>502 Bad Gateway</html>", { status: 502 });
    const htmlRes = await invokeCloudRuntimeTool("u1", "proj_1", "list_files", {});
    assert.equal(htmlRes.ok, false);
    assert.match(htmlRes.error?.message ?? "", /HTTP 502/);

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: "Sign in with a verified email." }), { status: 401 });
    const authRes = await invokeCloudRuntimeTool("u1", "proj_1", "list_files", {});
    assert.equal(authRes.ok, false);
    assert.equal(authRes.error?.category, "auth_failed");
    assert.match(authRes.error?.message ?? "", /verified email/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("runCloudChatAgent counts non-build test failures toward maxErrorRetries and reads uncached patched files", async () => {
  let turns = 0;
  const fetchImpl = async () => {
    turns++;
    if (turns === 1) {
      return new Response(
        JSON.stringify({
          ok: true,
          toolCalls: [
            {
              id: "p1",
              type: "function",
              function: {
                name: "patch_file",
                arguments: JSON.stringify({
                  path: "existing.js",
                  before: "a=1",
                  after: "a=2",
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        toolCalls: [
          {
            id: `t_${turns}`,
            type: "function",
            function: {
              name: "execute_command",
              arguments: JSON.stringify({ command: "npm test" }),
            },
          },
        ],
      }),
      { status: 200 },
    );
  };

  let readCalledForExisting = false;
  const invokeTool = async (_u, _p, tool, input) => {
    if (tool === "create_workspace") {
      return {
        ok: true,
        state: "ready",
        durationMs: 5,
        operationId: "1",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: { record: { sandboxId: "sbx_retry_1" } },
      };
    }
    if (tool === "read_file" && input.path === "existing.js") {
      readCalledForExisting = true;
      return {
        ok: true,
        state: "ready",
        durationMs: 5,
        operationId: "2",
        tool,
        statusLabel: "Cloud Runtime Ready",
        data: { path: "existing.js", content: "const a=2;\n" },
      };
    }
    if (tool === "execute_command") {
      return {
        ok: false,
        state: "ready",
        durationMs: 10,
        operationId: "3",
        tool,
        statusLabel: "Runtime Error",
        data: { exitCode: 1, stdout: "", stderr: "test failed", durationMs: 10, command: "npm test", cwd: "/home/user/workspace" },
        error: { category: "internal", message: "test failed", retryable: false },
      };
    }
    return {
      ok: true,
      state: "ready",
      durationMs: 5,
      operationId: "4",
      tool,
      statusLabel: "Cloud Runtime Ready",
      data: { path: input.path },
    };
  };

  await assert.rejects(
    () =>
      runCloudChatAgent({
        userId: "user-1",
        conversationId: "conv-retry-nb",
        sessionId: "sess-retry-nb",
        prompt: "Fix tests",
        signal: new AbortController().signal,
        maxErrorRetries: 2,
        maxIterations: 10,
        fetchImpl,
        invokeTool,
        onProgress: () => {},
      }),
    /stopped after 2 recovery attempts/i,
  );
  assert.equal(readCalledForExisting, true);
});
