/**
 * Orivelo AI — Phase 5.4.1 Unified Sandbox Execution Contract
 *
 * Shared, strictly typed contract used across:
 * - Server Route & Cline Agent runtime
 * - Authenticated Server <-> Browser Tool Execution Bridge
 * - Sandbox Engine & Persistent Filesystem
 * - Code Studio & Live Preview Engine
 */

import { z } from "zod";
import { normalizePath, type DevProject } from "../dev-workspace.ts";
import { isSensitivePath } from "../dev-tools.ts";

export const SANDBOX_TOOL_NAMES = [
  "create_project",
  "list_files",
  "read_file",
  "create_file",
  "write_file",
  "patch_file",
  "search_code",
  "execute_script",
  "compile_project",
  "preview_project",
  "validate_project",
  "create_checkpoint",
  "rollback_checkpoint",
] as const;

export type SandboxToolName = (typeof SANDBOX_TOOL_NAMES)[number];

export const safeSandboxPathSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (p) => {
      const clean = normalizePath(p);
      return Boolean(clean && clean === p.trim() && !isSensitivePath(clean));
    },
    { message: "Invalid, unsafe, or sensitive project file path." },
  );

export const sandboxToolInputSchemas = {
  create_project: z.object({
    name: z.string().trim().min(1).max(80),
    template: z.enum(["blank", "web", "ts-api", "python"]).default("web"),
  }),
  list_files: z.object({
    prefix: z.string().max(200).optional(),
  }),
  read_file: z.object({
    path: safeSandboxPathSchema,
  }),
  create_file: z.object({
    path: safeSandboxPathSchema,
    content: z.string().max(262_144),
  }),
  write_file: z.object({
    path: safeSandboxPathSchema,
    content: z.string().max(262_144),
  }),
  patch_file: z.object({
    path: safeSandboxPathSchema,
    before: z.string().min(1).max(131_072),
    content: z.string().max(131_072),
  }),
  search_code: z.object({
    query: z.string().min(1).max(200),
    maxMatches: z.number().int().min(1).max(100).optional(),
  }),
  execute_script: z.object({
    path: safeSandboxPathSchema,
    stdin: z.string().max(4096).optional(),
  }),
  compile_project: z.object({}),
  preview_project: z.object({}),
  validate_project: z.object({}),
  create_checkpoint: z.object({
    label: z.string().trim().min(1).max(120),
  }),
  rollback_checkpoint: z.object({
    checkpointId: z.string().min(1).max(120),
  }),
} as const;

export const sandboxToolRequestSchema = z.object({
  callId: z.string().min(1).max(120),
  sessionId: z.uuid(),
  idempotencyKey: z.string().min(1).max(200).optional(),
  tool: z.enum(SANDBOX_TOOL_NAMES),
  input: z.record(z.string(), z.unknown()).default({}),
  projectId: z.string().max(120).optional(),
  timestamp: z.number().int().nonnegative().optional(),
});

export type SandboxToolRequest = z.infer<typeof sandboxToolRequestSchema>;

export const sandboxToolResponseSchema = z.object({
  callId: z.string().min(1).max(120),
  sessionId: z.uuid(),
  tool: z.enum(SANDBOX_TOOL_NAMES),
  ok: z.boolean(),
  output: z.string().max(262_144),
  error: z.string().max(4096).optional(),
  projectId: z.string().max(120).optional(),
  changedPaths: z.array(z.string()).max(120).optional(),
  durationMs: z.number().nonnegative().optional(),
});

export type SandboxToolResponse = z.infer<typeof sandboxToolResponseSchema>;

export type SandboxEventType =
  | "sandbox_initialized"
  | "project_created"
  | "project_selected"
  | "file_created"
  | "file_modified"
  | "file_deleted"
  | "file_renamed"
  | "tool_requested"
  | "tool_executed"
  | "compile_completed"
  | "runtime_output"
  | "preview_updated"
  | "error_detected"
  | "repair_attempted"
  | "validation_completed"
  | "checkpoint_created"
  | "checkpoint_restored"
  | "task_completed";

export interface SandboxExecutionEvent {
  id: string;
  type: SandboxEventType;
  timestamp: number;
  projectId?: string;
  path?: string;
  tool?: SandboxToolName;
  message: string;
  data?: Record<string, unknown>;
}

export type FilesystemBackend = "opfs" | "indexeddb" | "memory";

export interface SandboxDiagnostics {
  ok: boolean;
  errors: Array<{
    path: string;
    line?: number;
    category: string;
    message: string;
  }>;
  warnings: string[];
  missingAssets: string[];
  compiledFiles: string[];
  hasPreview: boolean;
}

export interface SandboxProjectSnapshot {
  project: DevProject;
  revisions: Record<string, number>;
  backend: FilesystemBackend;
}
