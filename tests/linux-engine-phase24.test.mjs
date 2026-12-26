import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { AlpineDiskStore, DISK_CHUNK_BYTES } from "../src/lib/linux-engine/disk.ts";
import { backupDisk, restoreDisk, DriveAppData, deriveBackupKeys, seal, unseal } from "../src/lib/linux-engine/drive-backup.ts";

test("large bounded chunk checkpoint, interrupted write and concurrent revision conflict",async()=>{
  const store=new AlpineDiskStore("phase24","large");
  const size=65*1024*1024+17;
  let max=0;
  await store.saveChunks(size,async(offset,length)=>{max=Math.max(max,length);return new Uint8Array(length).fill(offset/DISK_CHUNK_BYTES).buffer;});
  assert.equal(max,DISK_CHUNK_BYTES);
  const fresh=new AlpineDiskStore("phase24","large");
  const snapshot=await fresh.snapshot();assert.equal(snapshot.bytes,size);
  let count=0;for await(const chunk of snapshot.chunks()){assert.equal(new Uint8Array(chunk)[0],count++);}
  assert.equal(count,Math.ceil(size/DISK_CHUNK_BYTES));
  await assert.rejects(store.saveChunks(size,async(offset,len)=>{if(offset)throw new Error("interrupted");return new ArrayBuffer(len);}),/interrupted/);
  assert.equal((await fresh.snapshot()).bytes,size);
  await store.save(new Uint8Array([7]).buffer);
  await assert.rejects(fresh.save(new Uint8Array([8]).buffer),/Another tab/);
  assert.deepEqual(new Uint8Array(await store.load()),new Uint8Array([7]));
});
test("encrypted incremental backup + cross-device restore, corruption and scope isolation", async()=>{
  const entries=[];const blobs=new Map();
  const drive={list:async(prefix)=>entries.filter(e=>e.name.startsWith(prefix)).reverse(),upload:async(name,data)=>{const id="f"+entries.length;entries.push({id,name});blobs.set(id,data);},download:async(id)=>blobs.get(id)};
  const origin=new AlpineDiskStore("p24","a");const recovery="sixteen characters or more";
  const data=new Uint8Array(DISK_CHUNK_BYTES+13);data.fill(99);
  await origin.save(data.buffer);
  const first=await backupDisk(origin,drive,"p24","a",recovery);assert.equal(first.uploaded,2);
  const second=await backupDisk(origin,drive,"p24","a",recovery);assert.equal(second.uploaded,0);assert.equal(second.reused,2);
  const local=new AlpineDiskStore("p24","device-copy");
  await restoreDisk(local,drive,"p24","a",recovery);
  assert.deepEqual(new Uint8Array(await local.load()),data);
  await assert.rejects(restoreDisk(local,drive,"other","a",recovery),/No checkpoint/);
  await assert.rejects(restoreDisk(local,drive,"p24","a","wrong passphrase long enough"),/No checkpoint/);
  const firstChunk=entries.find(e=>e.name.includes("-c-"));
  const corrupt=new Uint8Array(blobs.get(firstChunk.id));corrupt[25]^=1;blobs.set(firstChunk.id,corrupt.buffer);
  await assert.rejects(restoreDisk(local,drive,"p24","a",recovery));
  assert.deepEqual(new Uint8Array(await local.load()),data);
});
test("AES-GCM binds chunk to name; distinct nonces",async()=>{
  const keys=await deriveBackupKeys("u","p","a long recovery phrase");
  const data=new Uint8Array([1,2,3]).buffer;
  const a=await seal(keys.key,"name",data),b=await seal(keys.key,"name",data);
  assert.notDeepEqual(a,b);assert.deepEqual(await unseal(keys.key,"name",a),data);
  await assert.rejects(unseal(keys.key,"different",a));
});
test("Drive resumable upload follows 308 offsets, resumes after interrupted transfer and rejects foreign session",async()=>{
  const old=globalThis.fetch;let calls=0;
  const name="orivelo-v1-"+"a".repeat(40)+"-c-"+"b".repeat(64);
  const session="https://www.googleapis.com/upload/drive/v3/files?upload_id=qa";
  const data=new ArrayBuffer(1024*1024+28);
  try{
    globalThis.fetch=async(url,init)=>{
      calls++;assert.equal(init.headers.Authorization,"Bearer qa");assert.equal(init.redirect,init.method==="PUT"?"follow":"error");
      if(calls===1)return new Response(null,{status:200,headers:{Location:session}});
      if(calls===2){assert.match(init.headers["Content-Range"],/^bytes 0-1048575/);return new Response(null,{status:308,headers:{Range:"bytes=0-1048575"}});}
      if(calls===3)throw new Error("network");
      if(calls===4){assert.match(init.headers["Content-Range"],/^bytes \*\//);return new Response(null,{status:308,headers:{Range:"bytes=0-1048575"}});}
      assert.match(init.headers["Content-Range"],/^bytes 1048576-/);return new Response("{}",{status:200});
    };
    await new DriveAppData("qa").upload(name,data);assert.equal(calls,5);
    globalThis.fetch=async()=>new Response(null,{status:200,headers:{Location:"https://evil.invalid/steal"}});
    await assert.rejects(new DriveAppData("qa").upload(name,data));
  }finally{globalThis.fetch=old;}
});
test("AlpineDiskStore tolerates navigator.storage.estimate() rejection",async()=>{
  const desc=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const fakeNav={storage:{estimate:async()=>{throw new Error("estimate blocked");}}};
  Object.defineProperty(globalThis,"navigator",{value:fakeNav,configurable:true,writable:true});
  try{
    const store=new AlpineDiskStore("phase24","estimate-reject");
    const payload=new Uint8Array([1,2,3,4]).buffer;
    await store.save(payload);
    assert.deepEqual(new Uint8Array(await store.load()),new Uint8Array([1,2,3,4]));
  }finally{
    if(desc)Object.defineProperty(globalThis,"navigator",desc);
    else delete globalThis.navigator;
  }
});
