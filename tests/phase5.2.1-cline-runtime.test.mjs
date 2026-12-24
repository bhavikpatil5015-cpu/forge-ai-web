import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

// Alias @cline/llms -> lightweight Orivelo shim in Node ESM tests (matching next.config.ts).
const shimUrl = pathToFileURL(
  path.resolve(process.cwd(), "src/lib/engine/cline-llms-shim.ts"),
).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@cline/llms") {
      return { url: shimUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const {
  classifyProviderError,
  isRetryableProviderError,
  createGateway,
} = await import("../src/lib/engine/cline-llms-shim.ts");
const { RuntimeSessionManager } = await import(
  "../src/lib/engine/session-manager.ts"
);
const { createOriveloOpenRouterModel, runClineAgentTurn } = await import(
  "../src/lib/engine/cline-runtime.ts"
);

test("cline-llms-shim classifies errors and blocks unintended direct gateway routing", async () => {
  assert.equal(classifyProviderError(new Error("HTTP 401 unauthorized")), "auth");
  assert.equal(
    classifyProviderError(new Error("maximum context length exceeded")),
    "context_window_exceeded",
  );
  assert.equal(classifyProviderError(new Error("mystery")), "unknown");
  assert.equal(isRetryableProviderError(new Error("HTTP 429 rate limit")), true);
  assert.equal(isRetryableProviderError(new Error("HTTP 401 unauthorized")), false);

  const gw = createGateway({ providerConfigs: [{ providerId: "openai" }] });
  const events = [];
  for await (const ev of gw.createAgentModel({ providerId: "openai", modelId: "gpt-4o" }).stream()) {
    events.push(ev);
  }
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "finish");
  assert.equal(events[0].reason, "error");
  assert.match(events[0].error, /disabled in Orivelo/i);
});

test("RuntimeSessionManager enforces monotonic seq, replay, checkpoints, cancel & health", () => {
  const mgr = new RuntimeSessionManager();
  const s = mgr.createSession("user-1", "cline");
  const e1 = mgr.emit(s.id, "task_started", { message: "start" });
  const cp = mgr.saveCheckpoint(s.id, "before-edit", { files: ["a.ts"] });
  const e2 = mgr.emit(s.id, "file_changed", { message: "created a.ts" });
  assert.ok(e1 && cp && e2);
  assert.ok(e2.seq > e1.seq);

  const replayed = mgr.replaySince(s.id, e1.seq);
  assert.ok(replayed.length >= 2);
  assert.ok(replayed.every((e) => e.seq > e1.seq));

  const recovered = mgr.recoverSession(s.id, cp.id);
  assert.ok(recovered);
  assert.deepEqual(recovered.checkpoint.payload, { files: ["a.ts"] });

  assert.equal(mgr.cancelSession(s.id, "user stop"), true);
  assert.equal(mgr.getSession(s.id).state, "cancelled");
  assert.equal(mgr.health().totalSessions, 1);
});

test("Real @cline/agents@0.2.3 runtime executes multi-step tool loop with file creation & continuation", async () => {
  const files = new Map([["README.md", "# Demo"]]);
  const sessions = new RuntimeSessionManager();
  let step = 0;

  const model = createOriveloOpenRouterModel({
    async *fetchCompletion() {
      step += 1;
      if (step === 1) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "tc_1",
          toolName: "list_files",
          input: {},
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      if (step === 2) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "tc_2",
          toolName: "create_file",
          input: { path: "index.html", content: "<h1>Hello Orivelo</h1>" },
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      yield { type: "text-delta", text: "Created index.html successfully." };
      yield { type: "usage", usage: { inputTokens: 120, outputTokens: 24 } };
      yield { type: "finish", reason: "stop" };
    },
  });

  const output = await runClineAgentTurn({
    userId: "user-1",
    prompt: "Create index.html",
    model,
    approvedWrites: true,
    sessions,
    executor: {
      listFiles: async () => [...files.keys()],
      readFile: async (p) => files.get(p) ?? "",
      createFile: async (p, content) => {
        files.set(p, content);
        return `created ${p}`;
      },
      patchFile: async (p, before, content) => {
        const cur = files.get(p) ?? "";
        files.set(p, cur.replace(before, content));
        return `patched ${p}`;
      },
      searchCode: async () => "[]",
    },
  });

  assert.equal(output.sdkVersion, "0.2.3");
  assert.equal(step, 3);
  assert.equal(files.get("index.html"), "<h1>Hello Orivelo</h1>");
  assert.match(output.text, /Created index\.html/i);
  assert.ok(output.events.some((e) => e.type === "task_started"));
  assert.ok(output.events.some((e) => e.type === "tool_executed" && e.message === "list_files"));
  assert.ok(output.events.some((e) => e.type === "file_changed" && e.message.includes("index.html")));
  assert.ok(output.events.some((e) => e.type === "task_completed"));
  // Verify strictly increasing seq IDs
  for (let i = 1; i < output.events.length; i++) {
    assert.ok(output.events[i].seq > output.events[i - 1].seq);
  }
});

test("Real @cline/agents@0.2.3 gates unapproved writes cleanly", async () => {
  const files = new Map();
  let step = 0;
  const model = createOriveloOpenRouterModel({
    async *fetchCompletion() {
      step += 1;
      if (step === 1) {
        yield {
          type: "tool-call-delta",
          index: 0,
          toolCallId: "tc_w",
          toolName: "create_file",
          input: { path: "app.js", content: "console.log(1);" },
        };
        yield { type: "finish", reason: "tool-calls" };
        return;
      }
      yield { type: "text-delta", text: "Waiting for approval." };
      yield { type: "finish", reason: "stop" };
    },
  });

  const out = await runClineAgentTurn({
    userId: "user-1",
    prompt: "Create app.js",
    model,
    approvedWrites: false,
    executor: {
      listFiles: async () => [],
      readFile: async () => "",
      createFile: async (p, c) => {
        files.set(p, c);
        return "created";
      },
      patchFile: async () => "patched",
      searchCode: async () => "[]",
    },
  });

  assert.equal(files.has("app.js"), false);
  assert.ok(out.events.some((e) => e.type === "approval_required"));
});
