import test from "node:test";
import assert from "node:assert/strict";
import { AlpineGuest, alpinePackageNames, parseApkPlan, ALPINE_ROOT_URL } from "../src/lib/linux-engine/alpine.ts";
import { makeScopeKey } from "../src/lib/linux-engine/persistence.ts";
import { OriveloRelayNetworkAdapter } from "../src/lib/linux-engine/network-adapter.ts";

test("Alpine package plans accept only bounded signed-repository artifact paths", () => {
  assert.deepEqual(alpinePackageNames(["bash", "g++", "bash"]), ["bash", "g++"]);
  for (const names of [[], ["--allow-untrusted"], ["bash;ls"], ["../bash"], ["@foo/bar"], Array(13).fill("bash")]) assert.throws(() => alpinePackageNames(names));
  assert.deepEqual(parseApkPlan("/repo/main/x86/bash-5.3.9-r2.apk\n/repo/community/x86/foo-1.2.apk\n"), ["/repo/main/x86/bash-5.3.9-r2.apk", "/repo/community/x86/foo-1.2.apk"]);
  for (const plan of ["", "/repo/main/x86/../../evil.apk", "https://evil.test/file.apk", "/repo/main/aarch64/bash.apk", "ERROR: invalid signature", Array(65).fill("/repo/main/x86/foo.apk").join("\n")]) assert.throws(() => parseApkPlan(plan));
});

test("Alpine setup refuses wrong root archive before transferring or executing it", async () => {
  let executed = 0, staged = 0;
  const guest = new AlpineGuest({
    exec: async () => { executed++; throw new Error("unexpected"); },
    stage: async () => { staged++; },
    fetch: async url => {
      assert.equal(url, ALPINE_ROOT_URL);
      return { ok: true, data: new Uint8Array([1,2,3]).buffer, bytes: 3, status: 200, contentType: null };
    },
  });
  await assert.rejects(guest.setup(), /SHA-256 mismatch/);
  assert.equal(executed, 0);
  assert.equal(staged, 0);
});

test("Alpine recipe namespace is separate from IDE/workspace and other accounts", () => {
  const scope = {userId:"a",projectId:"b"};
  assert.equal(new Set([makeScopeKey(scope), makeScopeKey({...scope, namespace:"ide-baseline"}), makeScopeKey({...scope, namespace:"alpine-packages"}), makeScopeKey({...scope,userId:"c",namespace:"alpine-packages"})]).size,4);
});

test("Relay aborts before fetch and rejects oversized streaming response", async () => {
  const previous = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(8*1024*1024));c.enqueue(new Uint8Array(1));c.close();}}));
  };
  try {
    const relay = new OriveloRelayNetworkAdapter("/api/linux/net", "account");
    const cancelled = new AbortController(); cancelled.abort();
    assert.equal((await relay.fetchAllowed(ALPINE_ROOT_URL,{signal:cancelled.signal})).status,499);
    assert.equal(calls,0);
    assert.equal((await relay.fetchAllowed(ALPINE_ROOT_URL)).status,413);
    assert.equal(calls,1);
  } finally { globalThis.fetch = previous; }
});
