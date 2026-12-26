import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { APK_CHUNK_BYTES, APK_ARTIFACT_BYTES, isRangedApk, parseApkOffset, parseApkRange } from "../src/lib/linux-engine/artifact-range.ts";
import { OriveloRelayNetworkAdapter } from "../src/lib/linux-engine/network-adapter.ts";
import { AlpineDiskStore } from "../src/lib/linux-engine/disk.ts";
import { mergeLinuxFiles } from "../src/lib/linux-engine/ide-sync.ts";

const url = "https://dl-cdn.alpinelinux.org/alpine/v3.25/main/x86/nodejs-1.apk";
test("APK ranges are restricted to versioned Alpine x86 artifacts with exact lengths", () => {
  assert.equal(isRangedApk(new URL(url)), true);
  for (const u of [url+"?x=1", url.replace("x86","aarch64"), url.replace("dl-cdn.alpinelinux.org","github.com"), url.replace(".apk",".tar.gz")]) assert.equal(isRangedApk(new URL(u)), false);
  assert.equal(parseApkOffset("0"), 0);
  assert.equal(parseApkOffset(String(APK_CHUNK_BYTES)), APK_CHUNK_BYTES);
  for (const v of ["1","-1","NaN","00",String(APK_ARTIFACT_BYTES)]) assert.equal(parseApkOffset(v),null);
  assert.deepEqual(parseApkRange("bytes 0-2/3",0),{total:3,length:3});
  for (const v of ["bytes 0-1/3","bytes 1-3/4","bytes 0-2/*","bytes 0-3/3","bytes 0-8388607/999999999"]) assert.equal(parseApkRange(v,0),null);
});
test("APK download assembles multiple ranges and rejects inconsistent lengths", async () => {
  const original = globalThis.fetch;
  const relay = new OriveloRelayNetworkAdapter("/api/linux/net","test");
  let requests = 0;
  try {
    globalThis.fetch = async raw => {
      const offset = Number(new URL(raw,"https://test.invalid").searchParams.get("offset"));
      requests++;
      const total = APK_CHUNK_BYTES + 3;
      const size = Math.min(APK_CHUNK_BYTES,total-offset);
      return new Response(new Uint8Array(size).fill(offset ? 9 : 5),{status:206,headers:{"content-range":`bytes ${offset}-${offset+size-1}/${total}`}});
    };
    const result = await relay.fetchArtifact(url);
    assert.equal(result.ok,true);
    assert.equal(result.bytes,APK_CHUNK_BYTES+3);
    assert.equal(new Uint8Array(result.data).at(-1),9);
    assert.equal(requests,2);
    globalThis.fetch = async () => new Response(new Uint8Array(2),{status:206,headers:{"content-range":"bytes 0-2/3"}});
    assert.equal((await relay.fetchArtifact(url)).ok,false);
  } finally { globalThis.fetch=original; }
});
test("Alpine disk checkpoints survive a fresh store, isolate accounts and preserve prior data on rejection",async()=>{
  const a=new AlpineDiskStore("a__b","c"), b=new AlpineDiskStore("a","b__c");
  const data=new Uint8Array([1,2,3]).buffer;
  await a.save(data);
  assert.deepEqual(new Uint8Array(await new AlpineDiskStore("a__b","c").load()),new Uint8Array(data));
  assert.equal(await b.load(),null);
  const stale = new AlpineDiskStore("a__b","c");
  await stale.load();
  await a.save(new Uint8Array([4,5]).buffer);
  await assert.rejects(stale.save(data));
  await a.save(data);
  await assert.rejects(a.save(new ArrayBuffer(0)));
  assert.deepEqual(new Uint8Array(await a.load()),new Uint8Array(data));
});
test("IDE pull keeps independent edits, imports additions/deletions and flags competing edits",()=>{
  const f=(path,content)=>({path,content,updatedAt:0});
  const base=[f("a","old"),f("b","old"),f("c","old")];
  const ide=[f("a","editor"),f("b","old"),f("c","old")];
  const guest=[f("a","old"),f("b","guest"),f("d","new")];
  const merged=mergeLinuxFiles(base,ide,guest);
  assert.deepEqual(merged.conflicts,[]);
  assert.deepEqual(merged.files,[f("a","editor"),f("b","guest"),f("d","new")]);
  assert.deepEqual(mergeLinuxFiles(base,ide,[f("a","other")]).conflicts,["a"]);
});
