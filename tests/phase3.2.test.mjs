import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  index,
  query,
  parsePathAliases,
} from "../src/lib/engine/graph.ts";
import {
  classifyError,
  createSelfHealState,
  markSelfHealRetest,
  recordFailureAndCheckLoop,
} from "../src/lib/engine/self-heal.ts";
import { capabilities } from "../src/lib/engine/runtime.ts";
import { localGit } from "../src/lib/engine/git.ts";
import {
  analyzePackageCompatibility,
  verifyCitationUrl,
} from "../src/server/technical.ts";

const file = (path, content) => ({ path, content, updatedAt: 1 });

test("CodeGraph 2.0: tsconfig aliases, barrel re-exports, cycles, component tree, API/DB map, impact detail", async () => {
  const files = [
    file(
      "tsconfig.json",
      `{
        // Comment allowed
        "compilerOptions": {
          "baseUrl": ".",
          "paths": { "@/*": ["src/*"], },
        }
      }`,
    ),
    file("src/utils/index.ts", 'export { calcTax } from "./tax";'),
    file("src/utils/tax.ts", "export function calcTax(n: number) { return n * 0.1; }"),
    file(
      "src/components/Cart.tsx",
      'import { calcTax } from "@/utils"; export function Cart() { return <div>{calcTax(10)}</div>; }',
    ),
    file(
      "src/app/page.tsx",
      'import { Cart } from "@/components/Cart"; export function Page() { return <Cart />; }',
    ),
    file("src/a.ts", 'import { b } from "./b"; export const a = () => b();'),
    file("src/b.ts", 'import { a } from "./a"; export const b = () => a();'),
    file(
      "src/app/api/orders/route.ts",
      'export async function GET() { return db.from("orders").select("*"); }',
    ),
    file(
      "src/components/Orders.tsx",
      'export function Orders() { return fetch("/api/orders"); }',
    ),
    file("schema/orders.sql", "CREATE TABLE IF NOT EXISTS orders (id uuid primary key);"),
  ];

  const aliasCfg = parsePathAliases(files);
  assert.equal(aliasCfg.aliases.length, 1);

  const rows = await index(files);

  // Reverse dependencies
  const rev = query(rows, files, "get_reverse_dependencies", "src/utils/index.ts");
  assert.deepEqual(rev, ["src/components/Cart.tsx"]);

  // Detailed impact analysis
  const impact = query(rows, files, "analyze_change_impact_detail", "src/utils/tax.ts");
  assert.equal(impact.impactedCount, 3);
  assert.equal(impact.impacted[0].path, "src/utils/index.ts");
  assert.equal(impact.impacted[0].depth, 1);
  assert.equal(impact.impacted[0].confidence, "verified");

  // Circular dependency detection
  const cycles = query(rows, files, "detect_cycles");
  assert.ok(cycles.length >= 1);
  assert.deepEqual(cycles[0], ["src/a.ts", "src/b.ts", "src/a.ts"]);

  // Component render hierarchy
  const tree = query(rows, files, "get_component_tree");
  const cartRender = tree.find((e) => e.renders === "Cart" && e.file === "src/app/page.tsx");
  assert.ok(cartRender);
  assert.equal(cartRender.targetFile, "src/components/Cart.tsx");
  assert.equal(cartRender.confidence, "verified");

  // API & DB mapping
  const apiDb = query(rows, files, "get_api_db_map");
  assert.equal(apiDb.apiRoutes[0].route, "/api/orders");
  assert.equal(apiDb.fetches[0].matchedRoute, "src/app/api/orders/route.ts");
  assert.ok(apiDb.tables.some((t) => t.table === "orders" && t.kind === "definition"));
  assert.ok(apiDb.tables.some((t) => t.table === "orders" && t.kind === "query"));

  // Structure links resolve barrel re-export through tsconfig alias as verified
  const structure = query(rows, files, "get_project_structure");
  const cartNode = structure.find((n) => n.path === "src/components/Cart.tsx");
  const taxCall = cartNode.links.find((l) => l.name === "calcTax");
  assert.ok(taxCall);
  assert.ok(taxCall.targets.includes("src/utils/tax.ts"));
  assert.equal(taxCall.confidence, "verified");
});

test("Intelligent Context Engine: PPR ranking, stack-trace boost, progressive expansion, budget", async () => {
  const files = [
    file("src/core.ts", "export function computeTotal(price: number) { return price * 1.2; }"),
    file("src/caller.ts", 'import { computeTotal } from "./core"; export function checkout() { return computeTotal(5); }'),
    file("src/unrelated.ts", "export function formatDate(d: Date) { return d.toISOString(); }"),
    file("src/errorTarget.ts", "export function brokenFn() {\n  const x = 1;\n  throw new Error('boom');\n}"),
  ];
  const rows = await index(files);

  const pack = query(rows, files, "build_context_pack", "computeTotal", 600, {
    expand: 1,
    errorText: "Error: boom at src/errorTarget.ts:3:9",
    recentPaths: ["src/caller.ts"],
  });
  assert.equal(pack.totalIndexedFiles, 4);
  assert.ok(pack.usedBytes <= pack.budgetBytes);
  assert.ok(pack.excerpts.some((e) => e.path === "src/errorTarget.ts" && e.reasons.includes("stacktrace")));
  assert.ok(pack.excerpts.some((e) => e.path === "src/core.ts" && e.reasons.includes("symbol")));
  const callerRank = pack.rankedFiles.find((r) => r.path === "src/caller.ts");
  assert.ok(callerRank && callerRank.ppr > 0 && callerRank.reasons.includes("recent"));

  // Progressive compact pack uses fewer/equal bytes than broad pack
  const compact = query(rows, files, "build_context_pack", "computeTotal", 900, { expand: 0 });
  const broad = query(rows, files, "build_context_pack", "computeTotal", 900, { expand: 2 });
  assert.ok(compact.usedBytes <= broad.usedBytes);
});

test("Self-Healing Engine: classification, stack frames, loop prevention, verification mode", () => {
  const syntax = classifyError("SyntaxError: Unexpected token '}' at src/app.js:12:4", "src/app.js");
  assert.equal(syntax.category, "syntax");
  assert.equal(syntax.autoRepairable, true);
  assert.equal(syntax.frames[0].path, "src/app.js");
  assert.equal(syntax.frames[0].line, 12);

  const missing = classifyError("Missing referenced resources: styles.css", "index.html");
  assert.equal(missing.category, "missing_asset");
  assert.equal(missing.autoRepairable, true);

  const secret = classifyError("Possible AWS key AKIA1234567890ABCDEF", "src/config.ts");
  assert.equal(secret.category, "security");
  assert.equal(secret.autoRepairable, false);

  let state = createSelfHealState(2, false);
  assert.equal(state.verificationMode, "static_analysis");
  const first = recordFailureAndCheckLoop(state, syntax);
  assert.equal(first.allowRepair, true);
  const dup = recordFailureAndCheckLoop(first.next, syntax);
  assert.equal(dup.allowRepair, false);
  assert.equal(dup.next.repeatedFailure, true);

  state = markSelfHealRetest(first.next, true, true);
  assert.equal(state.recovered, true);
  assert.equal(state.verificationMode, "runtime_verified");
});

test("Unified Execution Engine capability matrix reports honest support", () => {
  const caps = capabilities();
  assert.ok(Array.isArray(caps.matrix));
  const byId = Object.fromEntries(caps.matrix.map((m) => [m.id, m]));
  assert.equal(byId.preview.supported, true);
  assert.equal(byId.logs.supported, true);
  assert.equal(byId.cancellation.supported, true);
  assert.equal(byId.node.supported, false);
  assert.equal(byId.python.supported, false);
  assert.equal(byId.terminal.supported, false);
  assert.equal(byId.install.supported, false);
  assert.equal(byId.build.supported, false);
  assert.equal(byId.server.supported, false);
});

test("Technical Research helpers: citation verification & package compatibility", () => {
  assert.equal(verifyCitationUrl("https://registry.npmjs.org/react/19.0.0"), true);
  assert.equal(verifyCitationUrl("https://react.dev/reference/react"), true);
  assert.equal(verifyCitationUrl("http://127.0.0.1:8080/internal"), false);
  assert.equal(verifyCitationUrl("https://evil.example.com/payload"), false);

  const compat = analyzePackageCompatibility({
    name: "old-lib",
    version: "1.0.0",
    deprecated: "Use new-lib instead",
    engines: { node: ">=18" },
    peerDependencies: { react: "^19.0.0" },
  });
  assert.equal(compat.deprecated, true);
  assert.equal(compat.nodeEngine, ">=18");
  assert.equal(compat.peerDependencies.length, 1);
  assert.equal(compat.warnings.length, 1);
});

test("Advanced Git Engine: branch checkout protection & merge conflict preview", async (t) => {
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

  const p = { id: "repo-v2", files: [file("index.js", "export const v = 1;")] };
  const git = (op, value = "") => localGit("user-v2", p, "git_" + op, value);
  await git("init");
  await git("commit", "base");
  await git("branch", "feature");

  // Uncommitted change blocks checkout
  p.files = [file("index.js", "export const v = 99;")];
  await assert.rejects(git("checkout", "feature"), /uncommitted/);

  // Clean commit on main then switch to feature
  p.files = [file("index.js", "export const v = 1;")];
  await git("checkout", "feature");
  assert.equal((await git("branches")).branch, "feature");

  // Commit divergent edits on feature
  p.files = [
    file("index.js", "export const v = 2;"),
    file("feature.js", "export const f = true;"),
  ];
  await git("commit", "feature edit");

  // Preview merge against main: detects conflict on index.js and non-conflicting change on feature.js
  const preview = await git("merge_preview", "main");
  assert.equal(preview.source, "feature");
  assert.equal(preview.target, "main");
  assert.deepEqual(preview.conflicts, ["index.js"]);
  assert.ok(preview.changes.some((c) => c.path === "feature.js"));
});

test("Persistent Autonomous Operations (PGlite): leases, heartbeats, idempotency, recovery, RLS", async () => {
  const db = new PGlite();
  try {
    const ownerA = crypto.randomUUID();
    const ownerB = crypto.randomUUID();
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key);
      insert into auth.users values('${ownerA}'), ('${ownerB}');
      create function auth.uid() returns uuid language sql as $$select current_setting('test.uid', true)::uuid$$;
      grant usage on schema auth to authenticated;
      create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text); alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
    `);
    for (const f of readdirSync("supabase/migrations").sort())
      await db.exec(readFileSync("supabase/migrations/" + f, "utf8"));

    // Seed a Studio project for ownerA
    await db.exec(`set role authenticated; select set_config('test.uid', '${ownerA}', false);`);
    await db.query(
      "select public.studio_push($1, $2, 0, $3::jsonb, false)",
      ["proj-1", "Demo", JSON.stringify({ "index.js": "console.log(1)" })],
    );

    const jobId = crypto.randomUUID();
    const dupId = crypto.randomUUID();

    // Idempotent enqueue deduplicates same key
    const r1 = (
      await db.query(
        "select * from public.engine_enqueue_idempotent($1, $2, $3, 1, '{}'::jsonb, null, false)",
        ["proj-1", jobId, "idem-key-001"],
      )
    ).rows[0];
    assert.equal(r1.job_id, jobId);
    assert.equal(r1.deduplicated, false);

    const r2 = (
      await db.query(
        "select * from public.engine_enqueue_idempotent($1, $2, $3, 1, '{}'::jsonb, null, false)",
        ["proj-1", dupId, "idem-key-001"],
      )
    ).rows[0];
    assert.equal(r2.job_id, jobId);
    assert.equal(r2.deduplicated, true);

    // OwnerB cannot see OwnerA's job (RLS)
    await db.exec(`select set_config('test.uid', '${ownerB}', false);`);
    const bRows = (await db.query("select id from public.engine_jobs")).rows;
    assert.equal(bRows.length, 0);

    // Authenticated cannot invoke service_role consumer functions
    await assert.rejects(db.query("select * from public.engine_claim('worker-1', 30)"));

    // Switch to service_role consumer
    await db.exec("set role service_role");
    const claimed = (await db.query("select * from public.engine_claim('worker-1', 30)")).rows[0];
    assert.equal(claimed.id, jobId);
    assert.equal(claimed.attempts, 1);

    // Concurrent second worker gets nothing while leased
    const second = (await db.query("select * from public.engine_claim('worker-2', 30)")).rows;
    assert.equal(second.length, 0);

    // Heartbeat from wrong worker fails; from owner worker succeeds & persists checkpoint
    const hbBad = (
      await db.query(
        "select public.engine_heartbeat('worker-2', $1, 'proj-1', $2, 60, 'validate', '{\"ok\":false}'::jsonb) as ok",
        [ownerA, jobId],
      )
    ).rows[0].ok;
    assert.equal(hbBad, false);

    const hbOk = (
      await db.query(
        "select public.engine_heartbeat('worker-1', $1, 'proj-1', $2, 60, 'validate', '{\"step\":4}'::jsonb) as ok",
        [ownerA, jobId],
      )
    ).rows[0].ok;
    assert.equal(hbOk, true);

    // Stale worker cannot complete job
    await assert.rejects(
      db.query(
        "select public.engine_complete('worker-2', $1, 'proj-1', $2, 'completed', '{}'::jsonb, null)",
        [ownerA, jobId],
      ),
    );

    // Simulate lease expiry as table owner -> worker-2 reclaims atomically
    await db.exec("reset role; update public.engine_jobs set lease_expires_at = now() - interval '5 seconds'; set role service_role;");
    const reclaimed = (await db.query("select * from public.engine_claim('worker-2', 60)")).rows[0];
    assert.equal(reclaimed.id, jobId);
    assert.equal(reclaimed.attempts, 2);
    assert.equal(reclaimed.checkpoint_step, "validate");

    // Reclaiming worker completes cleanly
    const finalState = (
      await db.query(
        "select public.engine_complete('worker-2', $1, 'proj-1', $2, 'completed', '{\"index.js\":{\"content\":\"console.log(1)\"}}'::jsonb, '{\"ok\":true}'::jsonb) as s",
        [ownerA, jobId],
      )
    ).rows[0].s;
    assert.equal(finalState, "completed");
  } finally {
    await db.close();
  }
});
