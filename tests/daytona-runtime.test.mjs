import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_DAYTONA_WORKSPACE_ROOT,
  DaytonaClient,
  DaytonaError,
  buildCreateSandboxPayload,
  detectInstallCommand,
  detectTestCommand,
  getDaytonaConfig,
  isDaytonaConfigured,
  isValidDaytonaDomain,
  isValidDaytonaPreviewUrl,
  redactDaytonaSecrets,
  resolveSafeWorkspacePath,
} from "../src/server/daytona.ts";
import {
  deleteProjectSandbox,
  ensureProjectSandbox,
  executeInProjectSandbox,
  getProjectPreviewLink,
  getProjectRuntimeStatus,
  installProjectDependencies,
  resetIsolateDaytonaStateForTests,
  runProjectTestsInSandbox,
  stopProjectSandbox,
  syncProjectFilesToSandbox,
} from "../src/server/daytona-bridge.ts";
import { classifyError } from "../src/lib/engine/self-heal.ts";
import { buildOriveloSystemPrompt } from "../src/lib/system-context.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

function makeMockDaytonaFetch() {
  const calls = [];
  const sandboxes = new Map();
  const files = new Map();

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method ?? "GET").toUpperCase();
    calls.push({ url: String(url), method, headers: init.headers, body: init.body });

    // Require Bearer auth header
    const auth =
      init.headers instanceof Headers
        ? init.headers.get("Authorization")
        : init.headers?.Authorization;
    if (!auth || !auth.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    }

    // POST /api/sandbox — create (enforce real Daytona snapshot vs resources rule)
    if (method === "POST" && u.pathname === "/api/sandbox") {
      const payload = JSON.parse(String(init.body ?? "{}"));
      const hasResources =
        payload.cpu !== undefined ||
        payload.memory !== undefined ||
        payload.disk !== undefined ||
        payload.resources !== undefined;
      if ((payload.snapshot || !payload.image) && hasResources) {
        return new Response(
          JSON.stringify({
            message: "Cannot specify Sandbox resources when using a snapshot",
          }),
          { status: 400 },
        );
      }
      const id = `sbx-${Math.random().toString(36).slice(2, 10)}`;
      const record = {
        id,
        name: payload.name,
        state: "started",
        cpu: payload.cpu,
        memory: payload.memory,
        disk: payload.disk,
        autoStopInterval: payload.autoStopInterval,
        autoArchiveInterval: payload.autoArchiveInterval,
        autoDeleteInterval: payload.autoDeleteInterval,
        labels: payload.labels,
        toolboxProxyUrl: `https://proxy.app.daytona.io/toolbox/${id}`,
      };
      sandboxes.set(id, record);
      return new Response(JSON.stringify(record), { status: 201 });
    }

    // GET /api/sandbox — list
    if (method === "GET" && u.pathname === "/api/sandbox") {
      return new Response(JSON.stringify(Array.from(sandboxes.values())), { status: 200 });
    }

    // GET /api/sandbox/:id
    const getMatch = u.pathname.match(/^\/api\/sandbox\/([^/]+)$/);
    if (method === "GET" && getMatch) {
      const sb = sandboxes.get(getMatch[1]);
      if (!sb) return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
      return new Response(JSON.stringify(sb), { status: 200 });
    }

    // POST /api/sandbox/:id/start
    const startMatch = u.pathname.match(/^\/api\/sandbox\/([^/]+)\/start$/);
    if (method === "POST" && startMatch) {
      const sb = sandboxes.get(startMatch[1]);
      if (!sb) return new Response("Not found", { status: 404 });
      sb.state = "started";
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    // POST /api/sandbox/:id/stop
    const stopMatch = u.pathname.match(/^\/api\/sandbox\/([^/]+)\/stop$/);
    if (method === "POST" && stopMatch) {
      const sb = sandboxes.get(stopMatch[1]);
      if (!sb) return new Response("Not found", { status: 404 });
      sb.state = "stopped";
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    // DELETE /api/sandbox/:id
    if (method === "DELETE" && getMatch) {
      sandboxes.delete(getMatch[1]);
      return new Response("", { status: 204 });
    }

    // GET /api/sandbox/:id/toolbox-proxy-url
    const tbMatch = u.pathname.match(/^\/api\/sandbox\/([^/]+)\/toolbox-proxy-url$/);
    if (method === "GET" && tbMatch) {
      return new Response(
        JSON.stringify({ url: `https://proxy.app.daytona.io/toolbox/${tbMatch[1]}` }),
        { status: 200 },
      );
    }

    // GET /api/sandbox/:id/ports/:port/signed-preview-url
    const prevMatch = u.pathname.match(
      /^\/api\/sandbox\/([^/]+)\/ports\/(\d+)\/signed-preview-url$/,
    );
    if (method === "GET" && prevMatch) {
      return new Response(
        JSON.stringify({
          url: `https://${prevMatch[2]}-signedtoken.${prevMatch[1]}.proxy.daytona.works`,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        }),
        { status: 200 },
      );
    }

    // Toolbox: POST /toolbox/:id/process/execute
    const execMatch = u.pathname.match(/^\/toolbox\/([^/]+)\/process\/execute$/);
    if (method === "POST" && execMatch) {
      const payload = JSON.parse(String(init.body ?? "{}"));
      return new Response(
        JSON.stringify({
          exitCode: 0,
          result: `executed:${payload.command}`,
          stdout: `executed:${payload.command}`,
          stderr: "",
        }),
        { status: 200 },
      );
    }

    // Toolbox: POST /toolbox/:id/files/folder
    const folderMatch = u.pathname.match(/^\/toolbox\/([^/]+)\/files\/folder$/);
    if (method === "POST" && folderMatch) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    // Toolbox: POST /toolbox/:id/files/upload
    const uploadMatch = u.pathname.match(/^\/toolbox\/([^/]+)\/files\/upload$/);
    if (method === "POST" && uploadMatch) {
      const targetPath = u.searchParams.get("path") ?? "";
      files.set(`${uploadMatch[1]}:${targetPath}`, "uploaded");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    // Toolbox: GET /toolbox/:id/files/download
    const downloadMatch = u.pathname.match(/^\/toolbox\/([^/]+)\/files\/download$/);
    if (method === "GET" && downloadMatch) {
      const targetPath = u.searchParams.get("path") ?? "";
      const val = files.get(`${downloadMatch[1]}:${targetPath}`) ?? "hello world";
      return new Response(val, { status: 200 });
    }

    // Toolbox: GET /toolbox/:id/files
    const listFilesMatch = u.pathname.match(/^\/toolbox\/([^/]+)\/files$/);
    if (method === "GET" && listFilesMatch) {
      return new Response(
        JSON.stringify([{ name: "index.ts", isDir: false, size: 42 }]),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ message: `Unhandled ${method} ${u.pathname}` }), {
      status: 404,
    });
  };

  return { fetchImpl, calls, sandboxes, files };
}

test("Daytona config, secret redaction, and domain/URL validation", () => {
  const prev = process.env.DAYTONA_API_KEY;
  try {
    delete process.env.DAYTONA_API_KEY;
    assert.equal(isDaytonaConfigured(), false);

    process.env.DAYTONA_API_KEY = "dtn_super_secret_token_value_12345";
    assert.equal(isDaytonaConfigured(), true);

    const cfg = getDaytonaConfig();
    assert.equal(cfg.apiUrl, "https://app.daytona.io/api");
    assert.equal(cfg.autoStopMinutes, 15);
    assert.equal(cfg.cpu, 1);
    assert.equal(cfg.memoryGb, 2);
    assert.equal(cfg.diskGb, 10);

    const redacted = redactDaytonaSecrets(
      "Error with dtn_super_secret_token_value_12345 and x-daytona-preview-token: tok123",
    );
    assert.equal(redacted.includes("dtn_super_secret_token_value_12345"), false);
    assert.equal(redacted.includes("tok123"), false);

    assert.equal(isValidDaytonaDomain("3000-abc.proxy.daytona.works"), true);
    assert.equal(isValidDaytonaDomain("3000-abc.proxy.daytona.work"), true);
    assert.equal(isValidDaytonaDomain("evil.example.com"), false);
    assert.equal(
      isValidDaytonaPreviewUrl("https://3000-tok.sbx.proxy.daytona.works"),
      true,
    );
    assert.equal(
      isValidDaytonaPreviewUrl("http://3000-tok.sbx.proxy.daytona.works"),
      false,
    );
    assert.equal(isValidDaytonaPreviewUrl("https://evil.example.com"), false);
  } finally {
    if (prev === undefined) delete process.env.DAYTONA_API_KEY;
    else process.env.DAYTONA_API_KEY = prev;
  }
});

test("Daytona workspace path validation blocks traversal and sensitive files", () => {
  assert.equal(
    resolveSafeWorkspacePath("src/app.ts"),
    `${DEFAULT_DAYTONA_WORKSPACE_ROOT}/src/app.ts`,
  );
  assert.throws(() => resolveSafeWorkspacePath("../etc/passwd"), DaytonaError);
  assert.throws(() => resolveSafeWorkspacePath(".env"), DaytonaError);
  assert.throws(() => resolveSafeWorkspacePath("/etc/shadow"), DaytonaError);
});

test("Daytona full lifecycle: create, restore stopped, exec, file sync, install, test, preview, stop, delete", async () => {
  resetIsolateDaytonaStateForTests();
  const mock = makeMockDaytonaFetch();
  const client = new DaytonaClient(
    { apiKey: "dtn_test_key_1234567890", cpu: 1, memoryGb: 2, diskGb: 10 },
    mock.fetchImpl,
  );

  // Create on-demand
  const created = await ensureProjectSandbox("user-1", "proj-1", { client });
  assert.equal(created.restored, false);
  assert.equal(created.sandbox.state, "started");
  assert.equal(created.sandbox.autoStopInterval, 15);

  // Sync files
  const syncRes = await syncProjectFilesToSandbox(
    "user-1",
    "proj-1",
    [
      { path: "package.json", content: '{"scripts":{"test":"node --test"}}' },
      { path: "src/index.ts", content: "export const ok = true;" },
      { path: ".env", content: "SECRET=nope" },
    ],
    { client },
  );
  assert.deepEqual(syncRes.synced.sort(), ["package.json", "src/index.ts"]);
  assert.deepEqual(syncRes.skipped, [".env"]);
  assert.equal(syncRes.failed.length, 0);

  // Destructive command blocked without explicit approval
  await assert.rejects(
    () =>
      executeInProjectSandbox("user-1", "proj-1", "rm -rf /", { client }),
    (err) => err instanceof DaytonaError && err.category === "security",
  );

  // Normal command executes
  const execRes = await executeInProjectSandbox("user-1", "proj-1", "node -v", { client });
  assert.equal(execRes.result.exitCode, 0);
  assert.match(execRes.result.stdout, /executed:node -v/);

  // Install & test auto-detection
  const installRes = await installProjectDependencies(
    "user-1",
    "proj-1",
    ["pnpm-lock.yaml", "package.json"],
    { client },
  );
  assert.match(installRes.command, /pnpm install/);

  const testRes = await runProjectTestsInSandbox(
    "user-1",
    "proj-1",
    ["pnpm-lock.yaml", "package.json"],
    { packageJsonContent: '{"scripts":{"test":"node --test"}}', client },
  );
  assert.equal(testRes.command, "pnpm test");

  // Signed HTTPS preview URL
  const prevRes = await getProjectPreviewLink("user-1", "proj-1", 3000, { client });
  assert.equal(prevRes.preview.signed, true);
  assert.match(prevRes.preview.url, /^https:\/\/3000-.*\.proxy\.daytona\.works$/);

  // Stop & auto-restore on next call
  await stopProjectSandbox("user-1", "proj-1", { client });
  const stoppedStatus = await getProjectRuntimeStatus("user-1", "proj-1", { client });
  assert.equal(stoppedStatus.state, "stopped");

  const restored = await ensureProjectSandbox("user-1", "proj-1", { client });
  assert.equal(restored.restored, true);
  assert.equal(restored.sandbox.state, "started");

  // Cleanup delete
  await deleteProjectSandbox("user-1", "proj-1", { client });
  const afterDelete = await getProjectRuntimeStatus("user-1", "proj-1", { client });
  assert.equal(afterDelete.state, "idle");
});

test("detectInstallCommand and detectTestCommand cover Node and Python", () => {
  assert.match(detectInstallCommand(["package-lock.json"]) ?? "", /npm ci/);
  assert.match(detectInstallCommand(["requirements.txt"]) ?? "", /pip install -r/);
  assert.equal(detectInstallCommand(["README.md"]), null);
  assert.equal(detectTestCommand(["test_app.py"]), "pytest");
});

test("Self-Healing classifies Daytona Linux errors accurately", () => {
  assert.equal(classifyError("Error: EADDRINUSE: address already in use :::3000").category, "port_in_use");
  assert.equal(classifyError("bash: vitest: command not found").category, "command_not_found");
  assert.equal(classifyError("ERR_PNPM_FETCH_404 package missing").category, "dependency");
  assert.equal(classifyError("EACCES: permission denied, open '/root/x'").category, "permission");
  assert.equal(classifyError("Request timed out after 60000ms").category, "timeout");
});

test("System prompt reflects Daytona accurately without E2B references", () => {
  const configured = buildOriveloSystemPrompt({
    mode: "agent",
    prompt: "Is cloud runtime connected?",
    tools: { tavilyConfigured: false, browserEnabled: false, daytonaConfigured: true },
  });
  assert.match(configured, /Daytona Linux cloud runtime active/i);
  assert.doesNotMatch(configured, /E2B/i);

  const missing = buildOriveloSystemPrompt({
    mode: "agent",
    prompt: "Is cloud runtime connected?",
    tools: { tavilyConfigured: false, browserEnabled: false, daytonaConfigured: false },
  });
  assert.match(missing, /DAYTONA_API_KEY/i);
  assert.doesNotMatch(missing, /E2B/i);
});

test("No E2B dependencies or runtime imports remain in package.json or src/", () => {
  const pkg = fs.readFileSync(path.join(ROOT, "package.json"), "utf8");
  assert.doesNotMatch(pkg, /@?e2b/i);

  const daytonaSrc = fs.readFileSync(path.join(ROOT, "src/server/daytona.ts"), "utf8");
  // Pure Web fetch — no Node-only SDK imports
  assert.doesNotMatch(daytonaSrc, /(?:import|require)\s*\(?["'](?:@daytona\/sdk|node:|child_process)/);
  assert.doesNotMatch(daytonaSrc, /\be2b\b/i);
});

test("resolveToolboxBaseUrl appends sandboxId when Daytona returns base proxy URL without it", async () => {
  const requestedUrls = [];
  const client = new DaytonaClient(
    { apiKey: "dtn_test_key_root_cause_123456" },
    async (url) => {
      requestedUrls.push(String(url));
      const u = new URL(String(url));
      if (u.pathname === "/api/sandbox/sbx-real-1/toolbox-proxy-url") {
        // Real Daytona API response omits /{sandboxId}!
        return new Response(
          JSON.stringify({ url: "https://proxy.app.daytona.io/toolbox" }),
          { status: 200 },
        );
      }
      if (u.pathname === "/toolbox/sbx-real-1/work-dir") {
        return new Response(JSON.stringify({ dir: "/root" }), { status: 200 });
      }
      if (u.pathname === "/toolbox/sbx-real-1/files/folder") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (u.pathname === "/toolbox/sbx-real-1/files/upload") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    },
  );

  const base = await client.resolveToolboxBaseUrl("sbx-real-1");
  assert.equal(base, "https://proxy.app.daytona.io/toolbox/sbx-real-1");

  const wd = await client.resolveWorkspaceRoot("sbx-real-1");
  assert.equal(wd, "/root/workspace");

  await client.writeFile("sbx-real-1", "/root/workspace/src/app.js", "console.log(1);");
  assert.equal(
    requestedUrls.some((u) =>
      u.startsWith("https://proxy.app.daytona.io/toolbox/sbx-real-1/files/folder?path=%2Froot%2Fworkspace%2Fsrc"),
    ),
    true,
  );
  assert.equal(
    requestedUrls.some((u) =>
      u.startsWith("https://proxy.app.daytona.io/toolbox/sbx-real-1/files/upload?path=%2Froot%2Fworkspace%2Fsrc%2Fapp.js"),
    ),
    true,
  );
});

test("writeFile captures exact HTTP status and sanitized error body without leaking key", async () => {
  const secret = "dtn_leak_test_secret_999999";
  const client = new DaytonaClient(
    { apiKey: secret },
    async (url) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/toolbox-proxy-url")) {
        return new Response(
          JSON.stringify({ url: "https://proxy.app.daytona.io/toolbox" }),
          { status: 200 },
        );
      }
      if (u.pathname.endsWith("/files/folder")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (u.pathname.endsWith("/files/upload")) {
        return new Response(
          JSON.stringify({ message: `permission denied for ${secret}` }),
          { status: 403 },
        );
      }
      return new Response("Not found", { status: 404 });
    },
  );

  await assert.rejects(
    () => client.writeFile("sbx-err-1", "/root/workspace/index.html", "<h1>hi</h1>"),
    (err) => {
      assert.equal(err instanceof DaytonaError, true);
      assert.equal(err.status, 403);
      assert.match(err.message, /HTTP 403/);
      assert.equal(err.message.includes(secret), false);
      assert.equal((err.responseBody ?? "").includes(secret), false);
      assert.equal(
        err.endpoint,
        "https://proxy.app.daytona.io/toolbox/sbx-err-1/files/upload",
      );
      return true;
    },
  );
});

test("Daytona createSandbox payload omits resources for snapshot/default and includes capped resources only for custom image", () => {
  const baseCfg = getDaytonaConfig({ apiKey: "dtn_test_key_1234567890" });

  // 1. Default (no image, no explicit snapshot) -> uses Daytona default snapshot; must omit resources
  const defaultPayload = buildCreateSandboxPayload(baseCfg, { language: "typescript" });
  assert.equal("cpu" in defaultPayload, false);
  assert.equal("memory" in defaultPayload, false);
  assert.equal("disk" in defaultPayload, false);
  assert.equal("resources" in defaultPayload, false);
  assert.equal(defaultPayload.autoStopInterval, 15);

  // 2. Explicit snapshot -> includes snapshot and omits all resources
  const snapCfg = getDaytonaConfig({
    apiKey: "dtn_test_key_1234567890",
    snapshot: "daytona-small",
  });
  const snapPayload = buildCreateSandboxPayload(snapCfg, {
    cpu: 4,
    memoryGb: 8,
    diskGb: 20,
  });
  assert.equal(snapPayload.snapshot, "daytona-small");
  assert.equal("cpu" in snapPayload, false);
  assert.equal("memory" in snapPayload, false);
  assert.equal("disk" in snapPayload, false);
  assert.equal("resources" in snapPayload, false);

  // 3. Explicit custom image without snapshot -> includes credit-capped cpu/memory/disk
  const imgPayload = buildCreateSandboxPayload(baseCfg, {
    image: "node:22-slim",
    cpu: 4,
    memoryGb: 8,
    diskGb: 20,
  });
  assert.equal(imgPayload.image, "node:22-slim");
  assert.equal(imgPayload.cpu, 1);
  assert.equal(imgPayload.memory, 2);
  assert.equal(imgPayload.disk, 10);
});
