import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { index, query, eligible } from "../src/lib/engine/graph.ts";
import { localGit } from "../src/lib/engine/git.ts";
import { invoke } from "../src/lib/engine/registry.ts";
import { capabilities } from "../src/lib/engine/runtime.ts";
import { createProject } from "../src/lib/dev-workspace.ts";
import {
  reference,
  mcp,
  investigate,
  technicalInput,
} from "../src/server/technical.ts";
const signal = new AbortController().signal;
const file = (path, content) => ({ path, content, updatedAt: 1 });
const files = [
  file(
    "app.tsx",
    'import {Cart} from "./Cart";export function Shop(){return <Cart/>}',
  ),
  file("Cart.tsx", "export function Cart(){return calculatePrice()}"),
  file("util.js", "function calculatePrice(){return 7}"),
  file("parser.py", "def parse_text():\n    pass"),
  file("a.ts", "interface Price {}"),
  file("a.html", "<article>test</article>"),
  file("a.css", ".blue{color:blue}"),
  file("a.json", '{"answer":42}'),
  file("a.md", "# Example"),
  file("schema.sql", "create table products(id int)"),
];
test("CodeGraph languages, links, impact, ranking and invalidation", async () => {
  const rows = await index(files);
  for (const key of [
    "Shop",
    "Cart",
    "calculatePrice",
    "parse_text",
    "Price",
    "article",
    "blue",
    "answer",
    "# Example",
    "products",
  ])
    assert.ok(query(rows, files, "find_symbol", key).length, key);
  assert.deepEqual(query(rows, files, "analyze_change_impact", "Cart.tsx"), [
    "app.tsx",
  ]);
  assert.ok(
    query(rows, files, "find_references", "calculatePrice").some(
      (x) => x.owner === "Cart" && x.kind === "call",
    ),
  );
  assert.equal(
    query(rows, files, "search_code", "parse_text")[0].path,
    "parser.py",
  );
  const next = await index(
    [files[0], file("moved.tsx", files[1].content)],
    rows,
  );
  assert.equal(next[0], rows[0]);
  assert.deepEqual(query(next, files, "get_dependencies", "app.tsx"), []);
  assert.ok(
    JSON.stringify(query(rows, files, "get_relevant_context", "Cart", 80))
      .length <= 240,
  );
});
test("excluded inputs", () => {
  for (const f of [
    file("dist/a.js", "ok"),
    file("a.js", 'API_KEY="sensitive"'),
    file("a.js", "\0"),
    file(".env.js", "bad"),
    file("node_modules/a.js", "a"),
  ])
    assert.equal(eligible(f), false);
});
test("permission gate, patch and stale write", async () => {
  let project = createProject("demo", "blank");
  const ctx = { signal, user: "a", project, save: (p) => (project = p) };
  const req = { tool: "create_file", path: "a.js", content: "one" };
  assert.equal((await invoke(ctx, req)).ok, false);
  ctx.approve = () => true;
  assert.equal((await invoke(ctx, req)).ok, true);
  ctx.project = project;
  assert.equal(
    (
      await invoke(ctx, {
        ...req,
        tool: "patch_file",
        before: "one",
        content: "two",
      })
    ).ok,
    true,
  );
  assert.equal(project.files.at(-1).content, "two");
  assert.equal(
    (
      await invoke(
        { ...ctx, project },
        { ...req, tool: "write_file", before: "one" },
      )
    ).ok,
    false,
  );
  assert.equal(capabilities().remote.available, false);
});
test("technical source validation and MCP deny by default", async (t) => {
  await assert.rejects(reference("http://127.0.0.1", signal));
  assert.equal(
    technicalInput.safeParse({ op: "research", query: "secret token" }).success,
    false,
  );
  await assert.rejects(mcp("unconfigured", { op: "mcp_list" }, signal));
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.redirect, "error");
    assert.equal(url, "https://registry.npmjs.org/test-package/1.0.0");
    return Response.json({ name: "test-package", version: "1.0.0" });
  });
  assert.equal(
    (await investigate("npm test-package@1.0.0", signal)).sources.length,
    1,
  );
});
test("Git isolated IndexedDB branches and real commits", async (t) => {
  // LightningFS keeps a ten-minute mutex watchdog alive after acquisition.
  const timeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => {
    const timer = timeout(fn, ms, ...args);
    if (ms === 600000) timer.unref();
    return timer;
  });
  if (!navigator.locks)
    Object.defineProperty(navigator, "locks", {
      value: { request: (key, options, fn) => (fn ?? options)({ name: key }) },
      configurable: true,
    });
  const p = { id: "repo", files: [files[0]] };
  const git = (op, value = "") => localGit("a", p, "git_" + op, value);
  await git("init");
  const oid = await git("commit", "first");
  assert.equal((await git("log"))[0].oid, oid);
  assert.ok((await git("branch", "next")).includes("next"));
  assert.deepEqual(await git("status"), []);
  assert.equal((await git("restore", oid))[0].content, p.files[0].content);
  p.files = [];
  assert.equal((await git("diff"))[0].status, "deleted");
  await assert.rejects(localGit("b", p, "git_log", ""));
});
test("MCP handshake filters discovery, validates input and never forwards denied calls", async (t) => {
  const settings = {
    ORIVELO_MCP_URL: "https://tools.example.org/mcp",
    ORIVELO_MCP_TOOLS: "lookup",
    ORIVELO_MCP_OWNER: "owner",
  };
  const previous = { ...process.env };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const k in settings)
      if (previous[k] === undefined) delete process.env[k];
      else process.env[k] = previous[k];
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { id, method } = JSON.parse(init.body);
    if (method === "notifications/initialized")
      return new Response(null, { status: 202 });
    const inputSchema = {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
      additionalProperties: false,
    };
    if (method === "tools/call") calls++;
    const result =
      method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} } }
        : method === "tools/list"
          ? {
              tools: [
                { name: "lookup", inputSchema },
                { name: "delete", inputSchema },
              ],
            }
          : { content: [{ type: "text", text: "sample" }] };
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  const req = {
    op: "mcp_call",
    name: "lookup",
    approved: true,
    args: { key: "ok" },
  };
  await assert.rejects(mcp("other", req, signal));
  assert.equal(
    (await mcp("owner", { op: "mcp_list" }, signal)).tools.length,
    1,
  );
  await assert.rejects(mcp("owner", { ...req, name: "delete" }, signal));
  await assert.rejects(mcp("owner", { ...req, args: { key: 1 } }, signal));
  assert.equal(calls, 0);
  assert.equal((await mcp("owner", req, signal)).untrusted, true);
  assert.equal(calls, 1);
});
