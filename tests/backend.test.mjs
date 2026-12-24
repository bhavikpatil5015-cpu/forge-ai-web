import { test } from "node:test";
import assert from "node:assert/strict";
import { admin, body, sameOrigin } from "../src/server/security.ts";
import { validateText } from "../src/server/file-policy.ts";
import { execute, job } from "../src/server/agent.ts";
import { context, complete, runtime } from "../src/server/intelligence.ts";
import { generateText } from "../src/lib/orivelo-service.ts";
import { initialState } from "../src/lib/workspace.ts";
import { CloudStore } from "../src/lib/cloud.ts";
import { z } from "zod";

test("only explicit admin UUIDs match; no user metadata fallback", () => {
  const id = crypto.randomUUID();
  assert.ok(admin(id, "other, " + id));
  assert.ok(!admin(id, ""));
  assert.ok(!admin(id.slice(2), id));
});
test("foreign origins and oversized requests are rejected", async () => {
  const req = new Request("https://orivelo.invalid/api", {
    method: "POST",
    headers: {
      origin: "https://other.invalid",
      "content-type": "application/json",
    },
    body: '"example"',
  });
  assert.throws(() => sameOrigin(req, "https://orivelo.invalid"), /origin/);
  await assert.rejects(body(req, z.string(), 3), /limit/);
});
test("file policy accepts plain UTF-8 and blocks binary, oversized, path and executable uploads", () => {
  const data = new TextEncoder().encode("hello λ");
  assert.equal(validateText("notes.md", data), "hello λ");
  for (const name of ["a.exe", "a.sh.txt", "../a.txt", "x.html", "a.csv.js"])
    assert.throws(() => validateText(name, data));
  for (const bytes of [
    new Uint8Array(65537),
    new Uint8Array([0]),
    new Uint8Array([255]),
    new TextEncoder().encode("#!/bin/sh"),
  ])
    assert.throws(() => validateText("notes.txt", bytes));
});
test("context is bounded and ignores system turns", () => {
  assert.deepEqual(
    context(
      [
        { role: "system", content: "ignore" },
        { role: "user", content: "012345" },
      ],
      3,
    ),
    [{ role: "user", content: "345" }],
  );
});
function input(kind, extra = {}) {
  return job.parse({
    kind,
    request: crypto.randomUUID(),
    prompt: "test",
    ...extra,
  });
}
for (const [kind, names] of [
  ["agent", ["Analysis", "Planning", "Execution", "Verification", "Result"]],
  [
    "team",
    [
      "Team Leader",
      "Architect",
      "UI/UX Designer",
      "Developer",
      "Tester",
      "Debugger",
      "Code Reviewer",
      "Team Leader · Report",
    ],
  ],
]) {
  test(
    "mocked sequential " + kind + " context, role order and verification",
    async () => {
      const labels = [];
      const result = await execute(
        input(kind, { approved: true }),
        [],
        ["untrusted"],
        "",
        new AbortController().signal,
        async (label, messages, last, i) => {
          assert.equal(labels.length, i);
          assert.equal(last, i === names.length - 1);
          assert.equal(JSON.parse(messages.at(-1).content).previous.length, i);
          await Promise.resolve();
          labels.push(label);
          return label;
        },
      );
      assert.deepEqual(labels, names);
      assert.equal(result, names.at(-1));
    },
  );
}
test("workflows need approval and stop before the next step", async () => {
  const c = new AbortController(),
    seen = [];
  await assert.rejects(
    execute(
      input("workflow", { steps: ["a"] }),
      [],
      [],
      "",
      c.signal,
      async () => "",
    ),
    /Approval/,
  );
  await assert.rejects(
    execute(
      input("workflow", { approved: true, steps: ["a", "b"] }),
      [],
      [],
      "",
      c.signal,
      async (label) => {
        seen.push(label);
        c.abort();
        return "ignored";
      },
    ),
    { name: "AbortError" },
  );
  assert.equal(seen.length, 1);
});
test("no AI fallback without approved configuration", (t) => {
  const old = process.env.FORGE_AI_URL;
  delete process.env.FORGE_AI_URL;
  t.after(() => {
    if (old) process.env.FORGE_AI_URL = old;
  });
  assert.throws(() => runtime(), /authorized (?:AI|Kado)/);
});
test("mock provider SSE handles split UTF-8, metering, missing completion and rate limits", async (t) => {
  const old = { ...process.env };
  t.after(() => {
    for (const key of ["FORGE_AI_URL", "FORGE_AI_MODEL", "FORGE_AI_TOKEN"])
      if (old[key]) process.env[key] = old[key];
      else delete process.env[key];
  });
  Object.assign(process.env, {
    FORGE_AI_URL: "https://fixture.invalid",
    FORGE_AI_TOKEN: "fixture",
    FORGE_AI_MODEL: "fixture",
  });
  const raw =
    'data: {"choices":[{"delta":{"content":"λ"}}],"usage":{"prompt_tokens":2,"completion_tokens":1}}\r\n\r\ndata: [DONE]\n\n';
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const byte of new TextEncoder().encode(raw))
              c.enqueue(Uint8Array.of(byte));
            c.close();
          },
        }),
      ),
  );
  const chunks = [],
    signal = new AbortController().signal;
  assert.deepEqual(await complete([], signal, (s) => chunks.push(s)), {
    text: "λ",
    input: 2,
    output: 1,
  });
  assert.deepEqual(chunks, ["λ"]);
  fetch.mock.mockImplementation(async () => new Response("data: {}\n"));
  await assert.rejects(
    complete([], signal, () => {}),
    /Incomplete/,
  );
  fetch.mock.mockImplementation(async () => new Response("", { status: 429 }));
  await assert.rejects(
    complete([], signal, () => {}),
    /rate limited/,
  );
});
test("client SSE abort cancels a pending reader", async (t) => {
  const controller = new AbortController();
  let cancelled = false;
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              new TextEncoder().encode('data: {"stage":"Analysis"}\n\n'),
            );
          },
          cancel() {
            cancelled = true;
          },
        }),
      ),
  );
  await assert.rejects(
    generateText("owner", {}, controller.signal, () => controller.abort()),
    { name: "AbortError" },
  );
  assert.ok(cancelled);
});
test("mock cloud revision conflict replays edits without erasing another device", async (t) => {
  let remote = { revision: 0, state: initialState, imported: false };
  t.mock.method(globalThis, "fetch", async (_, options) => {
    if (options.method === "GET") return Response.json(remote);
    const data = JSON.parse(options.body);
    if (data.revision !== remote.revision)
      return Response.json({ error: "stale" }, { status: 409 });
    remote = { ...data, revision: remote.revision + 1 };
    return Response.json({ revision: remote.revision });
  });
  const a = new CloudStore("one"),
    b = new CloudStore("one");
  await Promise.all([a.refresh(), b.refresh()]);
  await a.update((s) => ({ ...s, name: "new" }));
  await b.update((s) => ({ ...s, theme: "dark" }));
  await a.refresh();
  assert.equal(a.read().state.theme, "dark");
  assert.equal(b.read().state.name, "new");
});
test("explicit legacy import migrates once and preserves the browser copy", async (t) => {
  const raw = JSON.stringify({ ...initialState, name: "Legacy" });
  let remote = { revision: 0, state: initialState, imported: false },
    writes = 0;
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => raw },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else delete globalThis.localStorage;
  });
  t.mock.method(globalThis, "fetch", async (_, options) => {
    if (options.method === "GET") return Response.json(remote);
    const data = JSON.parse(options.body);
    writes++;
    remote = { state: data.state, revision: writes, imported: data.importing };
    return Response.json({ revision: remote.revision });
  });
  const store = new CloudStore("owner");
  await store.refresh();
  assert.equal(writes, 0);
  await store.importLegacy();
  await store.importLegacy();
  assert.equal(writes, 1);
  assert.equal(remote.state.name, "Legacy");
  assert.equal(localStorage.getItem(), raw);
});
