/**
 * Orivelo Linux Engine — Phase 2 Persistent Package Cache
 *
 * Features:
 * - Deduplicates package downloads across compatible sessions (global public
 *   package namespace — NEVER stores private project files or credentials).
 * - Coalesces concurrent in-flight downloads for the same artifact key.
 * - Verifies SHA-256 integrity when provided.
 * - Enforces single-artifact and aggregate quota limits with LRU eviction.
 */

import { computeSha256Hex } from "./assets.ts";
import { LINUX_NETWORK_LIMITS } from "./security.ts";

export interface CachedPackageEntry {
  key: string;
  url: string;
  packageName: string;
  version: string;
  arch: "x86" | "noarch";
  sha256: string;
  byteLength: number;
  lastUsedAt: number;
  createdAt: number;
  data: ArrayBuffer;
}

export interface PackageCacheStats {
  entryCount: number;
  totalBytes: number;
  maxBytes: number;
  hits: number;
  misses: number;
}

const CACHE_DB_NAME = "orivelo-linux-pkg-cache-v1";
const CACHE_STORE_NAME = "packages";

export function makePackageCacheKey(
  packageName: string,
  version: string,
  arch: "x86" | "noarch" = "x86",
): string {
  return `${arch}:${packageName.toLowerCase()}@${version}`;
}

export class PersistentPackageCache {
  private readonly maxBytes: number;
  private readonly maxArtifactBytes: number;
  private readonly memoryFallback = new Map<string, CachedPackageEntry>();
  private readonly inFlight = new Map<string, Promise<CachedPackageEntry>>();
  private dbPromise: Promise<IDBDatabase> | null = null;
  private hits = 0;
  private misses = 0;

  constructor(options?: { maxBytes?: number; maxArtifactBytes?: number }) {
    this.maxBytes = options?.maxBytes ?? LINUX_NETWORK_LIMITS.maxPackageCacheBytes;
    this.maxArtifactBytes =
      options?.maxArtifactBytes ?? LINUX_NETWORK_LIMITS.maxCachedArtifactBytes;
  }

  private hasIndexedDb(): boolean {
    return typeof indexedDB !== "undefined";
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(CACHE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
          const store = db.createObjectStore(CACHE_STORE_NAME, { keyPath: "key" });
          store.createIndex("lastUsedAt", "lastUsedAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error ?? new Error("Package cache IndexedDB open failed."));
      };
    });
    return this.dbPromise;
  }

  async get(key: string): Promise<CachedPackageEntry | null> {
    if (!this.hasIndexedDb()) {
      const hit = this.memoryFallback.get(key) ?? null;
      if (hit) {
        this.hits += 1;
        hit.lastUsedAt = Date.now();
      } else {
        this.misses += 1;
      }
      return hit;
    }

    try {
      const db = await this.openDb();
      const entry = await new Promise<CachedPackageEntry | null>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
        const store = tx.objectStore(CACHE_STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const row = (req.result as CachedPackageEntry | undefined) ?? null;
          if (row) {
            row.lastUsedAt = Date.now();
            store.put(row);
          }
          resolve(row);
        };
        req.onerror = () => reject(req.error);
      });
      if (entry) this.hits += 1;
      else this.misses += 1;
      return entry;
    } catch {
      this.misses += 1;
      return null;
    }
  }

  async put(input: {
    key: string;
    url: string;
    packageName: string;
    version: string;
    arch: "x86" | "noarch";
    data: ArrayBuffer;
    expectedSha256?: string | null;
  }): Promise<{ ok: boolean; entry?: CachedPackageEntry; error?: string }> {
    if (input.data.byteLength === 0) {
      return { ok: false, error: "Refusing to cache empty package artifact." };
    }
    if (input.data.byteLength > this.maxArtifactBytes) {
      return {
        ok: false,
        error: `Artifact exceeds max cache size (${this.maxArtifactBytes} bytes).`,
      };
    }

    const sha256 = await computeSha256Hex(input.data);
    if (input.expectedSha256 && sha256 !== input.expectedSha256) {
      return {
        ok: false,
        error: `Package SHA-256 mismatch for ${input.packageName}@${input.version}.`,
      };
    }

    const now = Date.now();
    const entry: CachedPackageEntry = {
      key: input.key,
      url: input.url,
      packageName: input.packageName,
      version: input.version,
      arch: input.arch,
      sha256,
      byteLength: input.data.byteLength,
      lastUsedAt: now,
      createdAt: now,
      data: input.data.slice(0),
    };

    if (!this.hasIndexedDb()) {
      this.memoryFallback.set(entry.key, entry);
      await this.evictIfNeeded();
      return { ok: true, entry };
    }

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
        tx.objectStore(CACHE_STORE_NAME).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      await this.evictIfNeeded();
      return { ok: true, entry };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to persist package cache entry.",
      };
    }
  }

  /**
   * Deduplicates concurrent fetches for the same key and returns cached entry
   * when already present.
   */
  async getOrFetch(
    key: string,
    fetcher: () => Promise<{
      url: string;
      packageName: string;
      version: string;
      arch: "x86" | "noarch";
      data: ArrayBuffer;
      expectedSha256?: string | null;
    }>,
  ): Promise<{ entry: CachedPackageEntry; cacheHit: boolean }> {
    const existing = await this.get(key);
    if (existing) {
      return { entry: existing, cacheHit: true };
    }
    const inflight = this.inFlight.get(key);
    if (inflight) {
      const entry = await inflight;
      return { entry, cacheHit: true };
    }

    const task = (async () => {
      const fetched = await fetcher();
      const stored = await this.put({ key, ...fetched });
      if (!stored.ok || !stored.entry) {
        throw new Error(stored.error ?? `Failed to cache ${key}.`);
      }
      return stored.entry;
    })();
    this.inFlight.set(key, task);
    try {
      const entry = await task;
      return { entry, cacheHit: false };
    } finally {
      this.inFlight.delete(key);
    }
  }

  async evictIfNeeded(): Promise<number> {
    if (!this.hasIndexedDb()) {
      const entries = Array.from(this.memoryFallback.values()).sort(
        (a, b) => a.lastUsedAt - b.lastUsedAt,
      );
      let total = entries.reduce((sum, e) => sum + e.byteLength, 0);
      let evicted = 0;
      while (total > this.maxBytes && entries.length > 0) {
        const oldest = entries.shift()!;
        this.memoryFallback.delete(oldest.key);
        total -= oldest.byteLength;
        evicted += 1;
      }
      return evicted;
    }

    try {
      const db = await this.openDb();
      const entries = await new Promise<Array<Pick<CachedPackageEntry, "key" | "lastUsedAt" | "byteLength">>>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE_NAME, "readonly");
        const req = tx.objectStore(CACHE_STORE_NAME).openCursor();
        const rows: Array<Pick<CachedPackageEntry, "key" | "lastUsedAt" | "byteLength">> = [];
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) { resolve(rows); return; }
          const { key, lastUsedAt, byteLength } = cursor.value as CachedPackageEntry;
          rows.push({ key, lastUsedAt, byteLength });
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      entries.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
      let total = entries.reduce((sum, e) => sum + e.byteLength, 0);
      const toDelete: string[] = [];
      for (const e of entries) {
        if (total <= this.maxBytes) break;
        toDelete.push(e.key);
        total -= e.byteLength;
      }
      if (toDelete.length === 0) return 0;
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
        const store = tx.objectStore(CACHE_STORE_NAME);
        for (const key of toDelete) store.delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return toDelete.length;
    } catch {
      return 0;
    }
  }

  async getStats(): Promise<PackageCacheStats> {
    if (!this.hasIndexedDb()) {
      let totalBytes = 0;
      for (const e of this.memoryFallback.values()) totalBytes += e.byteLength;
      return {
        entryCount: this.memoryFallback.size,
        totalBytes,
        maxBytes: this.maxBytes,
        hits: this.hits,
        misses: this.misses,
      };
    }

    try {
      const db = await this.openDb();
      const entries = await new Promise<Array<Pick<CachedPackageEntry, "key" | "lastUsedAt" | "byteLength">>>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE_NAME, "readonly");
        const req = tx.objectStore(CACHE_STORE_NAME).openCursor();
        const rows: Array<Pick<CachedPackageEntry, "key" | "lastUsedAt" | "byteLength">> = [];
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) { resolve(rows); return; }
          const { key, lastUsedAt, byteLength } = cursor.value as CachedPackageEntry;
          rows.push({ key, lastUsedAt, byteLength });
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
      return {
        entryCount: entries.length,
        totalBytes: entries.reduce((sum, e) => sum + e.byteLength, 0),
        maxBytes: this.maxBytes,
        hits: this.hits,
        misses: this.misses,
      };
    } catch {
      return {
        entryCount: 0,
        totalBytes: 0,
        maxBytes: this.maxBytes,
        hits: this.hits,
        misses: this.misses,
      };
    }
  }

  async clear(): Promise<void> {
    this.memoryFallback.clear();
    if (!this.hasIndexedDb()) return;
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
        tx.objectStore(CACHE_STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore clear failures
    }
  }
}
