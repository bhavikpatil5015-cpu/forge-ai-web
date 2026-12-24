/**
 * Orivelo AI — Phase 6.1 E2B Cloud Linux Runtime Contract
 *
 * Shared, strictly typed contract across:
 * - Cloudflare Workers server runtime controller & E2B adapter
 * - Supabase durable project persistence & coordination
 * - Authenticated `/api/cloud-runtime` API endpoints
 * - Browser client controller & minimal monochrome UI status indicators
 * - Future Phase 6.2 VS Code (code-server) & Phase 6.3 Agent orchestration
 */

import { z } from "zod";

/**
 * Complete 12-state CloudRuntimeManager lifecycle.
 */
export const CLOUD_RUNTIME_STATES = [
  "idle",
  "provisioning",
  "initializing",
  "restoring",
  "ready",
  "executing",
  "preview_running",
  "saving",
  "disconnected",
  "expired",
  "failed",
  "terminated",
] as const;

export type CloudRuntimeState = (typeof CLOUD_RUNTIME_STATES)[number];

/**
 * Minimal user-facing status labels matching the Orivelo monochrome UI.
 */
export const CLOUD_RUNTIME_STATUS_LABELS: Record<CloudRuntimeState, string> = {
  idle: "Cloud Runtime Ready",
  provisioning: "Starting Workspace",
  initializing: "Starting Workspace",
  restoring: "Restoring Project",
  ready: "Cloud Runtime Ready",
  executing: "Running Command",
  preview_running: "Preview Ready",
  saving: "Saving Project",
  disconnected: "Reconnecting",
  expired: "Session Expired",
  failed: "Runtime Error",
  terminated: "Session Expired",
};

/**
 * Extra UI status labels surfaced for specific operational conditions.
 */
export type CloudRuntimeUiStatus =
  | "Cloud Runtime Ready"
  | "Starting Workspace"
  | "Restoring Project"
  | "Installing Dependencies"
  | "Running Command"
  | "Preview Ready"
  | "Saving Project"
  | "Session Expired"
  | "Reconnecting"
  | "Usage Limit Reached"
  | "Runtime Error";

/**
 * Observed E2B Hobby plan limits.
 * NOTE: These are observed plan limits, NOT guaranteed free resource allocations.
 */
export const E2B_HOBBY_LIMITS = {
  maxConcurrentSandboxes: 10,
  maxSessionSeconds: 3600, // 1 hour hard cap on Hobby plan
  maxVcpu: 8,
  maxMemoryMb: 8192,
  maxDiskMb: 10_240,
  maxConcurrentBuilds: 20,
  maxFreeBuildDiskMb: 25_600,
  /** Safe conservative default per-user limit on Hobby plan. */
  defaultMaxSandboxesPerUser: 1,
  /** Safe default idle shutdown threshold (10 minutes). */
  defaultIdleShutdownSeconds: 600,
  /** Checkpoint buffer before hard 1-hour expiry (5 minutes prior). */
  expiryCheckpointBufferSeconds: 300,
  /** Default minimal command execution timeout (2 minutes). */
  defaultCommandTimeoutMs: 120_000,
  /** Default max stdout/stderr bytes captured per command. */
  defaultMaxOutputBytes: 131_072,
  /** Default max single file size persisted (2 MB). */
  defaultMaxFileBytes: 2 * 1024 * 1024,
  /** Default max project files persisted. */
  defaultMaxProjectFiles: 500,
} as const;

export interface CloudBudgetConfig {
  maxConcurrentGlobal: number;
  maxConcurrentPerUser: number;
  maxSessionSeconds: number;
  idleShutdownSeconds: number;
  dailyComputeLimitSeconds: number;
  monthlyComputeLimitSeconds: number;
  defaultTemplate: string;
}

export interface CloudBudgetStatus {
  dailyUsedSeconds: number;
  dailyLimitSeconds: number;
  monthlyUsedSeconds: number;
  monthlyLimitSeconds: number;
  activeGlobalCount: number;
  maxConcurrentGlobal: number;
  activeUserCount: number;
  maxConcurrentPerUser: number;
  measurementSource: "provider" | "estimated";
  budgetExceeded: boolean;
  capacityExhausted: boolean;
  reason?: string;
}

export type CloudRuntimeErrorCategory =
  | "unconfigured"
  | "auth_failed"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "quota_exceeded"
  | "capacity_exhausted"
  | "session_expired"
  | "conflict"
  | "validation"
  | "timeout"
  | "command_failed"
  | "network"
  | "internal";

export interface CloudRuntimeError {
  category: CloudRuntimeErrorCategory;
  message: string;
  retryable: boolean;
  statusCode?: number;
  retryAfterMs?: number;
}

export interface SandboxCapabilities {
  bash: boolean;
  node: boolean;
  nodeVersion: string | null;
  npm: boolean;
  npmVersion: string | null;
  python: boolean;
  pythonVersion: string | null;
  pip: boolean;
  git: boolean;
  gitVersion: string | null;
  pty: boolean;
  dockerInDocker: false;
  privilegedOperations: false;
  osInfo: string | null;
  arch: string | null;
  diskAvailableMb: number | null;
  memoryAvailableMb: number | null;
  verifiedAt: number | null;
}

export const EMPTY_SANDBOX_CAPABILITIES: SandboxCapabilities = {
  bash: false,
  node: false,
  nodeVersion: null,
  npm: false,
  npmVersion: null,
  python: false,
  pythonVersion: null,
  pip: false,
  git: false,
  gitVersion: null,
  pty: false,
  dockerInDocker: false,
  privilegedOperations: false,
  osInfo: null,
  arch: null,
  diskAvailableMb: null,
  memoryAvailableMb: null,
  verifiedAt: null,
};

export interface CloudSandboxRecord {
  id: string;
  userId: string;
  projectId: string;
  sandboxId: string | null;
  templateId: string;
  state: CloudRuntimeState;
  domain: string | null;
  workspaceRoot: string;
  previewPort: number | null;
  previewUrl: string | null;
  previewPid: number | null;
  startedAt: number | null;
  expiresAt: number | null;
  lastActivityAt: number;
  lastSavedAt: number | null;
  lastCheckpointId: string | null;
  capabilities: SandboxCapabilities;
  estimatedComputeSeconds: number;
  error: string | null;
  revision: number;
}

export interface CloudFileMetadata {
  path: string;
  name: string;
  type: "file" | "dir" | "symlink";
  size: number;
  modifiedAt: number;
  mode?: string;
}

export interface CloudExecutionOutput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
  timedOut: boolean;
  cancelled: boolean;
  pid?: number;
  command: string;
  cwd: string;
}

export interface CloudProcessInfo {
  pid: number;
  command: string;
  cwd: string;
  status: "running" | "exited" | "killed" | "unknown";
  startedAt: number;
  port?: number;
}

export type DependencyEcosystem = "node" | "python" | "unknown";
export type NodePackageManager = "npm" | "pnpm" | "yarn";

export interface DetectedDependencies {
  ecosystem: DependencyEcosystem;
  packageManager: NodePackageManager | "pip" | null;
  manifestPath: string | null;
  lockfilePath: string | null;
  lockfileHash: string | null;
  hasScripts: Record<string, string>;
  installCommand: string | null;
  requiresVirtualEnv: boolean;
}

export interface DetectedPreviewConfig {
  framework:
    | "nextjs"
    | "vite"
    | "react"
    | "express"
    | "node"
    | "fastapi"
    | "flask"
    | "python"
    | "static"
    | "unknown";
  command: string;
  port: number;
  host: string;
  healthPath: string;
}

/**
 * Validated relative workspace path inside `/home/user/workspace`.
 * Rejects absolute paths, traversal, null bytes, control chars, and backslashes.
 */
export const safeCloudPathSchema = z
  .string()
  .min(1)
  .max(260)
  .refine(
    (raw) => {
      if (raw !== raw.trim()) return false;
      if (raw.startsWith("/") || raw.includes("\\")) return false;
      if (/[\0-\x1f\x7f:]/.test(raw)) return false;
      const parts = raw.split("/");
      if (parts.length > 20) return false;
      return parts.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
    },
    { message: "Invalid or unsafe relative workspace path." },
  );

/**
 * Optional relative path (empty or `.` allowed for root listing/search).
 */
export const optionalCloudPathSchema = z
  .string()
  .max(260)
  .optional()
  .refine(
    (raw) => {
      if (!raw || raw === ".") return true;
      if (raw !== raw.trim()) return false;
      if (raw.startsWith("/") || raw.includes("\\")) return false;
      if (/[\0-\x1f\x7f:]/.test(raw)) return false;
      const parts = raw.split("/");
      if (parts.length > 20) return false;
      return parts.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
    },
    { message: "Invalid or unsafe relative workspace path." },
  );

export const safeProjectIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9._-]+$/, "Invalid project identifier.");

/**
 * All 21 Cloud Runtime Tool names prepared for Phase 6.3 Agent orchestration.
 */
export const CLOUD_RUNTIME_TOOL_NAMES = [
  "create_workspace",
  "get_workspace_status",
  "list_files",
  "read_file",
  "write_file",
  "patch_file",
  "create_directory",
  "move_file",
  "delete_file",
  "search_files",
  "execute_command",
  "install_dependencies",
  "start_dev_server",
  "stop_dev_server",
  "get_preview_url",
  "get_process_logs",
  "cancel_process",
  "create_checkpoint",
  "restore_checkpoint",
  "save_workspace",
  "terminate_workspace",
] as const;

export type CloudRuntimeToolName = (typeof CLOUD_RUNTIME_TOOL_NAMES)[number];

export const cloudRuntimeToolSchemas = {
  create_workspace: z.object({
    projectId: safeProjectIdSchema,
    template: z.string().trim().min(1).max(80).optional(),
    restoreLatest: z.boolean().default(true),
    idempotencyKey: z.string().min(1).max(160).optional(),
  }),
  get_workspace_status: z.object({
    projectId: safeProjectIdSchema,
    verifyCapabilities: z.boolean().default(false),
  }),
  list_files: z.object({
    projectId: safeProjectIdSchema,
    path: optionalCloudPathSchema,
    recursive: z.boolean().default(true),
    maxEntries: z.number().int().min(1).max(1000).default(200),
  }),
  read_file: z.object({
    projectId: safeProjectIdSchema,
    path: safeCloudPathSchema,
    encoding: z.enum(["utf8", "base64"]).default("utf8"),
    maxBytes: z.number().int().min(1).max(2 * 1024 * 1024).optional(),
  }),
  write_file: z.object({
    projectId: safeProjectIdSchema,
    path: safeCloudPathSchema,
    content: z.string().max(2 * 1024 * 1024),
    encoding: z.enum(["utf8", "base64"]).default("utf8"),
    expectedRevision: z.number().int().nonnegative().optional(),
  }),
  patch_file: z.object({
    projectId: safeProjectIdSchema,
    path: safeCloudPathSchema,
    before: z.string().min(1).max(524_288),
    after: z.string().max(524_288),
    expectedRevision: z.number().int().nonnegative().optional(),
  }),
  create_directory: z.object({
    projectId: safeProjectIdSchema,
    path: safeCloudPathSchema,
  }),
  move_file: z.object({
    projectId: safeProjectIdSchema,
    from: safeCloudPathSchema,
    to: safeCloudPathSchema,
  }),
  delete_file: z.object({
    projectId: safeProjectIdSchema,
    path: safeCloudPathSchema,
    recursive: z.boolean().default(false),
    authorized: z.boolean().default(false),
  }),
  search_files: z.object({
    projectId: safeProjectIdSchema,
    query: z.string().min(1).max(200),
    path: optionalCloudPathSchema,
    maxMatches: z.number().int().min(1).max(200).default(60),
  }),
  execute_command: z.object({
    projectId: safeProjectIdSchema,
    command: z.string().min(1).max(8000),
    cwd: optionalCloudPathSchema,
    env: z.record(z.string().max(80), z.string().max(4096)).optional(),
    timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    background: z.boolean().default(false),
    authorized: z.boolean().default(false),
  }),
  install_dependencies: z.object({
    projectId: safeProjectIdSchema,
    force: z.boolean().default(false),
    packageManager: z.enum(["npm", "pnpm", "yarn", "pip"]).optional(),
    authorized: z.boolean().default(false),
  }),
  start_dev_server: z.object({
    projectId: safeProjectIdSchema,
    command: z.string().min(1).max(500).optional(),
    port: z.number().int().min(1024).max(65535).optional(),
    waitForReadyMs: z.number().int().min(1000).max(60_000).default(20_000),
  }),
  stop_dev_server: z.object({
    projectId: safeProjectIdSchema,
  }),
  get_preview_url: z.object({
    projectId: safeProjectIdSchema,
    port: z.number().int().min(1024).max(65535).optional(),
    verifyReady: z.boolean().default(true),
  }),
  get_process_logs: z.object({
    projectId: safeProjectIdSchema,
    pid: z.number().int().positive().optional(),
    tailLines: z.number().int().min(1).max(1000).default(100),
  }),
  cancel_process: z.object({
    projectId: safeProjectIdSchema,
    pid: z.number().int().positive(),
    signal: z.enum(["SIGINT", "SIGTERM", "SIGKILL"]).default("SIGTERM"),
  }),
  create_checkpoint: z.object({
    projectId: safeProjectIdSchema,
    label: z.string().trim().min(1).max(120),
  }),
  restore_checkpoint: z.object({
    projectId: safeProjectIdSchema,
    checkpointId: z.string().trim().min(1).max(120),
  }),
  save_workspace: z.object({
    projectId: safeProjectIdSchema,
    label: z.string().trim().min(1).max(120).optional(),
  }),
  terminate_workspace: z.object({
    projectId: safeProjectIdSchema,
    saveBeforeTerminate: z.boolean().default(true),
  }),
} as const;

export interface CloudToolResult<T = unknown> {
  ok: boolean;
  operationId: string;
  tool: CloudRuntimeToolName;
  state: CloudRuntimeState;
  statusLabel: CloudRuntimeUiStatus;
  durationMs: number;
  data?: T;
  error?: CloudRuntimeError;
}

/**
 * Directories and file patterns excluded from durable Supabase persistence
 * to keep storage compact and avoid leaking credentials.
 */
export const PERSISTENCE_EXCLUDE_PATTERNS = [
  "node_modules",
  ".git",
  ".next",
  ".open-next",
  ".turbo",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
  ".pytest_cache",
  ".mypy_cache",
  "dist",
  "build",
  "coverage",
  ".DS_Store",
] as const;

export const SENSITIVE_FILENAME_PATTERNS = [
  /^\.env($|\.)/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /credentials\.json$/i,
] as const;

export function isExcludedFromPersistence(relativePath: string): boolean {
  const parts = relativePath.split("/").filter(Boolean);
  if (parts.length === 0) return true;
  for (const part of parts) {
    if ((PERSISTENCE_EXCLUDE_PATTERNS as readonly string[]).includes(part)) {
      return true;
    }
  }
  const fileName = parts[parts.length - 1];
  return SENSITIVE_FILENAME_PATTERNS.some((re) => re.test(fileName));
}

/**
 * Strictly validates that a preview URL is an HTTPS E2B sandbox origin
 * (e.g., https://5173-sbx123.e2b.app or https://3000-sbx123.e2b.dev).
 * Prevents javascript:, http:, and foreign-origin iframe embedding.
 */
export function isValidE2BPreviewUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    const isE2BHost =
      /^[a-z0-9-]+(\.[a-z0-9-]+)*\.e2b\.(app|dev)$/.test(host);
    return isE2BHost;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Phase 6.1.1 — Chat Artifacts, Timeline & Phase 6.2 Remote IDE Interfaces  */
/* -------------------------------------------------------------------------- */

export const EXECUTION_STEP_STATUSES = [
  "pending",
  "running",
  "done",
  "failed",
  "skipped",
] as const;

export type ExecutionStepStatus = (typeof EXECUTION_STEP_STATUSES)[number];

export interface ExecutionTimelineStep {
  id: string;
  label: string;
  status: ExecutionStepStatus;
  detail?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface TerminalLogEntry {
  id: string;
  command: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut?: boolean;
  cancelled?: boolean;
  timestamp: number;
}

export interface BuildReport {
  command: string;
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timestamp: number;
}

export interface TestReport {
  command: string;
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timestamp: number;
}

export interface ArtifactSourceFile {
  path: string;
  content: string;
  size: number;
}

export type ChatArtifactStatus =
  | "running"
  | "ready"
  | "stopped"
  | "expired"
  | "failed";

export interface ChatArtifactBase {
  id: string;
  conversationId: string;
  projectId: string;
  sandboxId?: string | null;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface PreviewArtifact extends ChatArtifactBase {
  kind: "preview";
  previewUrl: string | null;
  port: number | null;
  framework?: string;
  status: ChatArtifactStatus;
  checkpointId?: string | null;
  error?: string;
}

export interface SourceFilesArtifact extends ChatArtifactBase {
  kind: "files";
  files: ArtifactSourceFile[];
  totalFiles: number;
}

export interface TerminalArtifact extends ChatArtifactBase {
  kind: "terminal";
  entries: TerminalLogEntry[];
}

export interface BuildArtifact extends ChatArtifactBase {
  kind: "build";
  report: BuildReport;
}

export interface TestsArtifact extends ChatArtifactBase {
  kind: "tests";
  report: TestReport;
}

export type ChatArtifact =
  | PreviewArtifact
  | SourceFilesArtifact
  | TerminalArtifact
  | BuildArtifact
  | TestsArtifact;

/**
 * Phase 6.2 preparation contract: remote filesystem & terminal interface
 * designed for direct Code-OSS / code-server integration without coupling
 * to the legacy local browser Code Studio.
 */
export interface RemoteWorkspaceFs {
  list(path?: string, recursive?: boolean): Promise<CloudFileMetadata[]>;
  read(path: string): Promise<{ path: string; content: string; size: number }>;
  write(path: string, content: string): Promise<{ path: string; size: number }>;
  mkdir(path: string): Promise<{ path: string }>;
  move(from: string, to: string): Promise<{ from: string; to: string }>;
  remove(path: string, recursive?: boolean): Promise<{ path: string }>;
  search(query: string, path?: string): Promise<Array<{ path: string; line: number; text: string }>>;
}

export interface RemoteWorkspaceTerminal {
  execute(command: string, cwd?: string, timeoutMs?: number): Promise<CloudExecutionOutput>;
  logs(tailLines?: number): Promise<string>;
  cancel(pid: number, signal?: "SIGINT" | "SIGTERM" | "SIGKILL"): Promise<boolean>;
}

export interface RemoteWorkspaceAdapter {
  projectId: string;
  sandboxId: string | null;
  workspaceRoot: string;
  fs: RemoteWorkspaceFs;
  terminal: RemoteWorkspaceTerminal;
  saveCheckpoint(label?: string): Promise<{ checkpointId: string }>;
  restoreCheckpoint(checkpointId: string): Promise<{ restoredFiles: string[] }>;
}

