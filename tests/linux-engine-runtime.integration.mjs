import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import "fake-indexeddb/auto";
import { OriveloLinuxRuntime } from "../src/lib/linux-engine/runtime.ts";

const { V86 } = createRequire(import.meta.url)("../public/linux/libv86.js");

// Only the transport is replaced: all shell commands execute inside the
// repository's real pinned v86 kernel, not a simulated filesystem or shell.
class LocalVmTransport {
  postMessage(msg) {
    const emit = data => this.onmessage?.({ data });
    if (msg.type === "boot") {
      this.vm = new V86({
        memory_size: msg.memoryMb * 1024 * 1024,
        vga_memory_size: 2 * 1024 * 1024,
        wasm_fn: async env => (await WebAssembly.instantiate(msg.assets.wasm, env)).instance.exports,
        bios: { buffer: msg.assets.bios },
        vga_bios: { buffer: msg.assets.vgabios },
        bzimage: { buffer: msg.assets.kernel },
        cmdline: msg.cmdline,
        filesystem: {},
        autostart: true,
        disable_speaker: true,
      });
      this.vm.add_listener("serial0-output-byte", byte => emit({ type: "serial-output", bytes: Uint8Array.of(byte) }));
      this.vm.add_listener("emulator-ready", () => emit({ type: "boot-complete", bootTimeMs: 1 }));
    } else if (msg.type === "stage-artifact") {
      this.vm.create_file("orivelo-transfer", new Uint8Array(msg.data)).then(() => emit({ type: "artifact-staged", id: msg.id }), error => emit({ type: "artifact-staged", id: msg.id, error: String(error) }));
    } else if (msg.type === "serial-send") this.vm.serial0_send(msg.data);
    else if (msg.type === "interrupt") this.vm.serial0_send("\x03");
  }
  terminate() { this.vm?.destroy(); this.vm = null; }
}

test("real v86: initial hydration, guest writes, reload, and IDE conflict", { timeout: 120_000 }, async () => {
  const originalFetch = globalThis.fetch;
  const originalWorker = globalThis.Worker;
  globalThis.Worker = LocalVmTransport;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^\/linux\/[\w.-]+$/);
    const data = await readFile(new URL("../public" + url, import.meta.url));
    return new Response(init?.method === "HEAD" ? null : data, {
      headers: { "content-length": String(data.length) },
    });
  };
  const config = { userId: "runtime-test", projectId: "isolated", memoryMb: 64, storageBackend: "indexeddb" };
  let rt = new OriveloLinuxRuntime(config);
  try {
    const projectFiles = [{ path: "hello.txt", content: "hello ✓\n" }];
    const boot = await rt.start({ projectFiles });
    assert.equal(boot.ok, true, boot.error);
    assert.equal((await rt.readFileFromGuest("hello.txt")).content, "hello ✓\n");
    const write = await rt.exec("printf '%s' saved > /workspace/qa.txt; printf '%s' guest > /workspace/hello.txt");
    assert.equal(write.exitCode, 0);
    assert.equal(write.error, undefined);
    assert.equal(rt.fs.getFile("qa.txt")?.content, "saved");
    const conflict = await rt.syncFilesToGuest([{ path: "hello.txt", content: "IDE edit" }]);
    assert.equal(conflict.ok, false);
    assert.deepEqual(conflict.skipped, ["hello.txt"]);
    assert.equal(rt.fs.getFile("hello.txt")?.content, "guest");
    await rt.stop();
    assert.equal(rt.getSnapshot().state, "stopped");
    await rt.dispose();
    rt = new OriveloLinuxRuntime(config);
    const reloaded = await rt.start({ projectFiles });
    assert.equal(reloaded.ok, true, reloaded.error);
    assert.equal((await rt.readFileFromGuest("qa.txt")).content, "saved");
    assert.equal((await rt.readFileFromGuest("hello.txt")).content, "guest");
  } finally {
    await rt.dispose();
    globalThis.fetch = originalFetch;
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  }
});


// Explicit network opt-in: real official Alpine archives via HTTPS, not a
// production account or Daytona. Default CI remains fully offline.
if (process.env.ORIVELO_TEST_ALPINE === "1") test("real v86 Alpine: signed APK installation and persisted workspace/recipe", { timeout: 240_000 }, async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const download = promisify(execFile);
  const originalFetch = globalThis.fetch, originalWorker = globalThis.Worker;
  globalThis.Worker = LocalVmTransport;
  let upstreamCalls = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("/api/linux/net?")) {
      assert.equal(init.headers["x-forge-user"], "alpine-test");
      const target = new URL(String(url), "https://test.invalid").searchParams.get("url");
      assert.match(target, /^https:\/\/dl-cdn\.alpinelinux\.org\/alpine\/v3\.25\//);
      upstreamCalls++;
      const { stdout } = await download("curl", ["-fsSL", "--max-time", "40", target], { encoding: "buffer", maxBuffer: 8 * 1024 * 1024 });
      return new Response(stdout, { headers: { "content-type": "application/octet-stream" } });
    }
    assert.match(String(url), /^\/linux\/[\w.-]+$/);
    const data = await readFile(new URL("../public" + url, import.meta.url));
    return new Response(init?.method === "HEAD" ? null : data, { headers: { "content-length": String(data.length) } });
  };
  const config = { userId: "alpine-test", projectId: "isolated", memoryMb: 96, storageBackend: "indexeddb" };
  let rt = new OriveloLinuxRuntime(config);
  const run = async cmd => {
    const r = await rt.exec(cmd, { approved: true });
    console.log(cmd, r.exitCode, r.stdout.slice(-1000), r.error ?? "");
    assert.equal(r.ok && r.exitCode === 0, true, r.error ?? r.stdout);
    return r.stdout;
  };
  try {
    assert.equal((await rt.start()).ok, true);
    assert.match(await run("alpine setup"), /3\.25\.1/);
    await run("alpine add bash");
    assert.match(await run("alpine run bash --version"), /GNU bash/);
    await run("alpine run printf alpine-saved > check.txt");
    assert.equal((await rt.readFileFromGuest("check.txt")).content, "alpine-saved");
    const before = upstreamCalls;
    await run("alpine add bash");
    assert.equal(upstreamCalls, before);
    await rt.stop();
    assert.equal(rt.getSnapshot().state, "stopped");
    await rt.dispose();
    rt = new OriveloLinuxRuntime(config);
    assert.equal((await rt.start()).ok, true);
    await run("alpine restore");
    assert.match(await run("alpine run bash --version"), /GNU bash/);
    assert.equal((await rt.readFileFromGuest("check.txt")).content, "alpine-saved");
  } finally {
    await rt.dispose();
    globalThis.fetch = originalFetch;
    if (originalWorker === undefined) delete globalThis.Worker; else globalThis.Worker = originalWorker;
  }
});
