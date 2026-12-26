// Real Chromium OPFS/IndexedDB verification; no login, provider or network.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import ts from "typescript";
const server=createServer(async(req,res)=>{
  if(req.url==="/"){res.setHeader("Content-Type","text/html");res.end("<!doctype html><title>OPFS isolated QA</title>");return;}
  if(!/^\/src\/lib\/linux-engine\/[a-z-]+\.ts$/.test(req.url)){res.writeHead(404);res.end();return;}
  try{
    const source=await readFile(new URL(".."+req.url,import.meta.url),"utf8");
    res.setHeader("Content-Type","application/javascript");
    res.end(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
  const page=await browser.newPage();
  await page.goto("http://127.0.0.1:"+server.address().port);
  const saved=await page.evaluate(async()=>{
    const {AlpineDiskStore,DISK_CHUNK_BYTES}=await import("/src/lib/linux-engine/disk.ts");
    const disk=new AlpineDiskStore("browser-qa","opfs");
    const bytes=67*1024*1024;
    const t=performance.now();
    await disk.saveChunks(bytes,async(offset,length)=>new Uint8Array(length).fill(offset/DISK_CHUNK_BYTES).buffer);
    const root=await navigator.storage.getDirectory();
    const dir=await root.getDirectoryHandle("orivelo-disks-v2");
    let count=0;for await(const scope of dir.values()){for await(const generation of scope.values()){for await(const file of generation.values())if(file.kind==="file") count++;}}
    if(count!==17)throw Error("Expected 17 OPFS files, got "+count);
    return {bytes,files:count,ms:performance.now()-t};
  });
  await page.reload();
  const loaded=await page.evaluate(async()=>{
    const {AlpineDiskStore}=await import("/src/lib/linux-engine/disk.ts");
    const disk=new AlpineDiskStore("browser-qa","opfs");
    const t=performance.now(),snap=await disk.snapshot();let count=0;
    for await(const chunk of snap.chunks()){if(new Uint8Array(chunk)[0]!==count++)throw Error("Incorrect chunk after reload");}
    await disk.saveChunks(9*1024*1024,async(offset,length)=>{if(offset)throw Error("interrupted");return new ArrayBuffer(length);}).then(()=>{throw Error("unexpected success");},()=>{});
    if((await disk.snapshot()).bytes!==snap.bytes)throw Error("Interrupted write replaced snapshot");
    return {bytes:snap.bytes,chunks:count,ms:performance.now()-t};
  });
  console.log(JSON.stringify({saved,loaded}));
}finally{await browser?.close();server.close();}
