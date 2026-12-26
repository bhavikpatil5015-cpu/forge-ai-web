import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import "fake-indexeddb/auto";

import {
  LINUX_NETWORK_LIMITS,
  ALLOWED_NETWORK_HOSTS,
  isPrivateOrLiteralHost,
  validateRelayUrl,
  validateRedirectTarget,
  validatePackageName,
  ACTIVE_LINUX_DISTRIBUTION,
  TARGET_PHASE2_DISTRIBUTION,
  LINUX_DISTRIBUTIONS,
  PersistentPackageCache,
  makePackageCacheKey,
  resolvePackageDependencies,
  OriveloPackageManager,
  OriveloRelayNetworkAdapter,
  computeSha256Hex,
} from "../src/lib/linux-engine/index.ts";

const root = process.cwd();

test("Phase 2 security: blocks SSRF, loopback, private IPs, metadata, non-HTTPS, and unauthorized hosts", () => {
  // Blocked hosts / SSRF vectors
  const blocked = [
    "http://dl-cdn.alpinelinux.org/alpine/v3.20/main/x86/",
    "https://localhost/api",
    "https://127.0.0.1/secret",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/internal",
    "https://192.168.1.1/admin",
    "https://[::1]/loopback",
    "https://0x7f000001/hex",
    "https://metadata.google.internal/computeMetadata/v1/",
    "https://dl-cdn.alpinelinux.org:8443/pkg",
    "https://user:pass@dl-cdn.alpinelinux.org/pkg",
    "https://evil-attacker.example/malware.apk",
  ];
  for (const url of blocked) {
    assert.equal(validateRelayUrl(url).ok, false, `Expected blocked: ${url}`);
  }

  assert.equal(isPrivateOrLiteralHost("127.0.0.1"), true);
  assert.equal(isPrivateOrLiteralHost("service.local"), true);
  assert.equal(isPrivateOrLiteralHost("dl-cdn.alpinelinux.org"), false);

  // Allowed package / repo hosts
  const allowed = [
    "https://dl-cdn.alpinelinux.org/alpine/v3.20/main/x86/APKINDEX.tar.gz",
    "https://registry.npmjs.org/zod",
    "https://pypi.org/pypi/requests/json",
    "https://files.pythonhosted.org/packages/example.whl",
    "https://github.com/copy/v86/archive/refs/heads/master.zip",
    "https://codeload.github.com/copy/v86/tar.gz/refs/heads/master",
  ];
  for (const url of allowed) {
    assert.equal(validateRelayUrl(url).ok, true, `Expected allowed: ${url}`);
  }
  assert.ok(ALLOWED_NETWORK_HOSTS.size >= 7);

  // Redirect hop re-validation
  const origin = new URL("https://github.com/org/repo/archive/main.zip");
  assert.equal(
    validateRedirectTarget(origin, "https://codeload.github.com/org/repo/zip/main").ok,
    true,
  );
  assert.equal(
    validateRedirectTarget(origin, "http://169.254.169.254/latest/meta-data/").ok,
    false,
  );
  assert.equal(
    validateRedirectTarget(origin, "https://unauthorized.example/file").ok,
    false,
  );

  // Package name sanitization
  assert.equal(validatePackageName("python3"), "python3");
  assert.equal(validatePackageName("@types/node"), "@types/node");
  assert.equal(validatePackageName("git; rm -rf /"), null);
  assert.equal(validatePackageName("../evil"), null);
});

test("Phase 2 distribution audit: preserves Buildroot default and targets 32-bit Alpine x86", () => {
  assert.equal(ACTIVE_LINUX_DISTRIBUTION.id, "buildroot-5.6-i686");
  assert.equal(ACTIVE_LINUX_DISTRIBUTION.packageManager, "none");
  assert.equal(TARGET_PHASE2_DISTRIBUTION.id, "alpine-3.25-x86");
  assert.equal(TARGET_PHASE2_DISTRIBUTION.packageManager, "apk");
  assert.equal(TARGET_PHASE2_DISTRIBUTION.architecture, "i686 (32-bit x86)");
  assert.equal(TARGET_PHASE2_DISTRIBUTION.supportsPackages.nodejs, true);
  assert.equal(TARGET_PHASE2_DISTRIBUTION.supportsPackages.python3, true);
  assert.equal(TARGET_PHASE2_DISTRIBUTION.supportsPackages.git, true);
  assert.equal(TARGET_PHASE2_DISTRIBUTION.supportsPackages.gcc, true);
  assert.ok(LINUX_DISTRIBUTIONS.length >= 3);
});

test("Phase 2 package cache: SHA-256 verification, deduplication, and LRU eviction", async () => {
  const cache = new PersistentPackageCache({
    maxBytes: 100,
    maxArtifactBytes: 60,
  });
  await cache.clear();

  const dataA = new TextEncoder().encode("a".repeat(45)).buffer;
  const shaA = await computeSha256Hex(dataA);
  const keyA = makePackageCacheKey("curl", "8.9.0", "x86");

  // Rejects mismatched hash
  const bad = await cache.put({
    key: keyA,
    url: "https://dl-cdn.alpinelinux.org/curl.apk",
    packageName: "curl",
    version: "8.9.0",
    arch: "x86",
    data: dataA,
    expectedSha256: "0".repeat(64),
  });
  assert.equal(bad.ok, false);

  // Deduplicates concurrent fetches
  let fetches = 0;
  const fetcher = async () => {
    fetches += 1;
    await new Promise((r) => setTimeout(r, 15));
    return {
      url: "https://dl-cdn.alpinelinux.org/curl.apk",
      packageName: "curl",
      version: "8.9.0",
      arch: "x86",
      data: dataA,
      expectedSha256: shaA,
    };
  };
  const [r1, r2] = await Promise.all([
    cache.getOrFetch(keyA, fetcher),
    cache.getOrFetch(keyA, fetcher),
  ]);
  assert.equal(fetches, 1);
  assert.equal(r1.entry.sha256, shaA);
  assert.equal(r2.entry.sha256, shaA);

  // Evicts LRU entry when exceeding maxBytes (100)
  const dataB = new TextEncoder().encode("b".repeat(45)).buffer;
  const dataC = new TextEncoder().encode("c".repeat(45)).buffer;
  await cache.put({
    key: makePackageCacheKey("git", "2.45", "x86"),
    url: "https://dl-cdn.alpinelinux.org/git.apk",
    packageName: "git",
    version: "2.45",
    arch: "x86",
    data: dataB,
  });
  await cache.put({
    key: makePackageCacheKey("make", "4.4", "x86"),
    url: "https://dl-cdn.alpinelinux.org/make.apk",
    packageName: "make",
    version: "4.4",
    arch: "x86",
    data: dataC,
  });

  const stats = await cache.getStats();
  assert.ok(stats.totalBytes <= 100);
  await cache.clear();
});

test("Phase 2 package manager: resolves deps, refuses missing apk honestly, installs when apk present", async () => {
  const plan = resolvePackageDependencies(["npm", "git"], new Set(["openssl"]));
  assert.equal(plan.invalid.length, 0);
  assert.equal(plan.ordered.includes("openssl"), false);
  assert.ok(plan.ordered.indexOf("ca-certificates") < plan.ordered.indexOf("nodejs"));
  assert.ok(plan.ordered.indexOf("nodejs") < plan.ordered.indexOf("npm"));
  assert.ok(plan.ordered.indexOf("curl") < plan.ordered.indexOf("git"));

  const pm = new OriveloPackageManager();

  // Buildroot guest has no apk/apt — must fail honestly (no fake install)
  const noPmRes = await pm.install(
    {
      async exec() {
        return { ok: true, exitCode: 0, stdout: "none" };
      },
    },
    ["git"],
  );
  assert.equal(noPmRes.ok, false);
  assert.match(noPmRes.reason ?? "", /no package manager/i);

  // Alpine guest with apk succeeds and skips duplicates on second call
  const calls = [];
  const alpineExec = {
    async exec(cmd) {
      calls.push(cmd);
      if (cmd.includes("command -v apk")) {
        return { ok: true, exitCode: 0, stdout: "apk" };
      }
      return { ok: true, exitCode: 0, stdout: "OK" };
    },
  };
  const ok1 = await pm.install(alpineExec, ["zip"]);
  assert.equal(ok1.ok, true);
  assert.deepEqual(ok1.installed, ["zip"]);

  const ok2 = await pm.install(alpineExec, ["zip"]);
  assert.equal(ok2.ok, true);
  assert.deepEqual(ok2.installed, []);
  assert.deepEqual(ok2.skipped, ["zip"]);
  assert.equal(calls.filter((c) => c.startsWith("apk add")).length, 1);
});

test("Phase 2 relay adapter & route enforce auth, origin checks, and forbid open proxy", async () => {
  const adapter = new OriveloRelayNetworkAdapter();
  const badConnect = await adapter.connect({
    mode: "wss-relay",
    allowPublicTargets: true,
  });
  assert.equal(badConnect.ok, false);

  const okConnect = await adapter.connect({ mode: "wss-relay" });
  assert.equal(okConnect.ok, true);

  const blocked = await adapter.fetchAllowed("https://169.254.169.254/latest/meta-data/");
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 403);
  assert.equal(adapter.getStats().errors, 1);
  assert.ok(LINUX_NETWORK_LIMITS.maxResponseBytes <= 8 * 1024 * 1024);

  const routeSource = fs.readFileSync(
    path.join(root, "src/app/api/linux/net/route.ts"),
    "utf8",
  );
  assert.equal(routeSource.includes("await identity(req)"), true);
  assert.equal(routeSource.includes("export const GET = route("), true);
  assert.equal(routeSource.includes('redirect: "manual"'), true);
  assert.equal(routeSource.includes("validateRedirectTarget"), true);
});

test("Linux relay supplies the account guard without forwarding credentials upstream", async () => {
  const anonymous = new OriveloRelayNetworkAdapter();
  assert.equal((await anonymous.fetchAllowed("https://registry.npmjs.org/is-number/latest")).status, 401);
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(url, /^\/api\/linux\/net\?url=/);
    assert.equal(init.headers["x-forge-user"], "qa-account");
    assert.equal(init.credentials, "same-origin");
    return new Response("{}", { status: 200 });
  };
  try {
    const adapter = new OriveloRelayNetworkAdapter("/api/linux/net", "qa-account");
    await adapter.connect({ mode: "wss-relay" });
    assert.equal((await adapter.fetchAllowed("https://registry.npmjs.org/is-number/latest")).ok, true);
    assert.throws(() => new OriveloRelayNetworkAdapter("https://evil.example", "qa-account"));
  } finally { globalThis.fetch = original; }
});
