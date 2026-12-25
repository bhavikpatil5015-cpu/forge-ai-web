/**
 * Orivelo AI — Unified IDE ↔ Chat ↔ Cloud Runtime Sync Bridge
 *
 * Keeps Chat (runCloudChatAgent), the shared SandboxFilesystem
 * (`forge:dev-projects:${userId}`), the VS Code–style IdeWorkspace, and
 * the E2B Cloud Runtime synchronized in real time without duplicating state.
 *
 * Guarantees:
 * - Never overwrites unsaved user edits in the IDE.
 * - Never auto-navigates away from Chat; provides explicit handoff state
 *   consumed only when the user clicks "Open in IDE".
 * - Never simulates cloud execution (returns honest ok/skipped status).
 */

import {
  normalizePath,
  saveProjects,
  loadProjects,
  type DevProject,
  type ProjectFile,
} from "../dev-workspace.ts";
import { getSharedSandboxFilesystem } from "../sandbox/filesystem.ts";
import { invokeCloudRuntimeTool } from "../cloud-runtime/client.ts";

export interface PendingIdeOpenTarget {
  projectId: string;
  filePath?: string;
  requestedAt: number;
}

const PENDING_OPEN_PREFIX = "orivelo:ide-open:";

function pendingOpenKey(userId: string): string {
  return `${PENDING_OPEN_PREFIX}${userId}`;
}

/**
 * Records an explicit user request to open a specific project (and optional
 * file) when navigating to the IDE. Never triggers navigation on its own.
 */
export function setPendingIdeOpen(
  userId: string,
  projectId: string,
  filePath?: string,
): void {
  if (typeof localStorage === "undefined" || !userId || !projectId) return;
  try {
    const payload: PendingIdeOpenTarget = {
      projectId,
      ...(filePath ? { filePath: normalizePath(filePath) ?? filePath } : {}),
      requestedAt: Date.now(),
    };
    localStorage.setItem(pendingOpenKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore quota/storage restrictions.
  }
}

/**
 * Reads and clears any pending "Open in IDE" target for this user.
 */
export function consumePendingIdeOpen(
  userId: string,
): PendingIdeOpenTarget | null {
  if (typeof localStorage === "undefined" || !userId) return null;
  try {
    const key = pendingOpenKey(userId);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    localStorage.removeItem(key);
    const parsed = JSON.parse(raw) as Partial<PendingIdeOpenTarget>;
    if (
      !parsed ||
      typeof parsed.projectId !== "string" ||
      !parsed.projectId.trim()
    ) {
      return null;
    }
    return {
      projectId: parsed.projectId,
      filePath:
        typeof parsed.filePath === "string" ? parsed.filePath : undefined,
      requestedAt:
        typeof parsed.requestedAt === "number"
          ? parsed.requestedAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

export interface SyncCloudFilesResult {
  synced: string[];
  skipped: string[];
  projectId: string;
}

/**
 * Mirrors files created or modified in the E2B cloud workspace into the
 * shared `SandboxFilesystem` and `localStorage` mirror used by `IdeWorkspace`.
 *
 * Respects unsaved user edits in the IDE and preserves exact `projectId`
 * continuity so "Open in IDE" opens the live project built in Chat.
 */
export function syncCloudFilesToLocalProject(
  userId: string,
  projectId: string,
  projectName: string,
  files: ReadonlyArray<{ path: string; content: string }>,
  options?: {
    unsavedPaths?: ReadonlySet<string>;
    checkpointLabel?: string;
  },
): SyncCloudFilesResult {
  const synced: string[] = [];
  const skipped: string[] = [];
  if (!userId || !projectId) {
    return { synced, skipped, projectId };
  }

  const fs = getSharedSandboxFilesystem(userId);
  const storageKey = `forge:dev-projects:${userId}`;
  const unsaved = options?.unsavedPaths ?? new Set<string>();
  const now = Date.now();

  // Read existing projects from localStorage when available so we never
  // clobber projects created directly inside IdeWorkspace.
  const existingProjects: DevProject[] =
    typeof localStorage !== "undefined"
      ? loadProjects(storageKey)
      : fs.listProjects();

  let project = existingProjects.find((p) => p.id === projectId);
  const isNewProject = !project;
  if (!project) {
    project = {
      id: projectId,
      name: projectName.trim().slice(0, 80) || projectId,
      template: "web",
      createdAt: now,
      updatedAt: now,
      files: [],
      checkpoints: [],
    };
  }

  const fileMap = new Map<string, ProjectFile>();
  for (const f of project.files) fileMap.set(f.path, { ...f });

  for (const entry of files) {
    const clean = normalizePath(entry.path);
    if (!clean) {
      skipped.push(entry.path);
      continue;
    }
    if (unsaved.has(clean)) {
      skipped.push(clean);
      continue;
    }
    const prev = fileMap.get(clean);
    if (prev && prev.content === entry.content) {
      continue;
    }
    fileMap.set(clean, {
      path: clean,
      content: entry.content,
      updatedAt: now,
    });
    synced.push(clean);
  }

  if (!isNewProject && synced.length === 0 && !options?.checkpointLabel) {
    return { synced, skipped, projectId };
  }

  const updatedProject: DevProject = {
    ...project,
    name: project.name || projectName || projectId,
    updatedAt: now,
    files: Array.from(fileMap.values()).sort((a, b) =>
      a.path.localeCompare(b.path),
    ),
    checkpoints: options?.checkpointLabel
      ? [
          {
            id: `cp_${now}_${Math.random().toString(36).slice(2, 7)}`,
            label: options.checkpointLabel.slice(0, 120),
            createdAt: now,
            files: Array.from(fileMap.values()).map((f) => ({ ...f })),
          },
          ...project.checkpoints,
        ].slice(0, 30)
      : project.checkpoints,
  };

  const nextProjects = isNewProject
    ? [updatedProject, ...existingProjects]
    : existingProjects.map((p) => (p.id === projectId ? updatedProject : p));

  if (typeof localStorage !== "undefined") {
    saveProjects(storageKey, nextProjects);
  }
  fs.syncFromStorage();

  // Notify same-tab listeners (e.g., IdeWorkspace) immediately.
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(storageKey));
    } catch {
      // Ignore environments without CustomEvent/Event dispatch.
    }
  }

  return { synced, skipped, projectId };
}

/**
 * Returns a compact summary of existing files for a project in local storage
 * or the shared SandboxFilesystem so Chat can continue editing seamlessly.
 */
export function getLocalProjectFileSummary(
  userId: string,
  projectId: string,
): { count: number; paths: string[]; projectName: string | null } {
  if (!userId || !projectId) {
    return { count: 0, paths: [], projectName: null };
  }
  const storageKey = `forge:dev-projects:${userId}`;
  const projects =
    typeof localStorage !== "undefined"
      ? loadProjects(storageKey)
      : getSharedSandboxFilesystem(userId).listProjects();
  const project = projects.find((p) => p.id === projectId);
  if (!project) return { count: 0, paths: [], projectName: null };
  return {
    count: project.files.length,
    paths: project.files.map((f) => f.path).sort((a, b) => a.localeCompare(b)),
    projectName: project.name,
  };
}

/**
 * Pushes a saved IDE file edit back to an active E2B cloud workspace.
 * Honest no-op when the cloud runtime is unconfigured or offline.
 */
export async function syncLocalFileToCloud(
  userId: string,
  projectId: string,
  path: string,
  content: string,
  invokeTool: typeof invokeCloudRuntimeTool = invokeCloudRuntimeTool,
): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const clean = normalizePath(path);
  if (!clean || !userId || !projectId) {
    return { ok: false, skipped: true, error: "Invalid sync parameters." };
  }
  try {
    const res = await invokeTool(userId, projectId, "write_file", {
      path: clean,
      content,
    });
    if (!res.ok) {
      const cat = res.error?.category;
      if (
        cat === "unconfigured" ||
        cat === "not_found" ||
        cat === "session_expired"
      ) {
        return { ok: false, skipped: true, error: res.error?.message };
      }
      return {
        ok: false,
        error: res.error?.message ?? "Cloud sync failed.",
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      skipped: true,
      error: err instanceof Error ? err.message : "Cloud runtime unreachable.",
    };
  }
}

/**
 * Detects destructive or sensitive shell commands that require explicit user
 * approval before execution.
 */
export function isDestructiveCommand(command: string): boolean {
  const cmd = command.trim();
  if (!cmd) return false;
  return (
    /\brm\s+-[a-z]*[rf][a-z]*\s+(?:\/|\.\.|\*|~)/i.test(cmd) ||
    /\brm\s+-rf\b/i.test(cmd) ||
    /\bgit\s+reset\s+--hard\b/i.test(cmd) ||
    /\bgit\s+push\s+(?:--force|-f)\b/i.test(cmd) ||
    /\b(?:drop\s+table|drop\s+database|truncate\s+table)\b/i.test(cmd) ||
    /\bsudo\b/i.test(cmd) ||
    /\bchmod\s+777\b/i.test(cmd) ||
    /\bmkfs\b|\bdd\s+if=/i.test(cmd)
  );
}
