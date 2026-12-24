import test from "node:test";
import assert from "node:assert/strict";
import {
  CLINE_BUNDLE_AUDIT,
  ToolLoopGuard,
  executeGuardedToolCall,
  truncateToolOutput,
} from "../src/lib/engine/cline-adapter.ts";
import { orchestrate } from "../src/server/agent.ts";
import { complete, context } from "../src/server/intelligence.ts";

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

test("CLINE_BUNDLE_AUDIT records verified tarball measurements", () => {
  assert.equal(CLINE_BUNDLE_AUDIT.package, "@cline/agents");
  assert.equal(CLINE_BUNDLE_AUDIT.hasBrowserExport, true);
  assert.equal(CLINE_BUNDLE_AUDIT.hasNodeFs, false);
  assert.equal(CLINE_BUNDLE_AUDIT.hasAwsSdk, false);
  assert.ok(CLINE_BUNDLE_AUDIT.gzipBytes < 60_000);
  assert.equal(CLINE_BUNDLE_AUDIT.llmsSymbolsUsed.length, 3);
});

test("orchestrate connects internal-router for selective role & skill activation", () => {
  const simple = orchestrate(
    {
      request: "00000000-0000-4000-8000-000000000001",
      kind: "assistant",
      prompt: "Hello there",
      files: [],
      steps: [],
      approved: false,
      structured: false,
    },
    [],
  );
  assert.equal(simple.internalPlan.kind, "simple");
  assert.equal(simple.internalPlan.capabilities.length, 0);

  const bug = orchestrate(
    {
      request: "00000000-0000-4000-8000-000000000002",
      kind: "agent",
      prompt: "Fix the failing login error in src/app/auth/page.tsx",
      files: [],
      steps: [],
      approved: false,
      structured: false,
    },
    [],
  );
  assert.equal(bug.internalPlan.kind, "bug_fix");
  assert.ok(bug.internalPlan.roles.includes("Debugger"));
  assert.ok(bug.internalPlan.skills.some((s) => s.id === "debugging"));
});

test("context compacts older turns via conversation-budget summarizer", () => {
  const turns = Array.from({ length: 22 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `Turn ${i}: Keep migration src/server/api/check.ts error check strict.`,
  }));
  const packed = context(turns, 1800, "migration");
  assert.ok(packed.length >= 1);
  assert.ok(packed[0].content.includes("Earlier context"));
});

test("complete accumulates streaming tool_calls and retries short 429", async (t) => {
  const prevUrl = process.env.ORIVELO_AI_URL;
  const prevModel = process.env.ORIVELO_AI_MODEL;
  const prevToken = process.env.ORIVELO_AI_TOKEN;
  const prevOr = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  process.env.ORIVELO_AI_URL = "https://mock.local/v1/chat/completions";
  process.env.ORIVELO_AI_MODEL = "mock-model";
  process.env.ORIVELO_AI_TOKEN = "mock-token";
  t.after(() => {
    if (prevUrl === undefined) delete process.env.ORIVELO_AI_URL;
    else process.env.ORIVELO_AI_URL = prevUrl;
    if (prevModel === undefined) delete process.env.ORIVELO_AI_MODEL;
    else process.env.ORIVELO_AI_MODEL = prevModel;
    if (prevToken === undefined) delete process.env.ORIVELO_AI_TOKEN;
    else process.env.ORIVELO_AI_TOKEN = prevToken;
    if (prevOr === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOr;
  });

  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    attempts++;
    if (attempts === 1) {
      return new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "1" },
      });
    }
    const sse = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_","arguments":"{\\"path\\":\\""}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"file","arguments":"index.html\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      "data: [DONE]\n\n",
    ].join("");
    return new Response(sse, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  });

  const res = await complete(
    [{ role: "user", content: "Read index.html" }],
    new AbortController().signal,
    () => {},
    false,
    undefined,
    undefined,
    {
      tools: [
        {
          type: "function",
          function: {
            name: "read_file",
            description: "Read a file",
            parameters: { type: "object", properties: { path: { type: "string" } } },
          },
        },
      ],
    },
  );
  assert.equal(attempts, 2);
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].id, "call_1");
  assert.equal(res.toolCalls[0].function.name, "read_file");
  assert.equal(res.toolCalls[0].function.arguments, '{"path":"index.html"}');
});
