import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CLOUD_RUNTIME_STATES,
  CLOUD_RUNTIME_STATUS_LABELS,
  CLOUD_RUNTIME_TOOL_NAMES,
  E2B_HOBBY_LIMITS,
  cloudRuntimeToolSchemas,
  isExcludedFromPersistence,
  safeCloudPathSchema,
} from "../src/lib/cloud-runtime/types.ts";
import { redactRuntimeSecrets } from "../src/lib/engine/unified-runtime.ts";
import {
  E2BAdapter,
  buildE2BPreviewUrl,
  decodeConnectEnvelopes,
  sanitizeSandboxEnv,
} from "../src/server/cloud-runtime/e2b-adapter.ts";
import {
  evaluateBudgetStatus,
  getCloudBudgetConfig,
  isApproachingExpiry,
  isIdlePastThreshold,
} from "../src/server/cloud-runtime/budget.ts";
import {
  detectDependencies,
  isHighRiskCommand,
} from "../src/server/cloud-runtime/dependencies.ts";
import { detectPreviewConfig } from "../src/server/cloud-runtime/preview.ts";
import { resolveWorkspacePath } from "../src/server/cloud-runtime/filesystem.ts";
import {
  _resetMemoryCloudPersistenceForTests,
  acquireSandboxSlot,
  checkAndRecordUsage,
  loadCloudCheckpoint,
  saveCloudCheckpoint,
} from "../src/server/cloud-runtime/persistence.ts";
import { CloudRuntimeManager } from "../src/server/cloud-runtime/cloud-runtime-manager.ts";
import { executeCloudRuntimeTool } from "../src/server/cloud-runtime/tools.ts";
import { providerCapabilities } from "../src/server/providers.ts";

function makeConnectFrame(obj) {
  const json = new TextEncoder().encode(JSON.stringify(obj));
  const frame = new Uint8Array(5 + json.length);
  frame[0] = 0;
  new DataView(frame.buffer).setUint32(1, json.length, false);
  frame.set(json, 5);
  return frame;
}

function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

test("defines all 12 lifecycle states and 21 runtime tools", () => {
  assert.equal(CLOUD_RUNTIME_STATES.length, 12);
  for (const state of CLOUD_RUNTIME_STATES) {
    assert.ok(CLOUD_RUNTIME_STATUS_LABELS[state]);
  }
  assert.equal(CLOUD_RUNTIME_TOOL_NAMES.length, 21);
  for (const tool of CLOUD_RUNTIME_TOOL_NAMES) {
    assert.ok(cloudRuntimeToolSchemas[tool], `Missing schema for ${tool}`);
  }
});

test("validates safe relative paths and rejects traversal/absolute/null bytes", () => {
  assert.equal(safeCloudPathSchema.safeParse("src/app/page.tsx").success, true);
  assert.equal(safeCloudPathSchema.safeParse("../etc/passwd").success, false);
  assert.equal(safeCloudPathSchema.safeParse("/etc/passwd").success, false);
  assert.equal(safeCloudPathSchema.safeParse("src\\windows.ts").success, false);
  assert.equal(safeCloudPathSchema.safeParse("a\0b.ts").success, false);
  assert.throws(() => resolveWorkspacePath("/home/user/workspace", "../../root"));
  assert.equal(
    resolveWorkspacePath("/home/user/workspace", "src/index.ts"),
    "/home/user/workspace/src/index.ts",
  );
});

test("excludes dependency caches and sensitive secrets from persistence", () => {
  assert.equal(isExcludedFromPersistence("node_modules/react/index.js"), true);
  assert.equal(isExcludedFromPersistence(".git/config"), true);
  assert.equal(isExcludedFromPersistence(".venv/bin/python"), true);
  assert.equal(isExcludedFromPersistence(".env.local"), true);
  assert.equal(isExcludedFromPersistence(".env"), true);
  assert.equal(isExcludedFromPersistence("keys/server.pem"), true);
  assert.equal(isExcludedFromPersistence("src/app/page.tsx"), false);
  assert.equal(isExcludedFromPersistence("package.json"), false);
});

test("redacts E2B keys and strips control-plane env vars from sandboxes", () => {
  const leaked = "token=e2b_abc123XYZ_secret and kado=kado_live_999";
  const redacted = redactRuntimeSecrets(leaked);
  assert.equal(redacted.includes("e2b_abc123XYZ_secret"), false);
  assert.equal(redacted.includes("kado_live_999"), false);

  const sanitized = sanitizeSandboxEnv({
    NODE_ENV: "development",
    E2B_API_KEY: "should-strip",
    KADO_API_KEY: "should-strip",
    SUPABASE_SECRET_KEY: "should-strip",
    PORT: "3000",
  });
  assert.deepEqual(sanitized, { NODE_ENV: "development", PORT: "3000" });
});

test("enforces E2B Hobby plan limits and budget protection", () => {
  const cfg = getCloudBudgetConfig({});
  assert.equal(cfg.maxConcurrentGlobal, E2B_HOBBY_LIMITS.maxConcurrentSandboxes);
  assert.equal(cfg.maxConcurrentPerUser, 1);
  assert.ok(cfg.maxSessionSeconds <= E2B_HOBBY_LIMITS.maxSessionSeconds);

  const overBudget = evaluateBudgetStatus({
    config: cfg,
    dailyUsedSeconds: cfg.dailyComputeLimitSeconds,
    monthlyUsedSeconds: 100,
    activeGlobalCount: 0,
    activeUserCount: 0,
  });
  assert.equal(overBudget.budgetExceeded, true);
  assert.equal(overBudget.measurementSource, "estimated");

  const fullCapacity = evaluateBudgetStatus({
    config: cfg,
    dailyUsedSeconds: 0,
    monthlyUsedSeconds: 0,
    activeGlobalCount: 10,
    activeUserCount: 0,
  });
  assert.equal(fullCapacity.capacityExhausted, true);

  assert.equal(isApproachingExpiry(Date.now() + 60_000), true);
  assert.equal(isApproachingExpiry(Date.now() + 30 * 60_000), false);
  assert.equal(isIdlePastThreshold(Date.now() - 700_000, 600), true);
  assert.equal(isIdlePastThreshold(Date.now() - 60_000, 600), false);
});

test("detects Node.js and Python dependencies and flags high-risk commands", async () => {
  const pnpmProj = await detectDependencies([
    { path: "package.json", content: '{"scripts":{"dev":"vite"}}' },
    { path: "pnpm-lock.yaml", content: "lockfileVersion: '9.0'" },
  ]);
  assert.equal(pnpmProj.ecosystem, "node");
  assert.equal(pnpmProj.packageManager, "pnpm");
  assert.equal(pnpmProj.installCommand, "pnpm install --frozen-lockfile");
  assert.ok(pnpmProj.lockfileHash);

  const pyProj = await detectDependencies([
    { path: "requirements.txt", content: "fastapi==0.115.0\nuvicorn==0.30.0\n" },
  ]);
  assert.equal(pyProj.ecosystem, "python");
  assert.equal(pyProj.packageManager, "pip");
  assert.equal(pyProj.requiresVirtualEnv, true);

  assert.equal(isHighRiskCommand("rm -rf /").risk, true);
  assert.equal(isHighRiskCommand("sudo apt install foo").risk, true);
  assert.equal(isHighRiskCommand("npm install lucide-react").risk, false);
});

test("detects framework dev server commands and ports accurately", () => {
  const vite = detectPreviewConfig([
    { path: "package.json", content: '{"devDependencies":{"vite":"^6.0.0"}}' },
  ]);
  assert.equal(vite.framework, "vite");
  assert.equal(vite.port, 5173);

  const next = detectPreviewConfig([
    { path: "package.json", content: '{"dependencies":{"next":"16.5.3"}}' },
  ]);
  assert.equal(next.framework, "nextjs");
  assert.equal(next.port, 3000);

  const fastapi = detectPreviewConfig([
    { path: "main.py", content: "from fastapi import FastAPI\napp = FastAPI()" },
  ]);
  assert.equal(fastapi.framework, "fastapi");
  assert.equal(fastapi.port, 8000);

  const stat = detectPreviewConfig([
    { path: "index.html", content: "<h1>Hello</h1>" },
  ]);
  assert.equal(stat.framework, "static");
  assert.equal(stat.port, 4173);
});

test("builds preview URLs and decodes Connect-RPC command envelopes", () => {
  assert.equal(
    buildE2BPreviewUrl("sbx-123", 5173, "e2b.app"),
    "https://5173-sbx-123.e2b.app",
  );
  const raw = concatBytes([
    makeConnectFrame({ event: { start: { pid: 42 } } }),
    makeConnectFrame({ event: { data: { stdout: btoa("hello linux\n") } } }),
    makeConnectFrame({ event: { end: { exitCode: 0 } } }),
  ]);
  const frames = decodeConnectEnvelopes(raw);
  assert.equal(frames.length, 3);
  assert.equal(frames[0].data.event.start.pid, 42);
  assert.equal(frames[2].data.event.end.exitCode, 0);
});

test("atomic acquisition prevents duplicate provisioning & enforces per-user isolation", async () => {
  _resetMemoryCloudPersistenceForTests();
  const a1 = await acquireSandboxSlot(null, {
    userId: "user-1",
    projectId: "proj-a",
    templateId: "base",
    maxGlobal: 10,
    maxPerUser: 1,
  });
  assert.equal(a1.acquired, true);

  const dup = await acquireSandboxSlot(null, {
    userId: "user-1",
    projectId: "proj-a",
    templateId: "base",
    maxGlobal: 10,
    maxPerUser: 1,
  });
  assert.equal(dup.acquired, false);
  assert.equal(dup.reason, "already_active");

  const secondProj = await acquireSandboxSlot(null, {
    userId: "user-1",
    projectId: "proj-b",
    templateId: "base",
    maxGlobal: 10,
    maxPerUser: 1,
  });
  assert.equal(secondProj.acquired, false);
  assert.equal(secondProj.reason, "user_capacity_exhausted");

  const otherUser = await acquireSandboxSlot(null, {
    userId: "user-2",
    projectId: "proj-a",
    templateId: "base",
    maxGlobal: 10,
    maxPerUser: 1,
  });
  assert.equal(otherUser.acquired, true);

  const usage = await checkAndRecordUsage(null, {
    userId: "user-1",
    projectId: "proj-a",
    sandboxId: null,
    computeSeconds: 500,
    operation: "test",
    dailyLimitSeconds: 400,
    monthlyLimitSeconds: 1000,
  });
  assert.equal(usage.allowed, false);

  const saved = await saveCloudCheckpoint(null, {
    userId: "user-1",
    projectId: "proj-a",
    label: "snap",
    files: [
      { path: "index.html", content: "<h1>Hi</h1>", size: 11 },
      { path: ".env", content: "SECRET=123", size: 10 },
      { path: "node_modules/a/index.js", content: "x", size: 1 },
    ],
  });
  assert.equal(saved.fileCount, 1);
  const loaded = await loadCloudCheckpoint(null, "user-1", "proj-a", saved.checkpointId);
  assert.ok(loaded.files["index.html"]);
  assert.equal(loaded.files[".env"], undefined);
});

test("CloudRuntimeManager orchestrates mocked adapter lifecycle & preserves Kado", async () => {
  _resetMemoryCloudPersistenceForTests();
  let killed = false;
  const files = new Map();

  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/sandboxes") && init.method === "POST") {
      return new Response(
        JSON.stringify({
          sandboxID: "sbx-mock-1",
          templateID: "base",
          state: "running",
          domain: "e2b.app",
          envdAccessToken: "tok-internal-only",
          startedAt: new Date().toISOString(),
          endAt: new Date(Date.now() + 1800_000).toISOString(),
        }),
        { status: 201 },
      );
    }
    if (u.endsWith("/health") && init.method === "GET") {
      return new Response(null, { status: 204 });
    }
    if (u.includes("/sandboxes/sbx-mock-1") && init.method === "GET") {
      return new Response(
        JSON.stringify({
          sandboxId: "sbx-mock-1",
          templateId: "base",
          state: killed ? "terminated" : "running",
          domain: "e2b.app",
          startedAt: new Date().toISOString(),
          endAt: new Date(Date.now() + 1800_000).toISOString(),
        }),
        { status: 200 },
      );
    }
    if (u.includes("/sandboxes/sbx-mock-1") && init.method === "DELETE") {
      killed = true;
      return new Response(null, { status: 204 });
    }
    if (u.includes("/process.Process/Start")) {
      const bodyText = new TextDecoder().decode(init.body.slice(5));
      const parsed = JSON.parse(bodyText);
      const cmd = parsed.process.args?.[1] ?? "";
      let stdout = "ok\n";
      if (cmd.includes("UNAME=")) {
        stdout = "UNAME=Linux 6.1 x86_64\nARCH=x86_64\nBASH=1\nNODE=v22.0.0\nNPM=10.0.0\nPY=3.12.0\nPIP=1\nGIT=2.45.0\nDISK_MB=9000\nMEM_MB=1024\n";
      } else if (cmd.includes("stat -c")) {
        stdout = "12\n";
      } else if (cmd.includes("find ")) {
        stdout = "f\t12\t1700000000\tapp.js\n";
      } else if (cmd.includes("echo hello")) {
        stdout = "hello\n";
      }
      const encoded = concatBytes([
        makeConnectFrame({ event: { start: { pid: 101 } } }),
        makeConnectFrame({ event: { data: { stdout: btoa(stdout) } } }),
        makeConnectFrame({ event: { end: { exitCode: 0 } } }),
      ]);
      return new Response(encoded, { status: 200 });
    }
    if (u.includes("/files?path=")) {
      const filePath = new URL(u).searchParams.get("path");
      if (init.method === "POST") {
        files.set(filePath, "console.log('hi')");
        return new Response("ok", { status: 200 });
      }
      return new Response(files.get(filePath) ?? "console.log('hi')", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const adapter = new E2BAdapter({
    config: { apiKey: "e2b_test_fake", apiUrl: "https://api.e2b.app", domain: "e2b.app" },
    fetchImpl: mockFetch,
  });
  const manager = new CloudRuntimeManager({ adapter });
  const ctx = { userId: "user-qa", projectId: "proj-qa", supabase: null };

  const created = await executeCloudRuntimeTool(manager, ctx, "create_workspace", {
    projectId: "proj-qa",
  });
  assert.equal(created.ok, true);
  assert.equal(created.state, "ready");
  assert.equal(created.data.record.capabilities.node, true);
  // Ensure envdAccessToken is never leaked into serialized result
  assert.equal(JSON.stringify(created).includes("tok-internal-only"), false);

  const written = await executeCloudRuntimeTool(manager, ctx, "write_file", {
    projectId: "proj-qa",
    path: "app.js",
    content: "console.log('hi')",
  });
  assert.equal(written.ok, true);

  const exec = await executeCloudRuntimeTool(manager, ctx, "execute_command", {
    projectId: "proj-qa",
    command: "echo hello",
  });
  assert.equal(exec.ok, true);
  assert.equal(exec.data.stdout.trim(), "hello");

  const saved = await executeCloudRuntimeTool(manager, ctx, "save_workspace", {
    projectId: "proj-qa",
  });
  assert.equal(saved.ok, true);

  const terminated = await executeCloudRuntimeTool(manager, ctx, "terminate_workspace", {
    projectId: "proj-qa",
  });
  assert.equal(terminated.ok, true);
  assert.equal(terminated.state, "terminated");
  assert.equal(killed, true);

  // Kado remains sole AI provider
  const providers = providerCapabilities();
  assert.equal(providers[0].id, "kado");
  assert.equal(providers.some((p) => p.id === "openrouter"), false);
});

test("migration SQL exists and includes RLS + atomic RPCs", () => {
  const sqlPath = path.resolve("supabase/migrations/20261224020000_cloud_runtime.sql");
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /create table if not exists public\.cloud_sandboxes/);
  assert.match(sql, /create table if not exists public\.cloud_usage_ledger/);
  assert.match(sql, /create table if not exists public\.cloud_checkpoints/);
  assert.match(sql, /create table if not exists public\.cloud_audit_log/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /public\.cloud_sandbox_acquire/);
  assert.match(sql, /public\.cloud_sandbox_transition/);
  assert.match(sql, /public\.cloud_usage_check_and_record/);
});

test("Phase 6.1.3: normalizes real sandboxID, waits for envd health, cleans up failed sandboxes", async () => {
  _resetMemoryCloudPersistenceForTests();
  let healthCalls = 0;
  let killedId = null;

  const adapter = new E2BAdapter({
    config: { apiKey: "e2b_test_key", apiUrl: "https://api.e2b.app", domain: "e2b.app" },
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (u.endsWith("/sandboxes") && init.method === "POST") {
        // Real E2B REST API returns sandboxID (capital ID), NOT sandboxId.
        return new Response(
          JSON.stringify({
            sandboxID: "sbx-real-format-99",
            templateID: "base",
            domain: "e2b.app",
            envdAccessToken: "tok-secret-99",
            startedAt: new Date().toISOString(),
            endAt: new Date(Date.now() + 1800_000).toISOString(),
          }),
          { status: 201 },
        );
      }
      if (u.includes("49983-sbx-real-format-99.e2b.app/health")) {
        healthCalls += 1;
        return new Response(null, { status: healthCalls === 1 ? 502 : 204 });
      }
      if (u.includes("/sandboxes/sbx-real-format-99") && init.method === "DELETE") {
        killedId = "sbx-real-format-99";
        return new Response(null, { status: 204 });
      }
      if (u.includes("/process.Process/Start")) {
        throw new TypeError("simulated network reset");
      }
      return new Response("unexpected", { status: 500 });
    },
  });

  const info = await adapter.createSandbox();
  assert.equal(info.sandboxId, "sbx-real-format-99");
  assert.equal(info.templateId, "base");

  const ready = await adapter.waitForReady(info, 5000);
  assert.equal(ready, true);
  assert.equal(healthCalls, 2);

  await assert.rejects(
    () => adapter.runCommand(info, { command: "echo ORIVELO_RUNTIME_OK" }),
    /TypeError: simulated network reset/,
  );

  // CloudRuntimeManager cleans up sandbox if post-create step fails
  const manager = new CloudRuntimeManager({ adapter });
  await assert.rejects(
    () => manager.ensureWorkspace({ userId: "u-clean", projectId: "p-clean", supabase: null }),
  );
  assert.equal(killedId, "sbx-real-format-99");
});
