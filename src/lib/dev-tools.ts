/**
 * Orivelo Studio — Secure Development Agent Tool Layer
 *
 * Operates strictly on isolated client-side DevProject workspaces.
 * Enforces path normalization, sensitive-file protection, revision checks,
 * automatic safety checkpoints, and explicit confirmation for destructive edits.
 */

import { z } from "zod";
import { unpack, validTree } from "./archive.ts";
import { applyReviewed } from "./changes.ts";
import { analyzeProject, inspect } from "./cortex.ts";
import {
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  buildZipBlob,
  computeDiff,
  diffStats,
  normalizePath,
  searchProject,
  type Checkpoint,
  type DevProject,
  type DiffLine,
  type ProjectFile,
  type SearchMatch,
} from "./dev-workspace.ts";

export interface ToolConfirmationRequest {
  id: string;
  action: "delete" | "rename_overwrite" | "restore_checkpoint" | "sensitive_write";
  path?: string;
  checkpointId?: string;
  reason: string;
}

export type ToolResult<T = Record<string, unknown>> =
  | { ok: true; project: DevProject; data: T; confirmation?: undefined }
  | {
      ok: false;
      project: DevProject;
      error: string;
      confirmation?: ToolConfirmationRequest;
    };

const SENSITIVE_PATTERNS: RegExp[] = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)\.ssh(\/|$)/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|\/)wrangler\.jsonc$/i,
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/i,
  /(^|\/)secrets?\.(json|ya?ml|toml|ts|js)$/i,
];

export function isSensitivePath(path: string): boolean {
  const clean = normalizePath(path);
  if (!clean) return true;
  return SENSITIVE_PATTERNS.some((re) => re.test(clean));
}

function makeCheckpoint(project: DevProject, label: string, now: number): Checkpoint {
  return {
    id: crypto.randomUUID(),
    label: label.slice(0, 80),
    createdAt: now,
    files: project.files.map((f) => ({ ...f })),
  };
}

export function readFileTool(
  project: DevProject,
  rawPath: string,
): ToolResult<{ file: ProjectFile }> {
  const path = normalizePath(rawPath);
  if (!path) return { ok: false, project, error: `Invalid file path: ${rawPath}` };
  const file = project.files.find((f) => f.path === path);
  if (!file) return { ok: false, project, error: `File not found: ${path}` };
  return { ok: true, project, data: { file } };
}

export function createFileTool(
  project: DevProject,
  rawPath: string,
  content: string,
  options: { checkpointLabel?: string; confirmed?: boolean } = {},
): ToolResult<{ path: string; diff: DiffLine[]; stats: { added: number; removed: number } }> {
  const path = normalizePath(rawPath);
  if (!path) return { ok: false, project, error: `Invalid file path: ${rawPath}` };
  if (isSensitivePath(path) && !options.confirmed) {
    return {
      ok: false,
      project,
      error: `Confirmation required to write sensitive file: ${path}`,
      confirmation: {
        id: crypto.randomUUID(),
        action: "sensitive_write",
        path,
        reason: `Writing to protected configuration/secret path "${path}" requires confirmation.`,
      },
    };
  }
  if (project.files.some((f) => f.path === path)) {
    return { ok: false, project, error: `File already exists: ${path}` };
  }
  try {
    const updated = applyReviewed(project, {
      tool: "write",
      path,
      before: null,
      content,
    });
    if (options.checkpointLabel && updated.checkpoints.length) {
      const last = updated.checkpoints[updated.checkpoints.length - 1];
      last.label = options.checkpointLabel.slice(0, 80);
    }
    const diff = computeDiff("", content);
    return { ok: true, project: updated, data: { path, diff, stats: diffStats(diff) } };
  } catch (err) {
    return {
      ok: false,
      project,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function editFileTool(
  project: DevProject,
  rawPath: string,
  beforeContent: string,
  content: string,
  options: { checkpointLabel?: string; confirmed?: boolean } = {},
): ToolResult<{ path: string; diff: DiffLine[]; stats: { added: number; removed: number } }> {
  const path = normalizePath(rawPath);
  if (!path) return { ok: false, project, error: `Invalid file path: ${rawPath}` };
  if (isSensitivePath(path) && !options.confirmed) {
    return {
      ok: false,
      project,
      error: `Confirmation required to edit sensitive file: ${path}`,
      confirmation: {
        id: crypto.randomUUID(),
        action: "sensitive_write",
        path,
        reason: `Modifying protected path "${path}" requires confirmation.`,
      },
    };
  }
  const existing = project.files.find((f) => f.path === path);
  if (!existing) return { ok: false, project, error: `File not found: ${path}` };
  try {
    const updated = applyReviewed(project, {
      tool: "write",
      path,
      before: beforeContent,
      content,
    });
    if (options.checkpointLabel && updated.checkpoints.length) {
      const last = updated.checkpoints[updated.checkpoints.length - 1];
      last.label = options.checkpointLabel.slice(0, 80);
    }
    const diff = computeDiff(existing.content, content);
    return { ok: true, project: updated, data: { path, diff, stats: diffStats(diff) } };
  } catch (err) {
    return {
      ok: false,
      project,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const patchInputSchema = z.strictObject({
  path: z.string().max(200),
  search: z.string().min(1).max(MAX_FILE_BYTES),
  replace: z.string().max(MAX_FILE_BYTES),
  expectedUpdatedAt: z.number().optional(),
});

export function applyPatchTool(
  project: DevProject,
  input: z.infer<typeof patchInputSchema>,
  options: { checkpointLabel?: string; confirmed?: boolean } = {},
): ToolResult<{ path: string; diff: DiffLine[]; stats: { added: number; removed: number } }> {
  const parsed = patchInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, project, error: "Invalid patch parameters." };
  }
  if (
    parsed.data.expectedUpdatedAt !== undefined &&
    parsed.data.expectedUpdatedAt !== project.updatedAt
  ) {
    return { ok: false, project, error: "Revision conflict: project changed." };
  }
  const path = normalizePath(parsed.data.path);
  if (!path) return { ok: false, project, error: `Invalid file path: ${parsed.data.path}` };
  const existing = project.files.find((f) => f.path === path);
  if (!existing) return { ok: false, project, error: `File not found: ${path}` };
  const idx = existing.content.indexOf(parsed.data.search);
  if (idx === -1) {
    return { ok: false, project, error: `Patch target not found in ${path}` };
  }
  const nextContent =
    existing.content.slice(0, idx) +
    parsed.data.replace +
    existing.content.slice(idx + parsed.data.search.length);
  return editFileTool(project, path, existing.content, nextContent, options);
}

export function renameFileTool(
  project: DevProject,
  rawOldPath: string,
  rawNewPath: string,
  options: { confirmed?: boolean } = {},
): ToolResult<{ oldPath: string; newPath: string }> {
  const oldPath = normalizePath(rawOldPath);
  const newPath = normalizePath(rawNewPath);
  if (!oldPath || !newPath) {
    return { ok: false, project, error: "Invalid source or destination path." };
  }
  if (isSensitivePath(oldPath) || isSensitivePath(newPath)) {
    if (!options.confirmed) {
      return {
        ok: false,
        project,
        error: `Confirmation required to rename sensitive file: ${oldPath}`,
        confirmation: {
          id: crypto.randomUUID(),
          action: "sensitive_write",
          path: newPath,
          reason: `Renaming "${oldPath}" to "${newPath}" affects a protected path.`,
        },
      };
    }
  }
  const existing = project.files.find((f) => f.path === oldPath);
  if (!existing) return { ok: false, project, error: `File not found: ${oldPath}` };
  const collision = project.files.find((f) => f.path === newPath);
  if (collision && !options.confirmed) {
    return {
      ok: false,
      project,
      error: `Destination already exists: ${newPath}`,
      confirmation: {
        id: crypto.randomUUID(),
        action: "rename_overwrite",
        path: newPath,
        reason: `Renaming "${oldPath}" will overwrite existing file "${newPath}".`,
      },
    };
  }
  const now = Date.now();
  const nextFiles = project.files
    .filter((f) => f.path !== newPath)
    .map((f) => (f.path === oldPath ? { ...f, path: newPath, updatedAt: now } : f));
  if (!validTree(nextFiles.map((f) => f.path))) {
    return { ok: false, project, error: "Unsafe path hierarchy after rename." };
  }
  const safety = makeCheckpoint(project, `Before rename ${oldPath}`, now);
  return {
    ok: true,
    project: {
      ...project,
      files: nextFiles,
      updatedAt: now,
      checkpoints: [...project.checkpoints.slice(-19), safety],
    },
    data: { oldPath, newPath },
  };
}

export function deleteFileTool(
  project: DevProject,
  rawPath: string,
  options: { confirmed?: boolean } = {},
): ToolResult<{ path: string }> {
  const path = normalizePath(rawPath);
  if (!path) return { ok: false, project, error: `Invalid file path: ${rawPath}` };
  const existing = project.files.find((f) => f.path === path);
  if (!existing) return { ok: false, project, error: `File not found: ${path}` };
  if (!options.confirmed) {
    return {
      ok: false,
      project,
      error: `Confirmation required to delete ${path}`,
      confirmation: {
        id: crypto.randomUUID(),
        action: "delete",
        path,
        reason: `Deleting "${path}" is destructive. Confirm to proceed (a safety checkpoint will be saved).`,
      },
    };
  }
  const now = Date.now();
  const safety = makeCheckpoint(project, `Before delete ${path}`, now);
  return {
    ok: true,
    project: {
      ...project,
      files: project.files.filter((f) => f.path !== path),
      updatedAt: now,
      checkpoints: [...project.checkpoints.slice(-19), safety],
    },
    data: { path },
  };
}

export function searchProjectTool(
  project: DevProject,
  query: string,
): {
  matches: SearchMatch[];
  dependencies: string[];
  symbols: string[];
} {
  const matches = searchProject(project.files, query).slice(0, 60);
  const analysis = analyzeProject(project.files);
  const inspection = inspect(project.files, query);
  const symbols = Object.keys(inspection.graph)
    .filter((p) => p.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 20);
  return {
    matches,
    dependencies: analysis.dependencies,
    symbols,
  };
}

export function createCheckpointTool(
  project: DevProject,
  label: string,
): ToolResult<{ checkpointId: string }> {
  const now = Date.now();
  const cp = makeCheckpoint(project, label || "Manual checkpoint", now);
  return {
    ok: true,
    project: {
      ...project,
      checkpoints: [...project.checkpoints.slice(-19), cp],
    },
    data: { checkpointId: cp.id },
  };
}

export function restoreCheckpointTool(
  project: DevProject,
  checkpointId: string,
  options: { confirmed?: boolean } = {},
): ToolResult<{ checkpointId: string; restoredFiles: number }> {
  const cp = project.checkpoints.find((c) => c.id === checkpointId);
  if (!cp) return { ok: false, project, error: "Checkpoint not found." };
  if (!options.confirmed) {
    return {
      ok: false,
      project,
      error: "Confirmation required to restore checkpoint.",
      confirmation: {
        id: crypto.randomUUID(),
        action: "restore_checkpoint",
        checkpointId,
        reason: `Restoring checkpoint "${cp.label}" will replace current files (a safety snapshot is saved first).`,
      },
    };
  }
  const now = Date.now();
  const safety = makeCheckpoint(project, "Before checkpoint restore", now);
  return {
    ok: true,
    project: {
      ...project,
      files: cp.files.map((f) => ({ ...f })),
      updatedAt: now,
      checkpoints: [...project.checkpoints.slice(-19), safety],
    },
    data: { checkpointId, restoredFiles: cp.files.length },
  };
}

export function exportProjectArchiveTool(project: DevProject): Blob {
  return buildZipBlob(project.files);
}

export async function importProjectArchiveTool(
  project: DevProject,
  input: Blob | Uint8Array,
): Promise<ToolResult<{ importedCount: number }>> {
  try {
    const blob =
      input instanceof Blob
        ? input
        : new Blob([Uint8Array.from(input)]);
    const entries = await unpack(blob);
    if (!entries.length) {
      return { ok: false, project, error: "Archive contains no valid files." };
    }
    if (entries.length > MAX_PROJECT_FILES) {
      return {
        ok: false,
        project,
        error: `Archive exceeds ${MAX_PROJECT_FILES} file limit.`,
      };
    }
    if (!validTree(entries.map((e) => e.path))) {
      return { ok: false, project, error: "Archive contains unsafe paths." };
    }
    const now = Date.now();
    const safety = makeCheckpoint(project, "Before archive import", now);
    const files: ProjectFile[] = entries.map((e) => ({
      path: e.path,
      content: e.content,
      updatedAt: now,
    }));
    return {
      ok: true,
      project: {
        ...project,
        files,
        updatedAt: now,
        checkpoints: [...project.checkpoints.slice(-19), safety],
      },
      data: { importedCount: files.length },
    };
  } catch (err) {
    return {
      ok: false,
      project,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
