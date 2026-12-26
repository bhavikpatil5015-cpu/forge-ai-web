import { computeSha256Hex } from "./assets.ts";
import { APK_ARTIFACT_BYTES } from "./artifact-range.ts";

export const DISK_CHUNK_BYTES = 4 * 1024 * 1024;
export const MAX_DISK_BYTES = 256 * 1024 * 1024;
export interface DiskManifest {
  version: 2;
  sha: string;
  generation: string;
  bytes: number;
  backend: "opfs" | "indexeddb";
  chunks: { sha: string; bytes: number }[];
}
type Legacy = { data: ArrayBuffer; sha: string };
type RecordData = DiskManifest | Legacy;
export function validateDiskManifest(m: DiskManifest): void {
  if (m.version !== 2 || !/^[a-f0-9-]{36}$/.test(m.generation) || !/^[a-f0-9]{64}$/.test(m.sha) ||
      !["opfs", "indexeddb"].includes(m.backend) || !Number.isSafeInteger(m.bytes) || m.bytes < 1 || m.bytes > MAX_DISK_BYTES ||
      !Array.isArray(m.chunks) || m.chunks.length !== Math.ceil(m.bytes / DISK_CHUNK_BYTES) ||
      m.chunks.some((c,i) => !/^[a-f0-9]{64}$/.test(c.sha) || c.bytes !== Math.min(DISK_CHUNK_BYTES, m.bytes-i*DISK_CHUNK_BYTES)))
    throw new Error("Invalid disk checkpoint manifest.");
}
export async function diskDigest(chunks: DiskManifest["chunks"]): Promise<string> {
  return computeSha256Hex(new TextEncoder().encode(JSON.stringify(chunks)).buffer);
}

/** Manifest CAS is the commit point. Incomplete generations never replace a
 * valid checkpoint. OPFS files contain bounded chunks, IDB is the fallback. */
export class AlpineDiskStore {
  private readonly key: string;
  private revision: string | null | undefined;
  constructor(userId: string, projectId: string) { this.key = JSON.stringify([userId, projectId]); }
  private async transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    if (typeof indexedDB === "undefined") throw new Error("Persistent disk requires IndexedDB.");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("orivelo-alpine-disk-v1", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("disks");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction("disks", mode);
        const req = operation(tx.objectStore("disks"));
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Disk transaction failed."));
      });
    } finally { db.close(); }
  }
  private async record(): Promise<RecordData | undefined> {
    return this.transaction("readonly", s => s.get(this.key));
  }
  private async directory(): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();
    const disks = await root.getDirectoryHandle("orivelo-disks-v2", { create: true });
    return disks.getDirectoryHandle(await computeSha256Hex(new TextEncoder().encode(this.key).buffer), { create: true });
  }
  private chunkKey(generation: string, index: number) { return JSON.stringify(["chunk", this.key, generation, index]); }
  private async readChunk(m: DiskManifest, index: number): Promise<ArrayBuffer> {
    const data = m.backend === "opfs"
      ? await (await (await (await this.directory()).getDirectoryHandle(m.generation)).getFileHandle(String(index))).getFile().then(f => f.arrayBuffer())
      : await this.transaction("readonly", s => s.get(this.chunkKey(m.generation, index)));
    if (!(data instanceof ArrayBuffer) || data.byteLength !== m.chunks[index].bytes || await computeSha256Hex(data) !== m.chunks[index].sha) throw new Error("Saved Alpine disk failed chunk integrity verification.");
    return data;
  }
  private async remove(m: DiskManifest) {
    if (m.backend === "opfs") await (await this.directory()).removeEntry(m.generation, { recursive: true });
    else for (let i=0;i<m.chunks.length;i++) await this.transaction("readwrite", s=>s.delete(this.chunkKey(m.generation,i)));
  }
  async snapshot(): Promise<{ bytes: number; chunks: () => AsyncGenerator<ArrayBuffer> } | null> {
    const r = await this.record();
    this.revision = r?.sha ?? null;
    if (!r) return null;
    if ("data" in r) {
      if (!(r.data instanceof ArrayBuffer) || !r.data.byteLength || r.data.byteLength > APK_ARTIFACT_BYTES || await computeSha256Hex(r.data) !== r.sha)
        throw new Error("Saved legacy disk failed integrity verification.");
      return { bytes:r.data.byteLength, chunks: async function*(){ for(let i=0;i<r.data.byteLength;i+=DISK_CHUNK_BYTES) yield r.data.slice(i,i+DISK_CHUNK_BYTES); } };
    }
    validateDiskManifest(r);
    if (await diskDigest(r.chunks) !== r.sha) throw new Error("Disk manifest checksum mismatch.");
    return { bytes:r.bytes, chunks: this.streamChunks.bind(this,r) };
  }
  private async *streamChunks(manifest: DiskManifest): AsyncGenerator<ArrayBuffer> {
    for(let i=0;i<manifest.chunks.length;i++) yield await this.readChunk(manifest,i);
  }
  async load(): Promise<ArrayBuffer | null> {
    const snapshot = await this.snapshot();
    if (!snapshot) return null;
    const out = new Uint8Array(snapshot.bytes); let offset=0;
    for await(const chunk of snapshot.chunks()){ out.set(new Uint8Array(chunk),offset);offset+=chunk.byteLength; }
    return out.buffer;
  }
  async save(data: ArrayBuffer): Promise<void> {
    await this.saveChunks(data.byteLength, async (offset, length)=>data.slice(offset,offset+length));
  }
  async saveChunks(bytes: number, read: (offset:number,length:number)=>Promise<ArrayBuffer>, signal?: AbortSignal): Promise<void> {
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_DISK_BYTES) throw new Error("Invalid disk checkpoint size (256 MiB limit).");
    const previous = await this.record();
    if (this.revision === undefined) this.revision = previous?.sha ?? null;
    if ((previous?.sha ?? null) !== this.revision) throw new Error("Another tab changed the saved Alpine disk. Restart to reconcile.");
    const estimate = await globalThis.navigator?.storage?.estimate?.().catch(() => undefined);
    if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota-estimate.usage < bytes) throw new Error("Not enough browser storage for an atomic checkpoint. Previous checkpoint retained.");
    const generation=crypto.randomUUID();
    let dir: FileSystemDirectoryHandle | undefined;
    try { dir=await (await this.directory()).getDirectoryHandle(generation,{create:true}); } catch { /* IDB fallback */ }
    const m: DiskManifest={version:2,generation,sha:"",bytes,backend:dir?"opfs":"indexeddb",chunks:[]};
    try {
      for(let offset=0;offset<bytes;offset+=DISK_CHUNK_BYTES){
        signal?.throwIfAborted();
        const length=Math.min(DISK_CHUNK_BYTES,bytes-offset), data=await read(offset,length);
        if(data.byteLength!==length) throw new Error("Incomplete disk checkpoint chunk.");
        const index=m.chunks.length;
        m.chunks.push({sha:await computeSha256Hex(data),bytes:length});
        if(dir){const writer=await (await dir.getFileHandle(String(index),{create:true})).createWritable(); try {await writer.write(data); await writer.close();} catch(e){await writer.abort().catch(()=>undefined);throw e;}}
        else await this.transaction("readwrite",s=>s.put(data,this.chunkKey(generation,index)));
      }
      m.sha=await diskDigest(m.chunks);
      signal?.throwIfAborted();
      await this.transaction("readwrite",s=>{
        const req=s.get(this.key);
        req.onsuccess=()=>{if((req.result?.sha??null)!==this.revision || (req.result?.generation??null)!==((previous && "generation" in previous)?previous.generation:null)) s.transaction.abort();else s.put(m,this.key);};
        return req;
      });
      this.revision=m.sha;
    } catch(e){await this.remove(m).catch(()=>undefined);throw e;}
    if(previous && "generation" in previous) await this.remove(previous).catch(()=>undefined);
  }
}
