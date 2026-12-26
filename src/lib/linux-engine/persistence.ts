/**
 * Orivelo Linux Engine — Incremental Persistent Storage (OPFS / IndexedDB)
 *
 * Guarantees:
 * - Strict userId + projectId namespace isolation.
 * - Prefers OPFS (Origin Private File System) when supported for fast mobile I/O,
 *   falls back to IndexedDB (and in-memory only for headless/restricted contexts).
 * - Stores individual files incrementally by path + content hash; never
 *   repeatedly serializes the entire filesystem on every keystroke or edit.
 * - Enforces file count, single-file byte, and aggregate workspace byte quotas.
 */

import {
  LINUX_LIMITS,
  type FileSyncDelta,
  type LinuxStorageBackend,
  type VirtualFileEntry,
} from "./types.ts";

const IDB_DB_NAME = "orivelo-linux-fs-v1";
const IDB_STORE_NAME = "files";
const IDB_VERSION = 1;

export interface PersistenceScope {
  userId: string;
  projectId: string;
  namespace?: "ide-baseline" | "alpine-packages";
}

export interface StoredFileRecord extends VirtualFileEntry {
  scopeKey: string;
}

export interface LinuxPersistenceStore {
  readonly backend: LinuxStorageBackend;
  readonly scopeKey: string;
  loadAll(): Promise<Map<string, VirtualFileEntry>>;
  applyDelta(delta: FileSyncDelta): Promise<{ written: number; deleted: number }>;
  putFile(entry: VirtualFileEntry): Promise<void>;
  deleteFile(path: string): Promise<void>;
  clear(): Promise<void>;
  getUsage(): Promise<{ fileCount: number; totalBytes: number }>;
}

/**
 * Deterministic, fast 64-bit-ish hash (two 32-bit FNV-1a lanes) for incremental
 * change detection without paying SHA-256 overhead on every file save.
 */
export function computeContentHash(content: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < content.length; i++) {
    const ch = content.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return unescape(encodeURIComponent(text)).length;
}

export function makeScopeKey(scope: PersistenceScope): string {
  const safeUser = scope.userId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "anon";
  const safeProj = scope.projectId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "default";
  return `${scope.namespace ? scope.namespace + "!" : ""}${safeUser}__${safeProj}`;
}

function makeRecordKey(scopeKey: string, path: string): string {
  return `${scopeKey}::${path}`;
}

function createMemoryStore(scopeKey: string): LinuxPersistenceStore {
  const map = new Map<string, VirtualFileEntry>();
  return {
    backend: "memory",
    scopeKey,
    async loadAll() {
      return new Map(map);
    },
    async applyDelta(delta) {
      let written = 0;
      let deleted = 0;
      for (const path of delta.deleted) {
        if (map.delete(path)) deleted += 1;
      }
      for (const entry of delta.upserted) {
        map.set(entry.path, entry);
        written += 1;
      }
      return { written, deleted };
    },
    async putFile(entry) {
      map.set(entry.path, entry);
    },
    async deleteFile(path) {
      map.delete(path);
    },
    async clear() {
      map.clear();
    },
    async getUsage() {
      let totalBytes = 0;
      for (const entry of map.values()) totalBytes += entry.byteLength;
      return { fileCount: map.size, totalBytes };
    },
  };
}

let cachedIdbPromise: Promise<IDBDatabase> | null = null;

function openIndexedDb(): Promise<IDBDatabase> {
  if (cachedIdbPromise) return cachedIdbPromise;
  cachedIdbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(IDB_DB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        const store = db.createObjectStore(IDB_STORE_NAME, { keyPath: "key" });
        store.createIndex("scopeKey", "scopeKey", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      cachedIdbPromise = null;
      reject(req.error ?? new Error("IndexedDB open failed."));
    };
  });
  return cachedIdbPromise;
}

/**
 * Resets cached IndexedDB handle (used in tests or after database reset).
 */
export function resetPersistenceConnectionCache(): void {
  cachedIdbPromise = null;
}

function createIndexedDbStore(scopeKey: string): LinuxPersistenceStore {
  const runTx = async <T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => Promise<T> | T,
  ): Promise<T> => {
    const db = await openIndexedDb();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, mode);
      const store = tx.objectStore(IDB_STORE_NAME);
      let resultValue: T;
      let rejected = false;

      tx.oncomplete = () => {
        if (!rejected) resolve(resultValue);
      };
      tx.onerror = () => {
        rejected = true;
        reject(tx.error ?? new Error("IndexedDB transaction failed."));
      };
      tx.onabort = () => {
        rejected = true;
        reject(tx.error ?? new Error("IndexedDB transaction aborted."));
      };

      Promise.resolve(fn(store))
        .then((val) => {
          resultValue = val;
        })
        .catch((err) => {
          rejected = true;
          try {
            tx.abort();
          } catch {
            // Already aborted
          }
          reject(err);
        });
    });
  };

  const loadAll = async (): Promise<Map<string, VirtualFileEntry>> => {
    const result = new Map<string, VirtualFileEntry>();
    try {
      await runTx("readonly", (store) => {
        return new Promise<void>((resolve, reject) => {
          const idx = store.index("scopeKey");
          const req = idx.getAll(IDBKeyRange.only(scopeKey));
          req.onsuccess = () => {
            const rows = (req.result ?? []) as Array<
              StoredFileRecord & { key: string }
            >;
            for (const row of rows) {
              if (
                row &&
                typeof row.path === "string" &&
                typeof row.content === "string"
              ) {
                result.set(row.path, {
                  path: row.path,
                  content: row.content,
                  updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : Date.now(),
                  hash:
                    typeof row.hash === "string"
                      ? row.hash
                      : computeContentHash(row.content),
                  byteLength:
                    typeof row.byteLength === "number"
                      ? row.byteLength
                      : utf8ByteLength(row.content),
                });
              }
            }
            resolve();
          };
          req.onerror = () => reject(req.error);
        });
      });
    } catch {
      // Safe recovery: return empty map rather than crashing workspace load.
    }
    return result;
  };

  return {
    backend: "indexeddb",
    scopeKey,
    loadAll,
    async applyDelta(delta) {
      let written = 0;
      let deleted = 0;
      if (delta.deleted.length === 0 && delta.upserted.length === 0) {
        return { written, deleted };
      }
      await runTx("readwrite", (store) => {
        for (const path of delta.deleted) {
          store.delete(makeRecordKey(scopeKey, path));
          deleted += 1;
        }
        for (const entry of delta.upserted) {
          store.put({
            key: makeRecordKey(scopeKey, entry.path),
            scopeKey,
            path: entry.path,
            content: entry.content,
            updatedAt: entry.updatedAt,
            hash: entry.hash,
            byteLength: entry.byteLength,
          });
          written += 1;
        }
      });
      return { written, deleted };
    },
    async putFile(entry) {
      await runTx("readwrite", (store) => {
        store.put({
          key: makeRecordKey(scopeKey, entry.path),
          scopeKey,
          path: entry.path,
          content: entry.content,
          updatedAt: entry.updatedAt,
          hash: entry.hash,
          byteLength: entry.byteLength,
        });
      });
    },
    async deleteFile(path) {
      await runTx("readwrite", (store) => {
        store.delete(makeRecordKey(scopeKey, path));
      });
    },
    async clear() {
      await runTx("readwrite", (store) => {
        return new Promise<void>((resolve, reject) => {
          const idx = store.index("scopeKey");
          const req = idx.getAllKeys(IDBKeyRange.only(scopeKey));
          req.onsuccess = () => {
            for (const key of req.result ?? []) store.delete(key);
            resolve();
          };
          req.onerror = () => reject(req.error);
        });
      });
    },
    async getUsage() {
      const all = await loadAll();
      let totalBytes = 0;
      for (const entry of all.values()) totalBytes += entry.byteLength;
      return { fileCount: all.size, totalBytes };
    },
  };
}

interface OpfsDirHandle {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<OpfsDirHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterable<[string, { kind: "file" | "directory" } & Record<string, unknown>]>;
}

interface OpfsFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: string): Promise<void>;
    close(): Promise<void>;
  }>;
}

function encodeOpfsFileName(path: string): string {
  // Flatten virtual path safely into a single reversible filename inside scope dir.
  return encodeURIComponent(path).replace(/\./g, "%2E") + ".json";
}

function createOpfsStore(scopeKey: string): LinuxPersistenceStore {
  const getScopeDir = async (): Promise<OpfsDirHandle> => {
    const nav = navigator as unknown as {
      storage: { getDirectory(): Promise<OpfsDirHandle> };
    };
    const root = await nav.storage.getDirectory();
    const engineDir = await root.getDirectoryHandle("orivelo-linux-v1", {
      create: true,
    });
    return engineDir.getDirectoryHandle(scopeKey, { create: true });
  };

  const writeOne = async (dir: OpfsDirHandle, entry: VirtualFileEntry) => {
    const fh = await dir.getFileHandle(encodeOpfsFileName(entry.path), {
      create: true,
    });
    const writable = await fh.createWritable();
    await writable.write(JSON.stringify(entry));
    await writable.close();
  };

  const loadAll = async (): Promise<Map<string, VirtualFileEntry>> => {
    const result = new Map<string, VirtualFileEntry>();
    try {
      const dir = await getScopeDir();
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind !== "file" || !name.endsWith(".json")) continue;
        try {
          const file = await (handle as unknown as OpfsFileHandle).getFile();
          const parsed = JSON.parse(await file.text()) as Partial<VirtualFileEntry>;
          if (typeof parsed.path === "string" && typeof parsed.content === "string") {
            result.set(parsed.path, {
              path: parsed.path,
              content: parsed.content,
              updatedAt:
                typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
              hash:
                typeof parsed.hash === "string"
                  ? parsed.hash
                  : computeContentHash(parsed.content),
              byteLength:
                typeof parsed.byteLength === "number"
                  ? parsed.byteLength
                  : utf8ByteLength(parsed.content),
            });
          }
        } catch {
          // Skip corrupted individual entry cleanly.
        }
      }
    } catch {
      // Safe recovery on OPFS access error.
    }
    return result;
  };

  return {
    backend: "opfs",
    scopeKey,
    loadAll,
    async applyDelta(delta) {
      const dir = await getScopeDir();
      let written = 0;
      let deleted = 0;
      for (const path of delta.deleted) {
        try {
          await dir.removeEntry(encodeOpfsFileName(path));
          deleted += 1;
        } catch {
          // File already absent
        }
      }
      for (const entry of delta.upserted) {
        await writeOne(dir, entry);
        written += 1;
      }
      return { written, deleted };
    },
    async putFile(entry) {
      const dir = await getScopeDir();
      await writeOne(dir, entry);
    },
    async deleteFile(path) {
      const dir = await getScopeDir();
      try {
        await dir.removeEntry(encodeOpfsFileName(path));
      } catch {
        // Ignore missing entry
      }
    },
    async clear() {
      const nav = navigator as unknown as {
        storage: { getDirectory(): Promise<OpfsDirHandle> };
      };
      const root = await nav.storage.getDirectory();
      const engineDir = await root.getDirectoryHandle("orivelo-linux-v1", {
        create: true,
      });
      try {
        await engineDir.removeEntry(scopeKey, { recursive: true });
      } catch {
        // Already empty
      }
    },
    async getUsage() {
      const all = await loadAll();
      let totalBytes = 0;
      for (const entry of all.values()) totalBytes += entry.byteLength;
      return { fileCount: all.size, totalBytes };
    },
  };
}

/**
 * Selects the fastest reliable persistent backend available for this session.
 */
export function createLinuxPersistenceStore(
  scope: PersistenceScope,
  preferred?: LinuxStorageBackend,
): LinuxPersistenceStore {
  const scopeKey = makeScopeKey(scope);
  const hasOpfs =
    typeof navigator !== "undefined" &&
    typeof (navigator as { storage?: { getDirectory?: unknown } }).storage
      ?.getDirectory === "function";
  const hasIdb = typeof indexedDB !== "undefined";

  if (preferred === "memory") return createMemoryStore(scopeKey);
  if (preferred === "opfs" && hasOpfs) return createOpfsStore(scopeKey);
  if (preferred === "indexeddb" && hasIdb) return createIndexedDbStore(scopeKey);

  if (hasOpfs) return createOpfsStore(scopeKey);
  if (hasIdb) return createIndexedDbStore(scopeKey);
  return createMemoryStore(scopeKey);
}

/**
 * Computes an incremental diff between previous snapshot and next file list
 * while enforcing per-file, file-count, and aggregate workspace byte quotas.
 */
export function computeFileSyncDelta(
  previous: ReadonlyMap<string, VirtualFileEntry>,
  incoming: ReadonlyArray<{ path: string; content: string; updatedAt?: number }>,
  validatePath: (raw: string) => string | null,
): { delta: FileSyncDelta; rejected: Array<{ path: string; reason: string }> } {
  const upserted: VirtualFileEntry[] = [];
  const deleted: string[] = [];
  const rejected: Array<{ path: string; reason: string }> = [];
  const seen = new Set<string>();
  let unchangedCount = 0;
  let totalBytes = 0;

  for (const item of incoming) {
    const clean = validatePath(item.path);
    if (!clean) {
      rejected.push({ path: item.path, reason: "Invalid or unsafe path." });
      continue;
    }
    if (seen.size >= LINUX_LIMITS.maxFiles && !seen.has(clean)) {
      rejected.push({
        path: clean,
        reason: `Exceeds max workspace file count (${LINUX_LIMITS.maxFiles}).`,
      });
      continue;
    }
    const byteLength = utf8ByteLength(item.content);
    if (byteLength > LINUX_LIMITS.maxFileBytes) {
      rejected.push({
        path: clean,
        reason: `File exceeds ${LINUX_LIMITS.maxFileBytes} byte limit.`,
      });
      continue;
    }
    if (totalBytes + byteLength > LINUX_LIMITS.maxWorkspaceBytes) {
      rejected.push({
        path: clean,
        reason: `Workspace exceeds ${LINUX_LIMITS.maxWorkspaceBytes} byte quota.`,
      });
      continue;
    }
    seen.add(clean);
    totalBytes += byteLength;

    const hash = computeContentHash(item.content);
    const prev = previous.get(clean);
    if (prev && prev.hash === hash && prev.content === item.content) {
      unchangedCount += 1;
      continue;
    }
    upserted.push({
      path: clean,
      content: item.content,
      updatedAt: item.updatedAt ?? Date.now(),
      hash,
      byteLength,
    });
  }

  for (const oldPath of previous.keys()) {
    if (!seen.has(oldPath)) deleted.push(oldPath);
  }

  return {
    delta: { upserted, deleted, unchangedCount },
    rejected,
  };
}
