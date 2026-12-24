/**
 * Orivelo AI — Phase 5.4.1 Authoritative Persistent Filesystem
 *
 * Single source of truth for project files shared by Agent, Cline,
 * Code Studio, Live Preview, and browser execution runtimes.
 *
 * Persistence priority:
 * 1. OPFS (Origin Private File System) when supported
 * 2. IndexedDB (via `idb-keyval`) when available
 * 3. In-memory fallback (SSR / Node test environments)
 *
 * Mirrors the authoritative project array into `forge:dev-projects:${userId}`
 * in `localStorage` so existing Code Studio hydration & cross-tab storage
 * events remain seamlessly synchronized with zero duplicate state.
 */

import {
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  createProject as createStarterProject,
  normalizePath,
  saveProjects,
  searchProject,
  type Checkpoint,
  type DevProject,
  type SearchMatch,
} from "../dev-workspace.ts";
import { isSensitivePath } from "../dev-tools.ts";
import { checkStudioWriteConflict } from "../engine/unified-runtime.ts";
import type { FilesystemBackend } from "./types.ts";

export interface FileMutationResult {
  ok: boolean;
  path: string;
  revision: number;
  action: "created" | "modified" | "deleted" | "renamed";
  error?: string;
}

export interface TransactionOperation {
  type: "create" | "write" | "patch" | "delete" | "rename";
  path: string;
  content?: string;
  before?: string;
  nextPath?: string;
  expectedRevision?: number;
}

export interface TransactionResult {
  ok: boolean;
  applied: FileMutationResult[];
  error?: string;
}

export type FilesystemChangeListener = (event: {
  userId: string;
  projectId: string | null;
  paths: string[];
  reason: string;
  timestamp: number;
}) => void;

const encoder = new TextEncoder();

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function byteSize(text: string): number {
  return encoder.encode(text).length;
}

function validateSafePath(raw: string): string {
  const clean = normalizePath(raw);
  if (!clean || clean !== raw.trim()) {
    throw new Error(`Invalid or unsafe path: "${raw}"`);
  }
  if (isSensitivePath(clean)) {
    throw new Error(`Access denied for sensitive path: "${clean}"`);
  }
  return clean;
}

async function detectOpfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (
      typeof navigator === "undefined" ||
      !navigator.storage ||
      typeof navigator.storage.getDirectory !== "function"
    ) {
      return null;
    }
    return await navigator.storage.getDirectory();
  } catch {
    return null;
  }
}

async function writeOpfsSnapshot(
  userId: string,
  projects: DevProject[],
): Promise<boolean> {
  const root = await detectOpfsRoot();
  if (!root) return false;
  try {
    const dir = await root.getDirectoryHandle("orivelo-sandbox", { create: true });
    const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "anon";
    const fileHandle = await dir.getFileHandle(`${safeUser}.json`, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(projects));
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

async function readOpfsSnapshot(userId: string): Promise<DevProject[] | null> {
  const root = await detectOpfsRoot();
  if (!root) return null;
  try {
    const dir = await root.getDirectoryHandle("orivelo-sandbox", { create: false });
    const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "anon";
    const fileHandle = await dir.getFileHandle(`${safeUser}.json`, { create: false });
    const file = await fileHandle.getFile();
    const parsed = JSON.parse(await file.text());
    return Array.isArray(parsed) ? (parsed as DevProject[]) : null;
  } catch {
    return null;
  }
}

async function writeIdbSnapshot(userId: string, projects: DevProject[]): Promise<boolean> {
  try {
    if (typeof indexedDB === "undefined") return false;
    const { set } = await import("idb-keyval");
    await set(`orivelo:sandbox:v1:${userId}`, projects);
    return true;
  } catch {
    return false;
  }
}

async function readIdbSnapshot(userId: string): Promise<DevProject[] | null> {
  try {
    if (typeof indexedDB === "undefined") return null;
    const { get } = await import("idb-keyval");
    const parsed = await get<DevProject[]>(`orivelo:sandbox:v1:${userId}`);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readLegacyLocalProjects(storageKey: string): DevProject[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DevProject[]) : [];
  } catch {
    return [];
  }
}

export class SandboxFilesystem {
  readonly userId: string;
  readonly storageKey: string;
  private projects: DevProject[] = [];
  private activeProjectId: string | null = null;
  private revisions = new Map<string, Map<string, number>>();
  private unsavedPaths = new Map<string, Set<string>>();
  private listeners = new Set<FilesystemChangeListener>();
  private backend: FilesystemBackend = "memory";
  private initialized = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingNotifyPaths = new Set<string>();
  private pendingNotifyReason = "update";

  constructor(userId: string) {
    this.userId = userId;
    this.storageKey = `forge:dev-projects:${userId}`;
  }

  getBackend(): FilesystemBackend {
    return this.backend;
  }

  async initialize(): Promise<{ backend: FilesystemBackend; projectCount: number }> {
    if (this.initialized) {
      return { backend: this.backend, projectCount: this.projects.length };
    }
    const legacy = readLegacyLocalProjects(this.storageKey);
    const opfs = await readOpfsSnapshot(this.userId);
    if (opfs) {
      this.backend = "opfs";
      this.projects = mergeProjectLists(opfs, legacy);
    } else {
      const idb = await readIdbSnapshot(this.userId);
      if (idb) {
        this.backend = "indexeddb";
        this.projects = mergeProjectLists(idb, legacy);
      } else if (await detectOpfsRoot()) {
        this.backend = "opfs";
        this.projects = legacy;
      } else if (typeof indexedDB !== "undefined") {
        this.backend = "indexeddb";
        this.projects = legacy;
      } else {
        this.backend = "memory";
        this.projects = legacy;
      }
    }
    for (const p of this.projects) {
      this.ensureProjectRevisions(p);
    }
    if (!this.activeProjectId && this.projects.length > 0) {
      this.activeProjectId = this.projects[0].id;
    }
    this.initialized = true;
    return { backend: this.backend, projectCount: this.projects.length };
  }

  /**
   * Synchronize in-memory state from Code Studio's localStorage mirror
   * when external edits occur in another tab or UI control.
   */
  syncFromStorage(): boolean {
    const legacy = readLegacyLocalProjects(this.storageKey);
    if (!legacy.length && !this.projects.length) return false;
    this.projects = legacy;
    for (const p of this.projects) {
      this.ensureProjectRevisions(p);
    }
    if (this.activeProjectId && !this.projects.some((p) => p.id === this.activeProjectId)) {
      this.activeProjectId = this.projects[0]?.id ?? null;
    }
    return true;
  }

  setUnsavedPaths(projectId: string, paths: Iterable<string>) {
    this.unsavedPaths.set(projectId, new Set(paths));
  }

  subscribe(listener: FilesystemChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listProjects(): DevProject[] {
    return this.projects.map((p) => cloneProject(p));
  }

  getActiveProjectId(): string | null {
    return this.activeProjectId;
  }

  getProject(projectId?: string | null): DevProject | null {
    const id = projectId ?? this.activeProjectId;
    if (!id) return null;
    const found = this.projects.find((p) => p.id === id);
    return found ? cloneProject(found) : null;
  }

  selectProject(projectId: string): DevProject {
    const found = this.projects.find((p) => p.id === projectId);
    if (!found) {
      throw new Error(`Project not found: ${projectId}`);
    }
    this.activeProjectId = found.id;
    this.scheduleNotify(found.id, [], "project_selected");
    return cloneProject(found);
  }

  createProject(name: string, template: DevProject["template"] = "web"): DevProject {
    const project = createStarterProject(name, template);
    this.projects = [project, ...this.projects];
    this.activeProjectId = project.id;
    this.ensureProjectRevisions(project);
    this.persistNow(project.id, project.files.map((f) => f.path), "project_created");
    return cloneProject(project);
  }

  deleteProject(projectId: string, authorized = false): boolean {
    if (!authorized) {
      throw new Error("Authorization required before deleting a project.");
    }
    const idx = this.projects.findIndex((p) => p.id === projectId);
    if (idx < 0) return false;
    this.projects.splice(idx, 1);
    this.revisions.delete(projectId);
    this.unsavedPaths.delete(projectId);
    if (this.activeProjectId === projectId) {
      this.activeProjectId = this.projects[0]?.id ?? null;
    }
    this.persistNow(this.activeProjectId, [], "project_deleted");
    return true;
  }

  listFiles(projectId?: string | null, prefix?: string): string[] {
    const p = this.requireProjectMutable(projectId);
    const cleanPrefix = prefix ? normalizePath(prefix) ?? "" : "";
    return p.files
      .map((f) => f.path)
      .filter((path) => !cleanPrefix || path.startsWith(cleanPrefix))
      .sort((a, b) => a.localeCompare(b));
  }

  readFile(path: string, projectId?: string | null): {
    path: string;
    content: string;
    revision: number;
    updatedAt: number;
  } {
    const clean = validateSafePath(path);
    const p = this.requireProjectMutable(projectId);
    const file = p.files.find((f) => f.path === clean);
    if (!file) {
      throw new Error(`File not found: ${clean}`);
    }
    return {
      path: file.path,
      content: file.content,
      revision: this.getFileRevision(p.id, clean),
      updatedAt: file.updatedAt,
    };
  }

  getFileRevision(projectId: string, path: string): number {
    return this.revisions.get(projectId)?.get(path) ?? 1;
  }

  getProjectRevisions(projectId?: string | null): Record<string, number> {
    const p = this.requireProjectMutable(projectId);
    const map = this.ensureProjectRevisions(p);
    return Object.fromEntries(map.entries());
  }

  createFile(
    path: string,
    content: string,
    projectId?: string | null,
    overwrite = false,
  ): FileMutationResult {
    const clean = validateSafePath(path);
    if (byteSize(content) > MAX_FILE_BYTES) {
      throw new Error(`File exceeds ${MAX_FILE_BYTES} byte limit: ${clean}`);
    }
    const p = this.requireProjectMutable(projectId);
    const existing = p.files.find((f) => f.path === clean);
    if (existing && !overwrite) {
      return this.writeFile(clean, content, p.id);
    }
    if (!existing && p.files.length >= MAX_PROJECT_FILES) {
      throw new Error(`Project exceeds maximum file limit (${MAX_PROJECT_FILES}).`);
    }
    this.assertNoConflict(p.id, clean);
    const now = Date.now();
    if (existing) {
      existing.content = content;
      existing.updatedAt = now;
    } else {
      p.files.push({ path: clean, content, updatedAt: now });
    }
    p.updatedAt = now;
    const revision = this.bumpRevision(p.id, clean);
    this.persistNow(p.id, [clean], existing ? "file_modified" : "file_created");
    return {
      ok: true,
      path: clean,
      revision,
      action: existing ? "modified" : "created",
    };
  }

  writeFile(
    path: string,
    content: string,
    projectId?: string | null,
    expectedRevision?: number,
  ): FileMutationResult {
    const clean = validateSafePath(path);
    if (byteSize(content) > MAX_FILE_BYTES) {
      throw new Error(`File exceeds ${MAX_FILE_BYTES} byte limit: ${clean}`);
    }
    const p = this.requireProjectMutable(projectId);
    this.assertNoConflict(p.id, clean, expectedRevision);
    const now = Date.now();
    const existing = p.files.find((f) => f.path === clean);
    if (existing) {
      existing.content = content;
      existing.updatedAt = now;
    } else {
      if (p.files.length >= MAX_PROJECT_FILES) {
        throw new Error(`Project exceeds maximum file limit (${MAX_PROJECT_FILES}).`);
      }
      p.files.push({ path: clean, content, updatedAt: now });
    }
    p.updatedAt = now;
    const revision = this.bumpRevision(p.id, clean);
    this.persistNow(p.id, [clean], existing ? "file_modified" : "file_created");
    return {
      ok: true,
      path: clean,
      revision,
      action: existing ? "modified" : "created",
    };
  }

  patchFile(
    path: string,
    before: string,
    content: string,
    projectId?: string | null,
    expectedRevision?: number,
  ): FileMutationResult {
    const clean = validateSafePath(path);
    const p = this.requireProjectMutable(projectId);
    this.assertNoConflict(p.id, clean, expectedRevision);
    const file = p.files.find((f) => f.path === clean);
    if (!file) {
      throw new Error(`File not found: ${clean}`);
    }
    const idx = file.content.indexOf(before);
    if (idx < 0) {
      throw new Error(`Patch target not found in ${clean}.`);
    }
    const updated =
      file.content.slice(0, idx) + content + file.content.slice(idx + before.length);
    if (byteSize(updated) > MAX_FILE_BYTES) {
      throw new Error(`Patched file exceeds ${MAX_FILE_BYTES} byte limit: ${clean}`);
    }
    const now = Date.now();
    file.content = updated;
    file.updatedAt = now;
    p.updatedAt = now;
    const revision = this.bumpRevision(p.id, clean);
    this.persistNow(p.id, [clean], "file_modified");
    return { ok: true, path: clean, revision, action: "modified" };
  }

  renameOrMoveFile(
    fromPath: string,
    toPath: string,
    projectId?: string | null,
  ): FileMutationResult {
    const from = validateSafePath(fromPath);
    const to = validateSafePath(toPath);
    const p = this.requireProjectMutable(projectId);
    const file = p.files.find((f) => f.path === from);
    if (!file) throw new Error(`File not found: ${from}`);
    if (p.files.some((f) => f.path === to)) {
      throw new Error(`Destination already exists: ${to}`);
    }
    this.assertNoConflict(p.id, from);
    this.assertNoConflict(p.id, to);
    file.path = to;
    file.updatedAt = Date.now();
    p.updatedAt = file.updatedAt;
    const revMap = this.ensureProjectRevisions(p);
    revMap.delete(from);
    const revision = this.bumpRevision(p.id, to);
    this.persistNow(p.id, [from, to], "file_renamed");
    return { ok: true, path: to, revision, action: "renamed" };
  }

  deleteFile(
    path: string,
    projectId?: string | null,
    authorized = false,
  ): FileMutationResult {
    if (!authorized) {
      throw new Error("Authorization required before deleting files.");
    }
    const clean = validateSafePath(path);
    const p = this.requireProjectMutable(projectId);
    const idx = p.files.findIndex((f) => f.path === clean);
    if (idx < 0) throw new Error(`File not found: ${clean}`);
    this.assertNoConflict(p.id, clean);
    p.files.splice(idx, 1);
    p.updatedAt = Date.now();
    const revMap = this.ensureProjectRevisions(p);
    const revision = revMap.get(clean) ?? 1;
    revMap.delete(clean);
    this.persistNow(p.id, [clean], "file_deleted");
    return { ok: true, path: clean, revision, action: "deleted" };
  }

  searchCode(
    query: string,
    projectId?: string | null,
    maxMatches = 60,
  ): SearchMatch[] {
    const p = this.requireProjectMutable(projectId);
    return searchProject(p.files, query, maxMatches);
  }

  /**
   * Execute multiple file mutations atomically: if any operation fails,
   * the entire project file state and revisions roll back cleanly.
   */
  applyTransaction(
    operations: TransactionOperation[],
    projectId?: string | null,
    authorizedDeletes = false,
  ): TransactionResult {
    const p = this.requireProjectMutable(projectId);
    const backupFiles = p.files.map((f) => ({ ...f }));
    const backupUpdatedAt = p.updatedAt;
    const backupRevisions = new Map(this.ensureProjectRevisions(p));
    const applied: FileMutationResult[] = [];
    try {
      for (const op of operations) {
        if (op.type === "create") {
          applied.push(this.createFile(op.path, op.content ?? "", p.id, true));
        } else if (op.type === "write") {
          applied.push(
            this.writeFile(op.path, op.content ?? "", p.id, op.expectedRevision),
          );
        } else if (op.type === "patch") {
          applied.push(
            this.patchFile(
              op.path,
              op.before ?? "",
              op.content ?? "",
              p.id,
              op.expectedRevision,
            ),
          );
        } else if (op.type === "rename") {
          applied.push(this.renameOrMoveFile(op.path, op.nextPath ?? "", p.id));
        } else if (op.type === "delete") {
          applied.push(this.deleteFile(op.path, p.id, authorizedDeletes));
        }
      }
      return { ok: true, applied };
    } catch (err) {
      p.files = backupFiles;
      p.updatedAt = backupUpdatedAt;
      this.revisions.set(p.id, backupRevisions);
      this.persistNow(p.id, [], "transaction_rolled_back");
      return {
        ok: false,
        applied: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  createCheckpoint(label: string, projectId?: string | null): Checkpoint {
    const p = this.requireProjectMutable(projectId);
    const checkpoint: Checkpoint = {
      id: makeId("cp"),
      label: label.trim().slice(0, 120) || "Checkpoint",
      createdAt: Date.now(),
      files: p.files.map((f) => ({ ...f })),
    };
    p.checkpoints = [checkpoint, ...p.checkpoints].slice(0, 30);
    p.updatedAt = checkpoint.createdAt;
    this.persistNow(p.id, [], "checkpoint_created");
    return { ...checkpoint, files: checkpoint.files.map((f) => ({ ...f })) };
  }

  rollbackCheckpoint(checkpointId: string, projectId?: string | null): {
    ok: boolean;
    restoredFiles: string[];
    safetyCheckpointId: string;
  } {
    const p = this.requireProjectMutable(projectId);
    const target = p.checkpoints.find((c) => c.id === checkpointId);
    if (!target) {
      throw new Error(`Checkpoint not found: ${checkpointId}`);
    }
    const safety = this.createCheckpoint("Before rollback", p.id);
    p.files = target.files.map((f) => ({ ...f }));
    p.updatedAt = Date.now();
    const revMap = this.ensureProjectRevisions(p);
    for (const f of p.files) {
      revMap.set(f.path, (revMap.get(f.path) ?? 0) + 1);
    }
    this.persistNow(
      p.id,
      p.files.map((f) => f.path),
      "checkpoint_restored",
    );
    return {
      ok: true,
      restoredFiles: p.files.map((f) => f.path),
      safetyCheckpointId: safety.id,
    };
  }

  dispose() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
    this.listeners.clear();
  }

  private requireProjectMutable(projectId?: string | null): DevProject {
    const id = projectId ?? this.activeProjectId;
    if (!id) {
      throw new Error("No active project. Call create_project first.");
    }
    const found = this.projects.find((p) => p.id === id);
    if (!found) {
      throw new Error(`Project not found: ${id}`);
    }
    return found;
  }

  private ensureProjectRevisions(project: DevProject): Map<string, number> {
    let map = this.revisions.get(project.id);
    if (!map) {
      map = new Map();
      for (const file of project.files) {
        map.set(file.path, 1);
      }
      this.revisions.set(project.id, map);
    }
    return map;
  }

  private bumpRevision(projectId: string, path: string): number {
    const p = this.projects.find((item) => item.id === projectId);
    const map = p ? this.ensureProjectRevisions(p) : new Map<string, number>();
    const next = (map.get(path) ?? 0) + 1;
    map.set(path, next);
    this.revisions.set(projectId, map);
    return next;
  }

  private assertNoConflict(
    projectId: string,
    path: string,
    expectedRevision?: number,
  ) {
    const unsaved = this.unsavedPaths.get(projectId) ?? new Set<string>();
    const check = checkStudioWriteConflict({
      path,
      unsavedPaths: unsaved,
      expectedRevision:
        expectedRevision !== undefined ? String(expectedRevision) : undefined,
      currentRevision: String(this.getFileRevision(projectId, path)),
    });
    if (!check.allowed) {
      throw new Error(check.message ?? `Write conflict on ${path}`);
    }
  }

  private persistNow(projectId: string | null, paths: string[], reason: string) {
    if (typeof localStorage !== "undefined") {
      saveProjects(this.storageKey, this.projects);
    }
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      void this.flushAsyncPersistence();
    }, 120);
    this.scheduleNotify(projectId, paths, reason);
  }

  async flushAsyncPersistence(): Promise<void> {
    if (this.backend === "opfs") {
      const ok = await writeOpfsSnapshot(this.userId, this.projects);
      if (ok) return;
      this.backend = typeof indexedDB !== "undefined" ? "indexeddb" : "memory";
    }
    if (this.backend === "indexeddb") {
      await writeIdbSnapshot(this.userId, this.projects);
    }
  }

  private scheduleNotify(projectId: string | null, paths: string[], reason: string) {
    for (const p of paths) this.pendingNotifyPaths.add(p);
    this.pendingNotifyReason = reason;
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      const batch = Array.from(this.pendingNotifyPaths);
      this.pendingNotifyPaths.clear();
      const evt = {
        userId: this.userId,
        projectId,
        paths: batch,
        reason: this.pendingNotifyReason,
        timestamp: Date.now(),
      };
      for (const listener of this.listeners) {
        try {
          listener(evt);
        } catch {
          // Listener errors must not break filesystem consistency.
        }
      }
    }, 16);
  }
}

function cloneProject(p: DevProject): DevProject {
  return {
    ...p,
    files: p.files.map((f) => ({ ...f })),
    checkpoints: p.checkpoints.map((c) => ({
      ...c,
      files: c.files.map((f) => ({ ...f })),
    })),
  };
}

function mergeProjectLists(primary: DevProject[], secondary: DevProject[]): DevProject[] {
  const byId = new Map<string, DevProject>();
  for (const p of secondary) {
    if (p && typeof p.id === "string") byId.set(p.id, p);
  }
  for (const p of primary) {
    if (!p || typeof p.id !== "string") continue;
    const prev = byId.get(p.id);
    if (!prev || p.updatedAt >= prev.updatedAt) {
      byId.set(p.id, p);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

const registry = new Map<string, SandboxFilesystem>();

export function getSharedSandboxFilesystem(userId: string): SandboxFilesystem {
  const existing = registry.get(userId);
  if (existing) return existing;
  const fs = new SandboxFilesystem(userId);
  registry.set(userId, fs);
  return fs;
}
