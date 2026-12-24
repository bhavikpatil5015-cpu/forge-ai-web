/**
 * Orivelo AI — Phase 6.1 Cloud Filesystem Engine
 *
 * Performs genuine filesystem operations inside an E2B Linux sandbox with:
 * - Strict workspace root isolation (`/home/user/workspace`)
 * - Path traversal & symlink protection
 * - File-size limits & binary (base64) support
 * - Targeted file patching & revision tracking
 * - Excluded dependency/secret filtering for durable persistence snapshots
 */

import {
  E2B_HOBBY_LIMITS,
  isExcludedFromPersistence,
  type CloudFileMetadata,
} from "../../lib/cloud-runtime/types.ts";
import { E2BAdapter, E2BError, shellQuote } from "./e2b-adapter.ts";
import type { PersistedFileSnapshot } from "./persistence.ts";

export interface SandboxHandle {
  sandboxId: string;
  domain?: string | null;
  envdAccessToken?: string;
  workspaceRoot: string;
}

/**
 * Resolves a validated relative path strictly inside the sandbox workspace root.
 */
export function resolveWorkspacePath(workspaceRoot: string, relativePath = ""): string {
  const root = workspaceRoot.replace(/\/+$/, "") || "/home/user/workspace";
  if (!relativePath || relativePath === ".") return root;
  const cleaned = relativePath.trim();
  if (
    cleaned.startsWith("/") ||
    cleaned.includes("\\") ||
    /[\0-\x1f\x7f:]/.test(cleaned)
  ) {
    throw new E2BError({
      category: "validation",
      message: `Unsafe workspace path: ${relativePath}`,
      retryable: false,
    });
  }
  const parts = cleaned.split("/");
  if (parts.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new E2BError({
      category: "validation",
      message: `Path traversal rejected: ${relativePath}`,
      retryable: false,
    });
  }
  return `${root}/${parts.join("/")}`;
}

export class CloudFilesystemEngine {
  private readonly adapter: E2BAdapter;
  private readonly revisions = new Map<string, number>();

  constructor(adapter: E2BAdapter) {
    this.adapter = adapter;
  }

  private revKey(sandboxId: string, relPath: string): string {
    return `${sandboxId}:${relPath}`;
  }

  getRevision(sandboxId: string, relPath: string): number {
    return this.revisions.get(this.revKey(sandboxId, relPath)) ?? 1;
  }

  private bumpRevision(sandboxId: string, relPath: string): number {
    const next = this.getRevision(sandboxId, relPath) + 1;
    this.revisions.set(this.revKey(sandboxId, relPath), next);
    return next;
  }

  async ensureWorkspace(handle: SandboxHandle): Promise<void> {
    const root = resolveWorkspacePath(handle.workspaceRoot);
    await this.adapter.runCommand(handle, {
      command: `mkdir -p ${shellQuote(root)}`,
      cwd: "/home/user",
      timeoutMs: 10_000,
    });
  }

  async listFiles(
    handle: SandboxHandle,
    relPath = "",
    recursive = true,
    maxEntries = 200,
  ): Promise<CloudFileMetadata[]> {
    const target = resolveWorkspacePath(handle.workspaceRoot, relPath);
    const root = resolveWorkspacePath(handle.workspaceRoot);
    const depthFlag = recursive ? "" : "-maxdepth 1";
    const limit = Math.max(1, Math.min(maxEntries, 1000));
    const cmd = [
      `if [ ! -e ${shellQuote(target)} ]; then exit 2; fi`,
      `find ${shellQuote(target)} ${depthFlag} -mindepth 1`,
      `-not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/.venv/*'`,
      `-printf '%y\\t%s\\t%T@\\t%P\\n' 2>/dev/null | head -n ${limit}`,
    ].join(" ");

    const out = await this.adapter.runCommand(handle, {
      command: cmd,
      cwd: root,
      timeoutMs: 15_000,
    });
    if (out.exitCode !== 0 && !out.stdout.trim()) {
      return [];
    }

    const prefix = relPath && relPath !== "." ? `${relPath.replace(/\/+$/, "")}/` : "";
    const entries: CloudFileMetadata[] = [];
    for (const line of out.stdout.split("\n")) {
      if (!line.trim()) continue;
      const [kind, sizeStr, mtimeStr, rawName] = line.split("\t");
      if (!rawName) continue;
      const rel = `${prefix}${rawName}`;
      entries.push({
        path: rel,
        name: rawName.split("/").pop() || rawName,
        type: kind === "d" ? "dir" : kind === "l" ? "symlink" : "file",
        size: Number(sizeStr) || 0,
        modifiedAt: Math.round((Number(mtimeStr) || Date.now() / 1000) * 1000),
      });
    }
    return entries;
  }

  async readFile(
    handle: SandboxHandle,
    relPath: string,
    encoding: "utf8" | "base64" = "utf8",
    maxBytes = E2B_HOBBY_LIMITS.defaultMaxFileBytes,
  ): Promise<{ path: string; content: string; size: number; revision: number }> {
    const abs = resolveWorkspacePath(handle.workspaceRoot, relPath);
    // Reject symlinks escaping the workspace root.
    const guard = await this.adapter.runCommand(handle, {
      command: `if [ -L ${shellQuote(abs)} ]; then echo SYMLINK; elif [ ! -f ${shellQuote(abs)} ]; then echo MISSING; else stat -c '%s' ${shellQuote(abs)}; fi`,
      cwd: handle.workspaceRoot,
      timeoutMs: 10_000,
    });
    const probe = guard.stdout.trim();
    if (probe === "SYMLINK") {
      throw new E2BError({
        category: "forbidden",
        message: `Refusing to read symlink: ${relPath}`,
        retryable: false,
      });
    }
    if (probe === "MISSING" || !probe) {
      throw new E2BError({
        category: "not_found",
        message: `File not found: ${relPath}`,
        retryable: false,
      });
    }
    const size = Number(probe);
    if (Number.isFinite(size) && size > maxBytes) {
      throw new E2BError({
        category: "validation",
        message: `File exceeds size limit (${size} > ${maxBytes} bytes): ${relPath}`,
        retryable: false,
      });
    }

    const file = await this.adapter.downloadFile(handle, abs, encoding);
    return {
      path: relPath,
      content: file.content,
      size: file.size,
      revision: this.getRevision(handle.sandboxId, relPath),
    };
  }

  async writeFile(
    handle: SandboxHandle,
    relPath: string,
    content: string,
    encoding: "utf8" | "base64" = "utf8",
    expectedRevision?: number,
  ): Promise<{ path: string; revision: number; size: number }> {
    if (expectedRevision !== undefined) {
      const current = this.getRevision(handle.sandboxId, relPath);
      if (current !== expectedRevision) {
        throw new E2BError({
          category: "conflict",
          message: `Revision conflict on ${relPath} (expected ${expectedRevision}, current ${current}).`,
          retryable: false,
        });
      }
    }
    const abs = resolveWorkspacePath(handle.workspaceRoot, relPath);
    const parent = abs.slice(0, abs.lastIndexOf("/"));
    await this.adapter.runCommand(handle, {
      command: `mkdir -p ${shellQuote(parent)}`,
      cwd: handle.workspaceRoot,
      timeoutMs: 10_000,
    });
    const size = encoding === "base64"
      ? Math.floor((content.length * 3) / 4)
      : new TextEncoder().encode(content).length;
    if (size > E2B_HOBBY_LIMITS.defaultMaxFileBytes) {
      throw new E2BError({
        category: "validation",
        message: `File exceeds maximum size limit (${E2B_HOBBY_LIMITS.defaultMaxFileBytes} bytes).`,
        retryable: false,
      });
    }
    await this.adapter.uploadFile(handle, abs, content, encoding);
    const revision = this.bumpRevision(handle.sandboxId, relPath);
    return { path: relPath, revision, size };
  }

  async patchFile(
    handle: SandboxHandle,
    relPath: string,
    before: string,
    after: string,
    expectedRevision?: number,
  ): Promise<{ path: string; revision: number; size: number }> {
    const current = await this.readFile(handle, relPath, "utf8");
    if (expectedRevision !== undefined && current.revision !== expectedRevision) {
      throw new E2BError({
        category: "conflict",
        message: `Revision conflict on ${relPath} (expected ${expectedRevision}, current ${current.revision}).`,
        retryable: false,
      });
    }
    const idx = current.content.indexOf(before);
    if (idx < 0) {
      throw new E2BError({
        category: "validation",
        message: `Patch target text not found in ${relPath}.`,
        retryable: false,
      });
    }
    const updated =
      current.content.slice(0, idx) + after + current.content.slice(idx + before.length);
    return this.writeFile(handle, relPath, updated, "utf8");
  }

  async createDirectory(handle: SandboxHandle, relPath: string): Promise<{ path: string }> {
    const abs = resolveWorkspacePath(handle.workspaceRoot, relPath);
    const out = await this.adapter.runCommand(handle, {
      command: `mkdir -p ${shellQuote(abs)}`,
      cwd: handle.workspaceRoot,
      timeoutMs: 10_000,
    });
    if (out.exitCode !== 0) {
      throw new E2BError({
        category: "command_failed",
        message: out.stderr || `Failed to create directory: ${relPath}`,
        retryable: false,
      });
    }
    return { path: relPath };
  }

  async moveFile(handle: SandboxHandle, from: string, to: string): Promise<{ from: string; to: string }> {
    const absFrom = resolveWorkspacePath(handle.workspaceRoot, from);
    const absTo = resolveWorkspacePath(handle.workspaceRoot, to);
    const parentTo = absTo.slice(0, absTo.lastIndexOf("/"));
    const out = await this.adapter.runCommand(handle, {
      command: `mkdir -p ${shellQuote(parentTo)} && mv -f ${shellQuote(absFrom)} ${shellQuote(absTo)}`,
      cwd: handle.workspaceRoot,
      timeoutMs: 10_000,
    });
    if (out.exitCode !== 0) {
      throw new E2BError({
        category: "command_failed",
        message: out.stderr || `Failed to move ${from} to ${to}`,
        retryable: false,
      });
    }
    this.bumpRevision(handle.sandboxId, to);
    return { from, to };
  }

  async deleteFile(
    handle: SandboxHandle,
    relPath: string,
    recursive = false,
    authorized = false,
  ): Promise<{ path: string; deleted: boolean }> {
    if (!authorized) {
      throw new E2BError({
        category: "forbidden",
        message: "Explicit authorization required before deleting files.",
        retryable: false,
      });
    }
    const abs = resolveWorkspacePath(handle.workspaceRoot, relPath);
    const flag = recursive ? "-rf" : "-f";
    const out = await this.adapter.runCommand(handle, {
      command: `rm ${flag} ${shellQuote(abs)}`,
      cwd: handle.workspaceRoot,
      timeoutMs: 10_000,
    });
    if (out.exitCode !== 0) {
      throw new E2BError({
        category: "command_failed",
        message: out.stderr || `Failed to delete ${relPath}`,
        retryable: false,
      });
    }
    return { path: relPath, deleted: true };
  }

  async searchFiles(
    handle: SandboxHandle,
    query: string,
    relPath = "",
    maxMatches = 60,
  ): Promise<Array<{ path: string; line: number; text: string }>> {
    const target = resolveWorkspacePath(handle.workspaceRoot, relPath);
    const root = resolveWorkspacePath(handle.workspaceRoot);
    const limit = Math.max(1, Math.min(maxMatches, 200));
    const cmd = [
      `grep -rnI --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.venv`,
      `-F -- ${shellQuote(query)} ${shellQuote(target)} 2>/dev/null | head -n ${limit}`,
    ].join(" ");
    const out = await this.adapter.runCommand(handle, {
      command: cmd,
      cwd: root,
      timeoutMs: 15_000,
    });
    if (!out.stdout.trim()) return [];
    const results: Array<{ path: string; line: number; text: string }> = [];
    for (const row of out.stdout.split("\n")) {
      const m = row.match(/^([^:]+):(\d+):(.*)$/);
      if (!m) continue;
      const cleanPath = m[1].startsWith(`${root}/`)
        ? m[1].slice(root.length + 1)
        : m[1];
      results.push({
        path: cleanPath,
        line: Number(m[2]) || 1,
        text: m[3].slice(0, 300),
      });
    }
    return results;
  }

  /**
   * Collects persistable project files (excluding node_modules, .venv, .git, secrets).
   */
  async snapshotForPersistence(
    handle: SandboxHandle,
    maxFiles: number = E2B_HOBBY_LIMITS.defaultMaxProjectFiles,
  ): Promise<PersistedFileSnapshot[]> {
    const entries = await this.listFiles(handle, "", true, maxFiles);
    const files: PersistedFileSnapshot[] = [];
    for (const entry of entries) {
      if (entry.type !== "file") continue;
      if (isExcludedFromPersistence(entry.path)) continue;
      if (entry.size > E2B_HOBBY_LIMITS.defaultMaxFileBytes) continue;
      try {
        const read = await this.readFile(handle, entry.path, "utf8");
        files.push({
          path: entry.path,
          content: read.content,
          encoding: "utf8",
          size: read.size,
        });
      } catch {
        // Skip unreadable or symlinked entries without aborting save.
      }
    }
    return files;
  }

  /**
   * Restores a saved file snapshot map into the sandbox workspace.
   */
  async restoreFromSnapshot(
    handle: SandboxHandle,
    snapshot: Record<string, { content: string; encoding?: "utf8" | "base64" }>,
  ): Promise<string[]> {
    await this.ensureWorkspace(handle);
    const restored: string[] = [];
    for (const [relPath, entry] of Object.entries(snapshot)) {
      if (isExcludedFromPersistence(relPath)) continue;
      await this.writeFile(handle, relPath, entry.content, entry.encoding ?? "utf8");
      restored.push(relPath);
    }
    return restored;
  }
}
