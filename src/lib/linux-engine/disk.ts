import { computeSha256Hex } from "./assets.ts";
import { APK_ARTIFACT_BYTES } from "./artifact-range.ts";

/** Atomic per-account/project compressed Alpine root checkpoints. No cookies,
 * host credentials or production storage. The workspace persists separately. */
export class AlpineDiskStore {
  private readonly key: string;
  private revision: string | null | undefined;
  constructor(userId: string, projectId: string) {
    this.key = JSON.stringify([userId, projectId]);
  }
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
  async load(): Promise<ArrayBuffer | null> {
    if (typeof indexedDB === "undefined") return null;
    const record = await this.transaction("readonly", store => store.get(this.key)) as { data: ArrayBuffer; sha: string } | undefined;
    if (!record) { this.revision = null; return null; }
    if (!(record.data instanceof ArrayBuffer) || !record.data.byteLength || record.data.byteLength > APK_ARTIFACT_BYTES ||
        await computeSha256Hex(record.data) !== record.sha) throw new Error("Saved Alpine disk failed integrity verification.");
    this.revision = record.sha;
    return record.data;
  }
  async save(data: ArrayBuffer): Promise<void> {
    if (!data.byteLength || data.byteLength > APK_ARTIFACT_BYTES) throw new Error("Invalid disk checkpoint size.");
    const sha = await computeSha256Hex(data);
    if (this.revision === undefined) await this.load();
    const expected = this.revision;
    await this.transaction("readwrite", store => {
      const req = store.get(this.key);
      req.onsuccess = () => {
        if ((req.result?.sha ?? null) !== expected) {
          store.transaction.abort();
          return;
        }
        store.put({ data, sha }, this.key);
      };
      return req;
    }).catch(error => {
      if (error instanceof Error && error.name === "AbortError") throw new Error("Another tab changed the saved Alpine disk. Restart to reconcile.");
      throw error;
    });
    this.revision = sha;
  }
}
