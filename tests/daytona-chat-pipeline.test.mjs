import assert from "node:assert/strict";
import test from "node:test";
import { classifyPrompt } from "../src/lib/route-engine.ts";
import { parseDaytonaStructuredActions } from "../src/lib/daytona-actions.ts";
import { runDaytonaChatAgent } from "../src/lib/daytona-chat-agent.ts";
import { isValidDaytonaPreviewUrl } from "../src/lib/artifacts.ts";

test("Daytona pipeline: 'Build a calculator website' routes to Agent and executes full Daytona + IDE workflow", async () => {
  const route = classifyPrompt({ prompt: "Build a calculator website" });
  assert.equal(route.pipeline, "agent");
  assert.equal(route.isCodeQuestionOnly, false);
  assert.equal(route.requiresResearch, false);

  const normalChat = classifyPrompt({ prompt: "Hello, how are you?" });
  assert.equal(normalChat.pipeline, "assistant");

  const calls = [];
  let turn = 0;

  const fetchImpl = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ url: String(url), action: body.action, path: body.path, command: body.command });

    if (String(url) === "/api/cloud/runtime") {
      if (body.action === "ensure") {
        return new Response(
          JSON.stringify({ ok: true, sandboxId: "sbx_calc_1", state: "ready" }),
          { status: 200 },
        );
      }
      if (body.action === "write_file") {
        return new Response(
          JSON.stringify({ ok: true, sandboxId: "sbx_calc_1", path: body.path }),
          { status: 200 },
        );
      }
      if (body.action === "exec") {
        return new Response(
          JSON.stringify({
            ok: true,
            sandboxId: "sbx_calc_1",
            result: { exitCode: 0, stdout: "ok", stderr: "", durationMs: 12 },
          }),
          { status: 200 },
        );
      }
      if (body.action === "preview_url") {
        return new Response(
          JSON.stringify({
            ok: true,
            preview: { url: "https://3000-sbx-calc.daytona.io", port: 3000 },
          }),
          { status: 200 },
        );
      }
    }

    if (String(url) === "/api/runtime" && body.action === "sandbox_model_turn") {
      turn += 1;
      if (turn === 1) {
        return new Response(
          JSON.stringify({
            ok: true,
            modelUsed: "kado",
            text: "",
            toolCalls: [
              {
                id: "c1",
                type: "function",
                function: {
                  name: "write_file",
                  arguments: JSON.stringify({
                    path: "index.html",
                    content: "<!doctype html><html><body><div id='calc'>0</div><script src='app.js'></script></body></html>",
                  }),
                },
              },
              {
                id: "c2",
                type: "function",
                function: {
                  name: "write_file",
                  arguments: JSON.stringify({
                    path: "app.js",
                    content: "function add(a,b){return a+b;}\nconsole.log(add(2,3));\n",
                  }),
                },
              },
              {
                id: "c3",
                type: "function",
                function: {
                  name: "exec",
                  arguments: JSON.stringify({ command: "node --check app.js" }),
                },
              },
              {
                id: "c4",
                type: "function",
                function: {
                  name: "start_dev_server",
                  arguments: JSON.stringify({
                    command: "python3 -m http.server 3000",
                    port: 3000,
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
          modelUsed: "kado",
          text: "Calculator website built, verified, and running in Daytona.",
          toolCalls: [],
        }),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ ok: false, error: "Unexpected call" }), { status: 500 });
  };

  const progressStages = [];
  const res = await runDaytonaChatAgent({
    userId: "user-calc",
    conversationId: "conv-calc-1",
    sessionId: "sess-calc-1",
    prompt: "Build a calculator website",
    signal: new AbortController().signal,
    fetchImpl,
    onProgress: (p) => progressStages.push(p.stage),
  });

  assert.equal(res.previewUrl, "https://3000-sbx-calc.daytona.io");
  assert.deepEqual(res.changedFiles, ["index.html", "app.js"]);
  assert.equal(res.commandsExecuted >= 2, true);
  assert.equal(res.artifacts.some((a) => a.kind === "preview" && a.status === "running"), true);
  assert.equal(res.artifacts.some((a) => a.kind === "files" && a.totalFiles === 2), true);
  assert.equal(res.artifacts.some((a) => a.kind === "terminal" && a.entries.length >= 1), true);
  assert.equal(calls.some((c) => c.action === "ensure"), true);
  assert.equal(calls.some((c) => c.action === "preview_url"), true);
  assert.equal(progressStages.includes("Live preview ready"), true);
});

test("Daytona pipeline: fails loudly without silent text fallback when Daytona is unconfigured", async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        error: "Daytona runtime is not configured. Add DAYTONA_API_KEY to Cloudflare Secrets.",
      }),
      { status: 503 },
    );

  await assert.rejects(
    () =>
      runDaytonaChatAgent({
        userId: "user-1",
        conversationId: "conv-fail",
        sessionId: "sess-fail",
        prompt: "Build a calculator website",
        signal: new AbortController().signal,
        fetchImpl,
        onProgress: () => {},
      }),
    /DAYTONA_API_KEY/,
  );
});

test("Daytona structured action parser validates aliases, paths, and preview URLs", () => {
  const parsed = parseDaytonaStructuredActions(`
    <orivelo_action>{"tool":"write_file","input":{"path":"./src/calc.js","code":"export const x = 1;"}}</orivelo_action>
    <orivelo_action>{"tool":"patch_file","input":{"path":"./src/calc.js","search":"1","replacement":"2"}}</orivelo_action>
    <orivelo_action>{"tool":"exec","input":{"cmd":"node --check src/calc.js"}}</orivelo_action>
    <orivelo_action>{"tool":"write_file","input":{"path":"../.env","content":"SECRET=1"}}</orivelo_action>
  `);

  assert.equal(parsed.actions.length, 3);
  assert.equal(parsed.actions[0].input.path, "src/calc.js");
  assert.equal(parsed.actions[0].input.content, "export const x = 1;");
  assert.equal(parsed.actions[1].input.before, "1");
  assert.equal(parsed.actions[1].input.after, "2");
  assert.equal(parsed.actions[2].input.command, "node --check src/calc.js");
  assert.equal(parsed.errors.length, 1);

  assert.equal(isValidDaytonaPreviewUrl("https://3000-abc.daytona.io"), true);
  assert.equal(isValidDaytonaPreviewUrl("https://5173-abc.daytona.works"), true);
  assert.equal(isValidDaytonaPreviewUrl("http://3000-abc.daytona.io"), false);
  assert.equal(isValidDaytonaPreviewUrl("https://evil.example.com"), false);
});
