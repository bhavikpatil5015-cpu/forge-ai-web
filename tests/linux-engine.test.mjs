import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import "fake-indexeddb/auto";

import {
  DEFAULT_LINUX_ASSET_MANIFEST,
  LINUX_LIMITS,
  RUNTIME_EVALUATION_MATRIX,
  classifyMemoryPressure,
  computeMemoryBudget,
  validateAssetManifest,
  verifyAssetIntegrity,
  computeSha256Hex,
  createLinuxPersistenceStore,
  resetPersistenceConnectionCache,
  computeFileSyncDelta,
  validateVirtualPath,
  shellQuote,
  encodeBase64Utf8,
  decodeBase64Utf8,
  buildGuestWriteCommands,
  buildGuestDeleteCommand,
  LinuxVirtualFilesystem,
  TerminalOutputBatcher,
  frameShellCommand,
  CommandFrameParser,
  requiresExecutionConfirmation,
  stripAnsi,
  LinuxLifecycleTracker,
  makeSessionKey,
  registerActiveSession,
  enforceSingleActiveSession,
  disposeAllLinuxSessions,
  disabledLinuxNetworkAdapter,
  PHASE2_NETWORK_EVALUATION,
} from "../src/lib/linux-engine/index.ts";

const root = process.cwd();

test("Linux Engine: v86 evaluation matrix selects BSD-2-Clause, COOP/COEP-free, Cloudflare-friendly runtime", () => {
  const selected = RUNTIME_EVALUATION_MATRIX.filter((r) => r.selected);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, "v86");
  assert.equal(selected[0].openSource, true);
  assert.equal(selected[0].requiresCoopCoep, false);
  assert.equal(selected[0].cloudflareAssetFriendly, true);
  assert.equal(selected[0].androidChromeCompatible, true);
});

test("Linux Engine: memory budget stays safe for Android Chrome and low-RAM devices", () => {
  const lowRam = computeMemoryBudget({
    deviceMemoryGb: 2,
    isAndroid: true,
    isMobile: true,
  });
  assert.equal(lowRam.recommendedMemoryMb, 32);
  assert.equal(lowRam.maxMemoryMb, 48);

  const midAndroid = computeMemoryBudget({
    deviceMemoryGb: 4,
    isAndroid: true,
    isMobile: true,
  });
  assert.equal(midAndroid.recommendedMemoryMb, 48);
  assert.equal(midAndroid.maxMemoryMb, 64);

  const clamped = computeMemoryBudget({
    deviceMemoryGb: 4,
    isAndroid: true,
    isMobile: true,
    requestedMb: 1024,
  });
  assert.equal(clamped.recommendedMemoryMb, 64);

  const desktop = computeMemoryBudget({
    deviceMemoryGb: 16,
    isAndroid: false,
    isMobile: false,
  });
  assert.equal(desktop.recommendedMemoryMb, 96);
  assert.equal(desktop.maxMemoryMb, LINUX_LIMITS.maxMemoryMb);
});

test("Linux Engine: memory pressure classifier categorizes ratios accurately", () => {
  assert.equal(classifyMemoryPressure(null, null).level, "unknown");
  assert.equal(classifyMemoryPressure(100, 1000).level, "normal");
  assert.equal(classifyMemoryPressure(700, 1000).level, "moderate");
  assert.equal(classifyMemoryPressure(900, 1000).level, "critical");
});

test("Linux Engine: default asset manifest satisfies Cloudflare 25 MiB per-file limit", () => {
  const result = validateAssetManifest(DEFAULT_LINUX_ASSET_MANIFEST);
  assert.equal(result.ok, true, result.errors.join("; "));
  for (const asset of DEFAULT_LINUX_ASSET_MANIFEST.assets) {
    assert.ok(asset.expectedBytes <= LINUX_LIMITS.cloudflareMaxAssetBytes);
    assert.ok(asset.url.startsWith("/linux/"));
  }

  const badManifest = {
    ...DEFAULT_LINUX_ASSET_MANIFEST,
    assets: DEFAULT_LINUX_ASSET_MANIFEST.assets.map((a) =>
      a.id === "kernel"
        ? { ...a, expectedBytes: LINUX_LIMITS.cloudflareMaxAssetBytes + 1 }
        : a,
    ),
  };
  assert.equal(validateAssetManifest(badManifest).ok, false);
});

test("Linux Engine: SHA-256 asset integrity check accepts valid and rejects tampered buffers", async () => {
  const payload = new TextEncoder().encode("orivelo-wasm-payload").buffer;
  const hash = await computeSha256Hex(payload);
  const spec = {
    id: "wasm",
    file: "v86.wasm",
    url: "/linux/v86.wasm",
    expectedBytes: payload.byteLength,
    sha256: hash,
    license: "BSD-2-Clause",
    required: true,
  };
  assert.equal((await verifyAssetIntegrity(spec, payload)).ok, true);

  const tampered = new TextEncoder().encode("orivelo-wasm-tampered").buffer;
  const bad = await verifyAssetIntegrity(spec, tampered);
  assert.equal(bad.ok, false);
  assert.match(bad.error ?? "", /SHA-256 mismatch/);
});

test("Linux Engine: virtual path validation blocks traversal, absolute, and control escapes", () => {
  assert.equal(validateVirtualPath("src/index.ts"), "src/index.ts");
  assert.equal(validateVirtualPath("dir\\file.txt"), "dir/file.txt");
  assert.equal(validateVirtualPath("../etc/passwd"), null);
  assert.equal(validateVirtualPath("src/../../secret"), null);
  assert.equal(validateVirtualPath("/etc/shadow"), null);
  assert.equal(validateVirtualPath("C:\\Windows\\System32"), null);
  assert.equal(validateVirtualPath("file\0.js"), null);
  assert.equal(validateVirtualPath("a\nb.js"), null);
  assert.equal(validateVirtualPath(""), null);
  assert.equal(validateVirtualPath("a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r.txt"), null);
});

test("Linux Engine: UTF-8 base64 and POSIX shell command builders round-trip cleanly", () => {
  const sample = "hello 'world' \n line 2 🚀 café";
  const b64 = encodeBase64Utf8(sample);
  assert.equal(decodeBase64Utf8(b64), sample);
  assert.equal(shellQuote("it's"), `'it'\\''s'`);

  const cmds = buildGuestWriteCommands("src/app.js", "console.log('ok');\n");
  assert.ok(cmds && cmds.length >= 4);
  assert.match(cmds[0], /^mkdir -p '\/workspace\/src'/);
  assert.match(cmds[cmds.length - 1], /base64 -d/);
  assert.equal(buildGuestWriteCommands("../escape.js", "x"), null);
  assert.equal(buildGuestDeleteCommand("src/app.js"), "rm -f '/workspace/src/app.js'");
  assert.equal(buildGuestDeleteCommand("../etc/passwd"), null);
});

test("Linux Engine: IndexedDB persistence isolates scopes and persists incrementally across reloads", async () => {
  resetPersistenceConnectionCache();
  const storeA = createLinuxPersistenceStore(
    { userId: "user-1", projectId: "proj-a" },
    "indexeddb",
  );
  const storeB = createLinuxPersistenceStore(
    { userId: "user-2", projectId: "proj-a" },
    "indexeddb",
  );
  assert.equal(storeA.backend, "indexeddb");
  await storeA.clear();
  await storeB.clear();

  const fsA = new LinuxVirtualFilesystem(storeA);
  await fsA.init();
  const firstSync = await fsA.syncFromProject([
    { path: "README.md", content: "# Hello" },
    { path: "src/main.sh", content: "echo ok\n" },
    { path: "../blocked.txt", content: "nope" },
  ]);
  assert.equal(firstSync.delta.upserted.length, 2);
  assert.equal(firstSync.rejected.length, 1);

  // Second sync with only one changed file skips unchanged file.
  const secondSync = await fsA.syncFromProject([
    { path: "README.md", content: "# Hello" },
    { path: "src/main.sh", content: "echo updated\n" },
  ]);
  assert.equal(secondSync.delta.upserted.length, 1);
  assert.equal(secondSync.delta.upserted[0].path, "src/main.sh");
  assert.equal(secondSync.delta.unchangedCount, 1);

  // Simulate reload with a fresh VirtualFilesystem instance.
  const reloaded = new LinuxVirtualFilesystem(
    createLinuxPersistenceStore(
      { userId: "user-1", projectId: "proj-a" },
      "indexeddb",
    ),
  );
  await reloaded.init();
  assert.equal(reloaded.getFile("src/main.sh")?.content, "echo updated\n");

  // Confirm strict isolation from user-2.
  const fsB = new LinuxVirtualFilesystem(storeB);
  await fsB.init();
  assert.equal(fsB.listFiles().length, 0);

  fsA.dispose();
  reloaded.dispose();
  fsB.dispose();
  await storeA.clear();
  await storeB.clear();
});

test("Linux Engine: computeFileSyncDelta enforces single-file byte limit", () => {
  const prev = new Map();
  const oversized = "x".repeat(LINUX_LIMITS.maxFileBytes + 10);
  const { delta, rejected } = computeFileSyncDelta(
    prev,
    [{ path: "big.bin", content: oversized }],
    validateVirtualPath,
  );
  assert.equal(delta.upserted.length, 0);
  assert.equal(rejected.length, 1);
});

test("Linux Engine: TerminalOutputBatcher coalesces rapid chunks and flushes at byte limit", async () => {
  const flushed = [];
  const batcher = new TerminalOutputBatcher({
    flushIntervalMs: 10,
    maxBufferedBytes: 16,
    onFlush: (chunk) => flushed.push(chunk),
  });
  batcher.push("a");
  batcher.push("b");
  batcher.push("c");
  assert.equal(flushed.length, 0);
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(flushed, ["abc"]);

  // Immediate flush when buffer reaches maxBufferedBytes
  batcher.push("0123456789abcdef");
  assert.equal(flushed.length, 2);
  batcher.dispose();
});

test("Linux Engine: CommandFrameParser parses split markers, exit codes, pwd, and truncation", () => {
  const tokens = frameShellCommand("echo hi");
  const parser = new CommandFrameParser(tokens);

  const r1 = parser.feed(`noise\r\n${tokens.startMarker.slice(0, 8)}`);
  assert.equal(r1.finished, null);
  const r2 = parser.feed(`${tokens.startMarker.slice(8)}\nhello world\n`);
  assert.equal(r2.finished, null);
  const r3 = parser.feed(`${tokens.endMarker}:0:/workspace/app\n`);
  assert.ok(r3.finished);
  assert.equal(r3.finished.exitCode, 0);
  assert.equal(r3.finished.cwd, "/workspace/app");
  assert.equal(r3.finished.truncated, false);
  assert.equal((r2.delta + r3.delta).trim(), "hello world");

  // Output ceiling truncation guard
  const smallParser = new CommandFrameParser(tokens, 10);
  smallParser.feed(`${tokens.startMarker}\n`);
  const over = smallParser.feed("01234567890123456789");
  const end = smallParser.feed(`\n${tokens.endMarker}:1:/workspace\n`);
  assert.match(over.delta + end.delta, /output truncated/);
  assert.equal(end.finished?.exitCode, 1);
  assert.equal(end.finished?.truncated, true);

  assert.equal(stripAnsi("\x1b[32mok\x1b[0m"), "ok");
  assert.equal(requiresExecutionConfirmation("rm -rf /"), true);
  assert.equal(requiresExecutionConfirmation("ls -la"), false);
});

test("Linux Engine: lifecycle enforces single active session and recovery backoff cap", async () => {
  await disposeAllLinuxSessions();
  let disposedA = false;
  const keyA = makeSessionKey("u1", "p1");
  const keyB = makeSessionKey("u1", "p2");
  const tracker = new LinuxLifecycleTracker(keyA, 64, "indexeddb");
  registerActiveSession({
    sessionKey: keyA,
    getSnapshot: () => tracker.getSnapshot(),
    dispose: () => {
      disposedA = true;
    },
  });
  registerActiveSession({
    sessionKey: keyB,
    getSnapshot: () => tracker.getSnapshot(),
    dispose: () => {},
  });

  const count = await enforceSingleActiveSession(keyB);
  assert.equal(count, 1);
  assert.equal(disposedA, true);
  await disposeAllLinuxSessions();

  assert.equal(tracker.canAutoRecover(), true);
  assert.equal(tracker.nextRecoveryBackoffMs(), 1000);
  assert.equal(tracker.nextRecoveryBackoffMs(), 2000);
  assert.equal(tracker.canAutoRecover(), false);
  tracker.resetRecovery();
  assert.equal(tracker.canAutoRecover(), true);
});

test("Linux Engine: Phase 2 networking adapter stays honestly disabled with no open proxy", async () => {
  const caps = disabledLinuxNetworkAdapter.getCapabilities();
  assert.equal(caps.mode, "disabled");
  assert.equal(caps.available, false);
  assert.equal(caps.supportsDns, false);
  assert.equal(caps.supportsHttps, false);
  assert.equal(caps.supportsPackageManagers.apt, false);
  assert.equal(caps.supportsPackageManagers.apk, false);
  assert.equal(caps.supportsPackageManagers.npm, false);
  assert.equal(caps.supportsPackageManagers.pip, false);
  assert.equal(caps.supportsPackageManagers.git, false);
  const conn = await disabledLinuxNetworkAdapter.connect({ mode: "wss-relay" });
  assert.equal(conn.ok, false);
  assert.ok(PHASE2_NETWORK_EVALUATION.length >= 4);
});

test("Linux Engine: IDE integration preserves Daytona default and adds lazy linux-wasm session", () => {
  const ide = fs.readFileSync(
    path.join(root, "src/components/workspace/ide/ide-workspace.tsx"),
    "utf8",
  );
  const term = fs.readFileSync(
    path.join(root, "src/components/workspace/ide/ide-terminal.tsx"),
    "utf8",
  );
  const nextCfg = fs.readFileSync(path.join(root, "next.config.ts"), "utf8");

  assert.match(ide, /id:\s*"bash-1",\s*label:\s*"bash",\s*kind:\s*"bash"/);
  assert.match(ide, /id:\s*"linux-1",\s*label:\s*"linux \(local\)",\s*kind:\s*"linux-wasm"/);
  assert.equal(ide.includes('useState("bash-1")'), true);
  assert.equal(term.includes("Orivelo Linux Engine"), true);
  assert.equal(term.includes("requiresExecutionConfirmation"), true);
  assert.equal(nextCfg.includes('source: "/linux/:path*"'), true);
  assert.equal(nextCfg.includes("immutable"), true);
});

test("Linux Engine: installed public/linux/ assets match pinned SHA-256 manifest and Cloudflare 25 MiB limit", async () => {
  const manifestPath = path.join(root, "public/linux/manifest.json");
  assert.equal(fs.existsSync(manifestPath), true);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const check = validateAssetManifest(manifest);
  assert.equal(check.ok, true, check.errors.join("; "));
  for (const spec of manifest.assets) {
    const filePath = path.join(root, "public/linux", spec.file);
    assert.equal(fs.existsSync(filePath), true, `missing ${spec.file}`);
    const raw = fs.readFileSync(filePath);
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    assert.equal(raw.byteLength, spec.expectedBytes, `size mismatch for ${spec.file}`);
    const integrity = await verifyAssetIntegrity(spec, ab);
    assert.equal(integrity.ok, true, integrity.error);
  }
});
