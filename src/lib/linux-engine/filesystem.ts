/**
 * Orivelo Linux Engine — Virtual Filesystem & Incremental Sync Coordinator
 *
 * Security & Performance:
 * - Strictly blocks path traversal (`..`), absolute system escapes, null bytes,
 *   control characters, and excessive path depth.
 * - Batches change notifications to avoid React re-render storms.
 * - Provides deterministic UTF-8 safe base64 serialization & POSIX shell
 *   quoting for real file sync with the guest Linux `/workspace` directory.
 */

import {
  computeContentHash,
  computeFileSyncDelta,
  utf8ByteLength,
  type LinuxPersistenceStore,
} from "./persistence.ts";
import {
  LINUX_LIMITS,
  type FileChangeEvent,
  type FileSyncDelta,
  type VirtualFileEntry,
} from "./types.ts";

export const GUEST_WORKSPACE_ROOT = "/workspace";

/**
 * Validates and normalizes a workspace-relative virtual path.
 * Returns null for any unsafe or traversal-like path.
 */
export function validateVirtualPath(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;
  if (/^[\\/]/.test(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return null;

  const normalized = trimmed.replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (segments.length > 16) return null;
  const clean: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return null;
    if (seg.includes("\0")) return null;
    clean.push(seg);
  }
  return clean.join("/");
}

/**
 * POSIX single-quote escaping for safe command construction inside guest Linux.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * UTF-8 safe Base64 encode (works identically in Browser & Node).
 */
export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * UTF-8 safe Base64 decode (works identically in Browser & Node).
 */
export function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * Builds POSIX shell commands that write a real file inside `/workspace` using
 * chunked base64 so serial buffers never overflow on Android Chrome.
 */
export function buildGuestWriteCommands(
  relativePath: string,
  content: string,
  workspaceRoot = GUEST_WORKSPACE_ROOT,
): string[] | null {
  const clean = validateVirtualPath(relativePath);
  if (!clean) return null;
  const fullPath = `${workspaceRoot}/${clean}`;
  const parentDir = fullPath.slice(0, fullPath.lastIndexOf("/")) || workspaceRoot;
  const tmpPath = `${fullPath}.orivelo_tmp`;
  const b64 = encodeBase64Utf8(content);

  const commands: string[] = [
    `mkdir -p ${shellQuote(parentDir)}`,
    `: > ${shellQuote(tmpPath)}`,
  ];

  const chunkLen = LINUX_LIMITS.serialSyncChunkChars;
  for (let i = 0; i < b64.length; i += chunkLen) {
    const chunk = b64.slice(i, i + chunkLen);
    commands.push(`printf '%s' ${shellQuote(chunk)} >> ${shellQuote(tmpPath)}`);
  }

  commands.push(`base64 -d ${shellQuote(tmpPath)} > ${shellQuote(fullPath)} && rm -f ${shellQuote(tmpPath)}`);
  return commands;
}

export function buildGuestDeleteCommand(
  relativePath: string,
  workspaceRoot = GUEST_WORKSPACE_ROOT,
): string | null {
  const clean = validateVirtualPath(relativePath);
  if (!clean) return null;
  return `rm -f ${shellQuote(`${workspaceRoot}/${clean}`)}`;
}

export function buildGuestReadCommand(
  relativePath: string,
  workspaceRoot = GUEST_WORKSPACE_ROOT,
): string | null {
  const clean = validateVirtualPath(relativePath);
  if (!clean) return null;
  return `base64 ${shellQuote(`${workspaceRoot}/${clean}`)}`;
}

export class LinuxVirtualFilesystem {
  private readonly store: LinuxPersistenceStore;
  private files = new Map<string, VirtualFileEntry>();
  private initialized = false;
  private listeners = new Set<(event: FileChangeEvent) => void>();
  private pendingPaths = new Set<string>();
  private pendingKind: FileChangeEvent["kind"] = "sync";
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(store: LinuxPersistenceStore) {
    this.store = store;
  }

  get backend() {
    return this.store.backend;
  }

  async init(): Promise<Map<string, VirtualFileEntry>> {
    if (!this.initialized) {
      this.files = await this.store.loadAll();
      this.initialized = true;
    }
    return this.listMap();
  }

  listMap(): Map<string, VirtualFileEntry> {
    return new Map(this.files);
  }

  listFiles(): VirtualFileEntry[] {
    return Array.from(this.files.values()).sort((a, b) =>
      a.path.localeCompare(b.path),
    );
  }

  getFile(path: string): VirtualFileEntry | null {
    const clean = validateVirtualPath(path);
    if (!clean) return null;
    return this.files.get(clean) ?? null;
  }

  async writeFile(
    rawPath: string,
    content: string,
  ): Promise<{ ok: boolean; entry?: VirtualFileEntry; error?: string }> {
    const clean = validateVirtualPath(rawPath);
    if (!clean) return { ok: false, error: "Invalid or unsafe file path." };
    const byteLength = utf8ByteLength(content);
    if (byteLength > LINUX_LIMITS.maxFileBytes) {
      return {
        ok: false,
        error: `File exceeds ${LINUX_LIMITS.maxFileBytes} byte limit.`,
      };
    }
    if (!this.files.has(clean) && this.files.size >= LINUX_LIMITS.maxFiles) {
      return {
        ok: false,
        error: `Workspace file limit (${LINUX_LIMITS.maxFiles}) reached.`,
      };
    }
    let currentBytes = 0;
    for (const [k, v] of this.files) {
      if (k !== clean) currentBytes += v.byteLength;
    }
    if (currentBytes + byteLength > LINUX_LIMITS.maxWorkspaceBytes) {
      return {
        ok: false,
        error: `Workspace storage quota (${LINUX_LIMITS.maxWorkspaceBytes} bytes) exceeded.`,
      };
    }

    const hash = computeContentHash(content);
    const prev = this.files.get(clean);
    if (prev && prev.hash === hash && prev.content === content) {
      return { ok: true, entry: prev };
    }

    const entry: VirtualFileEntry = {
      path: clean,
      content,
      updatedAt: Date.now(),
      hash,
      byteLength,
    };
    this.files.set(clean, entry);
    await this.store.putFile(entry);
    this.emitBatched("upsert", [clean]);
    return { ok: true, entry };
  }

  async deleteFile(rawPath: string): Promise<boolean> {
    const clean = validateVirtualPath(rawPath);
    if (!clean || !this.files.has(clean)) return false;
    this.files.delete(clean);
    await this.store.deleteFile(clean);
    this.emitBatched("delete", [clean]);
    return true;
  }

  /**
   * Incrementally syncs an array of IDE project files into persistent storage,
   * writing ONLY changed files and removing deleted paths.
   */
  async syncFromProject(
    incoming: ReadonlyArray<{ path: string; content: string; updatedAt?: number }>,
  ): Promise<{ delta: FileSyncDelta; rejected: Array<{ path: string; reason: string }> }> {
    await this.init();
    const { delta, rejected } = computeFileSyncDelta(
      this.files,
      incoming,
      validateVirtualPath,
    );
    if (delta.upserted.length > 0 || delta.deleted.length > 0) {
      await this.store.applyDelta(delta);
      for (const path of delta.deleted) this.files.delete(path);
      for (const entry of delta.upserted) this.files.set(entry.path, entry);
      this.emitBatched(
        "sync",
        [...delta.upserted.map((u) => u.path), ...delta.deleted],
      );
    }
    return { delta, rejected };
  }

  async clear(): Promise<void> {
    this.files.clear();
    await this.store.clear();
    this.emitBatched("clear", []);
  }

  async getUsage(): Promise<{ fileCount: number; totalBytes: number }> {
    let totalBytes = 0;
    for (const entry of this.files.values()) totalBytes += entry.byteLength;
    return { fileCount: this.files.size, totalBytes };
  }

  subscribe(listener: (event: FileChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.pendingPaths.clear();
    this.listeners.clear();
  }

  private emitBatched(kind: FileChangeEvent["kind"], paths: string[]): void {
    this.pendingKind = kind;
    for (const p of paths) this.pendingPaths.add(p);
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const event: FileChangeEvent = {
        kind: this.pendingKind,
        paths: Array.from(this.pendingPaths),
        timestamp: Date.now(),
      };
      this.pendingPaths.clear();
      for (const listener of this.listeners) {
        try {
          listener(event);
        } catch {
          // Isolate listener errors
        }
      }
    }, LINUX_LIMITS.fsBatchIntervalMs);
  }
}
