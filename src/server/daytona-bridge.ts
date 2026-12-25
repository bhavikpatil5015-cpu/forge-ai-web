/**
 * Orivelo AI — Daytona Runtime Lifecycle & Credit-Protection Bridge
 *
 * Coordinates automatic sandbox provisioning, session restoration, idle
 * shutdown, per-user concurrency caps, compute budget protection, destructive
 * command guards, and redacted audit logging across:
 * - Chat / Assistant / Agent (`/api/run`)
 * - IDE Terminal & Preview (`/api/cloud/runtime`)
 * - Route Engine & Self-Healing Engine
 *
 * Persistence uses Supabase (`cloud_sandboxes`, `cloud_usage_ledger`,
 * `cloud_audit_log`) via service_role RPCs when available, and degrades
 * honestly to in-isolate memory if the database migration isn't applied yet.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isDestructiveCommand } from "../lib/ide/sync-bridge.ts";
import {
  DEFAULT_DAYTONA_WORKSPACE_ROOT,
  DaytonaClient,
  DaytonaError,
  detectInstallCommand,
  detectTestCommand,
  getDaytonaConfig,
  isDaytonaConfigured,
  redactDaytonaSecrets,
  resolveSafeWorkspacePath,
  type DaytonaExecResult,
  type DaytonaFileEntry,
  type DaytonaPreviewLink,
  type DaytonaSandbox,
} from "./daytona.ts";

export type CloudPersistenceMode = "supabase" | "isolate-memory";

export interface ManagedSandboxRecord {
  userId: string;
  projectId: string;
  sandboxId: string;
  state: string;
  workspaceRoot: string;
  previewPort: number | null;
  previewUrl: string | null;
  lastActivityAt: number;
  estimatedComputeSeconds: number;
  persistenceMode: CloudPersistenceMode;
}

export interface RuntimeStatusSummary {
  configured: boolean;
  provider: "daytona";
  state:
    | "unconfigured"
    | "idle"
    | "provisioning"
    | "starting"
    | "ready"
    | "stopped"
    | "error"
    | "terminated";
  sandboxId: string | null;
  workspaceRoot: string;
  previewUrl: string | null;
  previewPort: number | null;
  autoStopMinutes: number;
  limits: {
    cpu: number;
    memoryGb: number;
    diskGb: number;
    dailyLimitSeconds: number;
    monthlyLimitSeconds: number;
  };
  usage: {
    dailyUsedSeconds: number;
    monthlyUsedSeconds: number;
  };
  persistenceMode: CloudPersistenceMode;
  message: string;
}

interface IsolateUsageEntry {
  userId: string;
  projectId: string;
  seconds: number;
  at: number;
}

// Per-isolate fallback state when Supabase cloud_runtime RPCs aren't available.
const isolateSandboxes = new Map<string, ManagedSandboxRecord>();
const isolateUsage: IsolateUsageEntry[] = [];

function sandboxKey(userId: string, projectId: string): string {
  return `${userId}:${projectId}`;
}

export function resetIsolateDaytonaStateForTests(): void {
  isolateSandboxes.clear();
  isolateUsage.length = 0;
}

function getIsolateUsageTotals(userId: string): {
  dailyUsedSeconds: number;
  monthlyUsedSeconds: number;
} {
  const now = new Date();
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  let dailyUsedSeconds = 0;
  let monthlyUsedSeconds = 0;
  for (const entry of isolateUsage) {
    if (entry.userId !== userId) continue;
    if (entry.at >= startOfMonth) monthlyUsedSeconds += entry.seconds;
    if (entry.at >= startOfDay) dailyUsedSeconds += entry.seconds;
  }
  return { dailyUsedSeconds, monthlyUsedSeconds };
}

function recordIsolateUsage(
  userId: string,
  projectId: string,
  seconds: number,
): { dailyUsedSeconds: number; monthlyUsedSeconds: number } {
  if (seconds > 0) {
    isolateUsage.push({ userId, projectId, seconds, at: Date.now() });
    if (isolateUsage.length > 2000) {
      isolateUsage.splice(0, isolateUsage.length - 1000);
    }
  }
  return getIsolateUsageTotals(userId);
}

async function checkAndRecordUsage(
  serviceClient: SupabaseClient | null,
  userId: string,
  projectId: string,
  sandboxId: string | null,
  computeSeconds: number,
  operation: string,
): Promise<{
  allowed: boolean;
  dailyUsedSeconds: number;
  monthlyUsedSeconds: number;
  persistenceMode: CloudPersistenceMode;
}> {
  const cfg = getDaytonaConfig();
  const delta = Math.max(0, Math.min(Math.ceil(computeSeconds), 3600));

  if (serviceClient) {
    try {
      const { data, error } = await serviceClient.rpc("cloud_usage_check_and_record", {
        p_user_id: userId,
        p_project_id: projectId,
        p_sandbox_id: sandboxId,
        p_compute_seconds: delta,
        p_operation: operation.slice(0, 64),
        p_daily_limit_seconds: cfg.dailyLimitSeconds,
        p_monthly_limit_seconds: cfg.monthlyLimitSeconds,
        p_source: "estimated",
      });
      if (!error) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          return {
            allowed: Boolean(row.allowed),
            dailyUsedSeconds: Number(row.daily_used ?? 0),
            monthlyUsedSeconds: Number(row.monthly_used ?? 0),
            persistenceMode: "supabase",
          };
        }
      }
    } catch {
      // Fall through to isolate accounting honestly.
    }
  }

  const current = getIsolateUsageTotals(userId);
  if (
    current.dailyUsedSeconds + delta > cfg.dailyLimitSeconds ||
    current.monthlyUsedSeconds + delta > cfg.monthlyLimitSeconds
  ) {
    return {
      allowed: false,
      dailyUsedSeconds: current.dailyUsedSeconds,
      monthlyUsedSeconds: current.monthlyUsedSeconds,
      persistenceMode: "isolate-memory",
    };
  }

  const updated = recordIsolateUsage(userId, projectId, delta);
  return {
    allowed: true,
    dailyUsedSeconds: updated.dailyUsedSeconds,
    monthlyUsedSeconds: updated.monthlyUsedSeconds,
    persistenceMode: "isolate-memory",
  };
}

async function auditLog(
  serviceClient: SupabaseClient | null,
  entry: {
    userId: string;
    projectId: string;
    sandboxId?: string | null;
    tool: string;
    ok: boolean;
    durationMs?: number;
    errorCategory?: string;
  },
): Promise<void> {
  if (!serviceClient) return;
  try {
    await serviceClient.from("cloud_audit_log").insert({
      user_id: entry.userId,
      project_id: entry.projectId.slice(0, 100),
      sandbox_id: entry.sandboxId ?? null,
      tool: entry.tool.slice(0, 64),
      ok: entry.ok,
      duration_ms:
        typeof entry.durationMs === "number"
          ? Math.max(0, Math.round(entry.durationMs))
          : null,
      error_category: entry.errorCategory ?? null,
    });
  } catch {
    // Non-fatal; never break user execution due to audit table absence.
  }
}

async function loadManagedSandbox(
  serviceClient: SupabaseClient | null,
  userId: string,
  projectId: string,
): Promise<ManagedSandboxRecord | null> {
  if (serviceClient) {
    try {
      const { data, error } = await serviceClient
        .from("cloud_sandboxes")
        .select(
          "user_id,project_id,sandbox_id,state,workspace_root,preview_port,preview_url,last_activity_at,estimated_compute_seconds",
        )
        .eq("user_id", userId)
        .eq("project_id", projectId)
        .maybeSingle();
      if (!error && data && data.sandbox_id) {
        return {
          userId: String(data.user_id),
          projectId: String(data.project_id),
          sandboxId: String(data.sandbox_id),
          state: String(data.state ?? "idle"),
          workspaceRoot: String(
            data.workspace_root || DEFAULT_DAYTONA_WORKSPACE_ROOT,
          ),
          previewPort:
            typeof data.preview_port === "number" ? data.preview_port : null,
          previewUrl:
            typeof data.preview_url === "string" ? data.preview_url : null,
          lastActivityAt: data.last_activity_at
            ? Date.parse(String(data.last_activity_at))
            : Date.now(),
          estimatedComputeSeconds: Number(data.estimated_compute_seconds ?? 0),
          persistenceMode: "supabase",
        };
      }
    } catch {
      // Fall through to isolate memory.
    }
  }
  return isolateSandboxes.get(sandboxKey(userId, projectId)) ?? null;
}

async function persistSandboxTransition(
  serviceClient: SupabaseClient | null,
  userId: string,
  projectId: string,
  patch: {
    state: string;
    sandboxId?: string | null;
    previewPort?: number | null;
    previewUrl?: string | null;
    error?: string | null;
  },
): Promise<CloudPersistenceMode> {
  const key = sandboxKey(userId, projectId);
  const existing = isolateSandboxes.get(key);
  const sandboxId = patch.sandboxId ?? existing?.sandboxId ?? "";
  if (sandboxId) {
    isolateSandboxes.set(key, {
      userId,
      projectId,
      sandboxId,
      state: patch.state,
      workspaceRoot: DEFAULT_DAYTONA_WORKSPACE_ROOT,
      previewPort:
        patch.previewPort !== undefined
          ? patch.previewPort
          : (existing?.previewPort ?? null),
      previewUrl:
        patch.previewUrl !== undefined
          ? patch.previewUrl
          : patch.state === "terminated" || patch.state === "expired"
            ? null
            : (existing?.previewUrl ?? null),
      lastActivityAt: Date.now(),
      estimatedComputeSeconds: existing?.estimatedComputeSeconds ?? 0,
      persistenceMode: "isolate-memory",
    });
  } else if (patch.state === "terminated" || patch.state === "deleted") {
    isolateSandboxes.delete(key);
  }

  if (serviceClient) {
    try {
      const { error } = await serviceClient.rpc("cloud_sandbox_transition", {
        p_user_id: userId,
        p_project_id: projectId,
        p_state: patch.state,
        p_sandbox_id: patch.sandboxId ?? null,
        p_preview_port: patch.previewPort ?? null,
        p_preview_url: patch.previewUrl ?? null,
        p_error: patch.error ? redactDaytonaSecrets(patch.error).slice(0, 1000) : null,
      });
      if (!error) return "supabase";
    } catch {
      // Migration pending — keep isolate memory updated.
    }
  }
  return "isolate-memory";
}

function makeStatusSummary(
  configured: boolean,
  overrides: Partial<RuntimeStatusSummary>,
): RuntimeStatusSummary {
  const cfg = getDaytonaConfig();
  return {
    configured,
    provider: "daytona",
    state: configured ? "idle" : "unconfigured",
    sandboxId: null,
    workspaceRoot: DEFAULT_DAYTONA_WORKSPACE_ROOT,
    previewUrl: null,
    previewPort: null,
    autoStopMinutes: cfg.autoStopMinutes,
    limits: {
      cpu: cfg.cpu,
      memoryGb: cfg.memoryGb,
      diskGb: cfg.diskGb,
      dailyLimitSeconds: cfg.dailyLimitSeconds,
      monthlyLimitSeconds: cfg.monthlyLimitSeconds,
    },
    usage: {
      dailyUsedSeconds: 0,
      monthlyUsedSeconds: 0,
    },
    persistenceMode: "isolate-memory",
    message: configured
      ? "Daytona Linux cloud runtime ready. Sandboxes start automatically on demand."
      : "DAYTONA_API_KEY is not configured in Cloudflare Secrets. Browser-local QuickJS remains available.",
    ...overrides,
  };
}

/**
 * Returns live status for a user's project sandbox without auto-creating one.
 */
export async function getProjectRuntimeStatus(
  userId: string,
  projectId: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<RuntimeStatusSummary> {
  const serviceClient = options?.serviceClient ?? null;
  if (!isDaytonaConfigured() && !options?.client) {
    return makeStatusSummary(false, {
      usage: getIsolateUsageTotals(userId),
    });
  }

  const client = options?.client ?? new DaytonaClient();
  const usageCheck = await checkAndRecordUsage(
    serviceClient,
    userId,
    projectId,
    null,
    0,
    "status",
  );
  const record = await loadManagedSandbox(serviceClient, userId, projectId);

  if (!record || !record.sandboxId || record.state === "terminated") {
    return makeStatusSummary(true, {
      state: "idle",
      persistenceMode: usageCheck.persistenceMode,
      usage: {
        dailyUsedSeconds: usageCheck.dailyUsedSeconds,
        monthlyUsedSeconds: usageCheck.monthlyUsedSeconds,
      },
      message:
        "No active sandbox yet. One will be provisioned automatically when you run a command or sync files.",
    });
  }

  try {
    const sb = await client.getSandbox(record.sandboxId, options?.signal);
    const mappedState: RuntimeStatusSummary["state"] =
      sb.state === "started"
        ? "ready"
        : sb.state === "stopped" || sb.state === "archived"
          ? "stopped"
          : sb.state === "starting" || sb.state === "creating"
            ? "starting"
            : sb.state === "deleted"
              ? "terminated"
              : sb.state === "error"
                ? "error"
                : "idle";

    return makeStatusSummary(true, {
      state: mappedState,
      sandboxId: sb.id,
      previewUrl: mappedState === "ready" ? record.previewUrl : null,
      previewPort: mappedState === "ready" ? record.previewPort : null,
      persistenceMode: record.persistenceMode,
      usage: {
        dailyUsedSeconds: usageCheck.dailyUsedSeconds,
        monthlyUsedSeconds: usageCheck.monthlyUsedSeconds,
      },
      message:
        mappedState === "ready"
          ? "Daytona Linux sandbox is running."
          : mappedState === "stopped"
            ? "Sandbox is stopped to save credits and will resume automatically on next command."
            : mappedState === "error"
              ? sb.errorReason || "Sandbox reported an error."
              : `Sandbox state: ${sb.state}.`,
    });
  } catch (err) {
    if (err instanceof DaytonaError && err.category === "not_found") {
      await persistSandboxTransition(serviceClient, userId, projectId, {
        state: "terminated",
        sandboxId: record.sandboxId,
      });
      return makeStatusSummary(true, {
        state: "idle",
        persistenceMode: record.persistenceMode,
        usage: {
          dailyUsedSeconds: usageCheck.dailyUsedSeconds,
          monthlyUsedSeconds: usageCheck.monthlyUsedSeconds,
        },
        message:
          "Previous sandbox expired or was cleaned up. A fresh sandbox will start automatically on demand.",
      });
    }
    return makeStatusSummary(true, {
      state: "error",
      sandboxId: record.sandboxId,
      persistenceMode: record.persistenceMode,
      usage: {
        dailyUsedSeconds: usageCheck.dailyUsedSeconds,
        monthlyUsedSeconds: usageCheck.monthlyUsedSeconds,
      },
      message: redactDaytonaSecrets(
        err instanceof Error ? err.message : "Failed to probe Daytona sandbox.",
      ),
    });
  }
}

/**
 * Ensures a live, started Daytona sandbox exists for `(userId, projectId)`:
 * 1. Enforces compute credit budget & concurrency limits.
 * 2. Restores existing stopped/archived sandbox if found.
 * 3. Creates a new resource-bounded sandbox with auto-stop/archive/delete otherwise.
 */
export async function ensureProjectSandbox(
  userId: string,
  projectId: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    language?: string;
    signal?: AbortSignal;
  },
): Promise<{ sandbox: DaytonaSandbox; restored: boolean; persistenceMode: CloudPersistenceMode; workspaceRoot?: string }> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();
  const cfg = getDaytonaConfig();

  const budget = await checkAndRecordUsage(
    serviceClient,
    userId,
    projectId,
    null,
    5,
    "ensure",
  );
  if (!budget.allowed) {
    throw new DaytonaError(
      `Compute budget limit reached (${budget.dailyUsedSeconds}s/${cfg.dailyLimitSeconds}s daily, ${budget.monthlyUsedSeconds}s/${cfg.monthlyLimitSeconds}s monthly).`,
      429,
      "rate_limit",
      false,
    );
  }

  // Try restoring an existing sandbox first (zero wasted credits).
  let existing = await loadManagedSandbox(serviceClient, userId, projectId);
  if (!existing) {
    // Also check Daytona labels so Worker isolate cold starts recover seamlessly.
    try {
      const labeled = await client.listSandboxes(
        {
          "orivelo.user": userId.slice(0, 48),
          "orivelo.project": projectId.slice(0, 48),
        },
        options?.signal,
      );
      const match = labeled.find(
        (s) => s.state !== "deleted" && s.state !== "deleting" && s.state !== "error",
      );
      if (match) {
        existing = {
          userId,
          projectId,
          sandboxId: match.id,
          state: match.state,
          workspaceRoot: DEFAULT_DAYTONA_WORKSPACE_ROOT,
          previewPort: null,
          previewUrl: null,
          lastActivityAt: Date.now(),
          estimatedComputeSeconds: 0,
          persistenceMode: budget.persistenceMode,
        };
      }
    } catch {
      // Non-fatal label lookup fallback.
    }
  }

  if (existing?.sandboxId && existing.state !== "terminated") {
    try {
      const sb = await client.getSandbox(existing.sandboxId, options?.signal);
      if (sb.state === "started") {
        const mode = await persistSandboxTransition(serviceClient, userId, projectId, {
          state: "ready",
          sandboxId: sb.id,
        });
        return { sandbox: sb, restored: true, persistenceMode: mode };
      }
      if (sb.state === "stopped" || sb.state === "archived") {
        await persistSandboxTransition(serviceClient, userId, projectId, {
          state: "restoring",
          sandboxId: sb.id,
        });
        await client.startSandbox(sb.id, options?.signal);
        const started = await client.waitUntilStarted(sb.id, {
          signal: options?.signal,
        });
        const mode = await persistSandboxTransition(serviceClient, userId, projectId, {
          state: "ready",
          sandboxId: started.id,
        });
        return { sandbox: started, restored: true, persistenceMode: mode };
      }
      if (sb.state === "starting" || sb.state === "creating") {
        const started = await client.waitUntilStarted(sb.id, {
          signal: options?.signal,
        });
        const mode = await persistSandboxTransition(serviceClient, userId, projectId, {
          state: "ready",
          sandboxId: started.id,
        });
        return { sandbox: started, restored: true, persistenceMode: mode };
      }
    } catch (err) {
      if (!(err instanceof DaytonaError && err.category === "not_found")) {
        throw err;
      }
    }
  }

  // Enforce atomic acquire when Supabase RPC is active.
  if (serviceClient) {
    try {
      const { data, error } = await serviceClient.rpc("cloud_sandbox_acquire", {
        p_user_id: userId,
        p_project_id: projectId,
        p_template_id: options?.language ?? "typescript",
        p_max_global: cfg.maxGlobalSandboxes,
        p_max_per_user: cfg.maxPerUserSandboxes,
      });
      if (!error) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row && row.acquired === false && row.reason !== "already_active") {
          throw new DaytonaError(
            row.reason === "user_capacity_exhausted"
              ? "Active sandbox limit reached for your account. Stop another project sandbox to continue."
              : "Cloud sandbox capacity is temporarily full. Please retry shortly.",
            429,
            "rate_limit",
            true,
          );
        }
      }
    } catch (err) {
      if (err instanceof DaytonaError) throw err;
    }
  }

  const created = await client.createSandbox(
    {
      name: `orivelo-${projectId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 24)}-${Date.now().toString(36)}`,
      language: options?.language ?? "typescript",
      labels: {
        "orivelo.app": "orivelo-ai",
        "orivelo.user": userId.slice(0, 48),
        "orivelo.project": projectId.slice(0, 48),
      },
      public: false,
    },
    options?.signal,
  );

  const started =
    created.state === "started"
      ? created
      : await client.waitUntilStarted(created.id, { signal: options?.signal });

  const workspaceRoot = await client
    .resolveWorkspaceRoot(started.id, options?.signal)
    .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT);

  const mode = await persistSandboxTransition(serviceClient, userId, projectId, {
    state: "ready",
    sandboxId: started.id,
  });

  await auditLog(serviceClient, {
    userId,
    projectId,
    sandboxId: started.id,
    tool: "create_sandbox",
    ok: true,
  });

  return { sandbox: started, restored: false, persistenceMode: mode, workspaceRoot };
}

/**
 * Executes a shell command in the project's Daytona sandbox with automatic
 * startup, destructive-command approval guard, credit metering, and audit logging.
 */
export async function executeInProjectSandbox(
  userId: string,
  projectId: string,
  command: string,
  options?: {
    cwd?: string;
    timeoutSeconds?: number;
    approved?: boolean;
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; result: DaytonaExecResult; restored: boolean }> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();

  if (isDestructiveCommand(command) && !options?.approved) {
    throw new DaytonaError(
      "This command is potentially destructive and requires explicit user approval before execution.",
      403,
      "security",
      false,
    );
  }

  const startedAt = Date.now();
  const { sandbox, restored } = await ensureProjectSandbox(userId, projectId, {
    serviceClient,
    client,
    signal: options?.signal,
  });

  const workspaceRoot =
    options?.cwd ||
    (await client
      .resolveWorkspaceRoot(sandbox.id, options?.signal)
      .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT));

  try {
    const result = await client.executeCommand(sandbox.id, command, {
      cwd: workspaceRoot,
      timeoutSeconds: options?.timeoutSeconds ?? 60,
      signal: options?.signal,
    });

    const elapsedSeconds = Math.max(1, Math.ceil((Date.now() - startedAt) / 1000));
    await checkAndRecordUsage(
      serviceClient,
      userId,
      projectId,
      sandbox.id,
      elapsedSeconds,
      "exec",
    );
    await auditLog(serviceClient, {
      userId,
      projectId,
      sandboxId: sandbox.id,
      tool: "exec",
      ok: result.exitCode === 0,
      durationMs: result.durationMs,
      errorCategory: result.exitCode === 0 ? undefined : "exit_nonzero",
    });
    return { sandboxId: sandbox.id, result, restored };
  } catch (err) {
    await auditLog(serviceClient, {
      userId,
      projectId,
      sandboxId: sandbox.id,
      tool: "exec",
      ok: false,
      durationMs: Date.now() - startedAt,
      errorCategory: err instanceof DaytonaError ? err.category : "unknown",
    });
    throw err;
  }
}

export async function syncProjectFilesToSandbox(
  userId: string,
  projectId: string,
  files: ReadonlyArray<{ path: string; content: string }>,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{
  sandboxId: string;
  workspaceRoot: string;
  synced: string[];
  skipped: string[];
  failed: Array<{ path: string; error: string }>;
}> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();
  const { sandbox } = await ensureProjectSandbox(userId, projectId, {
    serviceClient,
    client,
    signal: options?.signal,
  });
  const workspaceRoot = await client
    .resolveWorkspaceRoot(sandbox.id, options?.signal)
    .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT);
  const outcome = await client.syncFiles(sandbox.id, files, {
    workspaceRoot,
    signal: options?.signal,
  });
  await auditLog(serviceClient, {
    userId,
    projectId,
    sandboxId: sandbox.id,
    tool: "sync_files",
    ok: outcome.failed.length === 0,
  });
  return { sandboxId: sandbox.id, workspaceRoot, ...outcome };
}

export async function writeProjectFile(
  userId: string,
  projectId: string,
  relativePath: string,
  content: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; path: string; workspaceRoot: string }> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();
  const { sandbox } = await ensureProjectSandbox(userId, projectId, {
    serviceClient,
    client,
    signal: options?.signal,
  });
  const workspaceRoot = await client
    .resolveWorkspaceRoot(sandbox.id, options?.signal)
    .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT);
  const abs = resolveSafeWorkspacePath(relativePath, workspaceRoot);
  const startedAt = Date.now();
  try {
    await client.writeFile(sandbox.id, abs, content, options?.signal);
    await auditLog(serviceClient, {
      userId,
      projectId,
      sandboxId: sandbox.id,
      tool: "write_file",
      ok: true,
      durationMs: Date.now() - startedAt,
    });
    return { sandboxId: sandbox.id, path: relativePath, workspaceRoot };
  } catch (err) {
    await auditLog(serviceClient, {
      userId,
      projectId,
      sandboxId: sandbox.id,
      tool: "write_file",
      ok: false,
      durationMs: Date.now() - startedAt,
      errorCategory: err instanceof DaytonaError ? err.category : "unknown",
    });
    throw err;
  }
}

export async function readProjectFile(
  userId: string,
  projectId: string,
  relativePath: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; path: string; content: string; workspaceRoot: string }> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();
  const { sandbox } = await ensureProjectSandbox(userId, projectId, {
    serviceClient,
    client,
    signal: options?.signal,
  });
  const workspaceRoot = await client
    .resolveWorkspaceRoot(sandbox.id, options?.signal)
    .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT);
  const abs = resolveSafeWorkspacePath(relativePath, workspaceRoot);
  const content = await client.readFile(sandbox.id, abs, options?.signal);
  return { sandboxId: sandbox.id, path: relativePath, content, workspaceRoot };
}

export async function deleteProjectFile(
  userId: string,
  projectId: string,
  relativePath: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; path: string; workspaceRoot: string }> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();
  const { sandbox } = await ensureProjectSandbox(userId, projectId, {
    serviceClient,
    client,
    signal: options?.signal,
  });
  const workspaceRoot = await client
    .resolveWorkspaceRoot(sandbox.id, options?.signal)
    .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT);
  const abs = resolveSafeWorkspacePath(relativePath, workspaceRoot);
  await client.deleteFile(sandbox.id, abs, options?.signal);
  return { sandboxId: sandbox.id, path: relativePath, workspaceRoot };
}

export async function listProjectSandboxFiles(
  userId: string,
  projectId: string,
  relativeSubPath?: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; workspaceRoot: string; files: DaytonaFileEntry[] }> {
  const client = options?.client ?? new DaytonaClient();
  const { sandbox } = await ensureProjectSandbox(userId, projectId, {
    serviceClient: options?.serviceClient ?? null,
    client,
    signal: options?.signal,
  });
  const workspaceRoot = await client
    .resolveWorkspaceRoot(sandbox.id, options?.signal)
    .catch(() => DEFAULT_DAYTONA_WORKSPACE_ROOT);
  const targetDir = relativeSubPath
    ? resolveSafeWorkspacePath(relativeSubPath, workspaceRoot)
    : workspaceRoot;
  const files = await client.listFiles(sandbox.id, targetDir, options?.signal);
  return { sandboxId: sandbox.id, workspaceRoot, files };
}

export async function installProjectDependencies(
  userId: string,
  projectId: string,
  filePaths: readonly string[],
  options?: {
    commandOverride?: string;
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; command: string; result: DaytonaExecResult }> {
  const command = options?.commandOverride?.trim() || detectInstallCommand(filePaths);
  if (!command) {
    throw new DaytonaError(
      "Could not detect a package manifest (package.json, requirements.txt, or pyproject.toml).",
      400,
      "invalid_input",
      false,
    );
  }
  const { sandboxId, result } = await executeInProjectSandbox(
    userId,
    projectId,
    command,
    {
      timeoutSeconds: 180,
      serviceClient: options?.serviceClient,
      client: options?.client,
      signal: options?.signal,
    },
  );
  return { sandboxId, command, result };
}

export async function runProjectTestsInSandbox(
  userId: string,
  projectId: string,
  filePaths: readonly string[],
  options?: {
    packageJsonContent?: string;
    commandOverride?: string;
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; command: string; result: DaytonaExecResult }> {
  const command =
    options?.commandOverride?.trim() ||
    detectTestCommand(filePaths, options?.packageJsonContent);
  if (!command) {
    throw new DaytonaError(
      "Could not detect a test runner for this project. Supply an explicit command.",
      400,
      "invalid_input",
      false,
    );
  }
  const { sandboxId, result } = await executeInProjectSandbox(
    userId,
    projectId,
    command,
    {
      timeoutSeconds: 180,
      serviceClient: options?.serviceClient,
      client: options?.client,
      signal: options?.signal,
    },
  );
  return { sandboxId, command, result };
}

export async function getProjectPreviewLink(
  userId: string,
  projectId: string,
  port: number,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ sandboxId: string; preview: DaytonaPreviewLink }> {
  const serviceClient = options?.serviceClient ?? null;
  const client = options?.client ?? new DaytonaClient();
  const { sandbox } = await ensureProjectSandbox(userId, projectId, {
    serviceClient,
    client,
    signal: options?.signal,
  });
  const preview = await client.getPreviewUrl(sandbox.id, port, {
    signal: options?.signal,
  });
  await persistSandboxTransition(serviceClient, userId, projectId, {
    state: "preview_running",
    sandboxId: sandbox.id,
    previewPort: port,
    previewUrl: preview.url,
  });
  return { sandboxId: sandbox.id, preview };
}

export async function stopProjectSandbox(
  userId: string,
  projectId: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ ok: boolean; sandboxId: string | null }> {
  const serviceClient = options?.serviceClient ?? null;
  const record = await loadManagedSandbox(serviceClient, userId, projectId);
  if (!record?.sandboxId) return { ok: true, sandboxId: null };
  const client = options?.client ?? new DaytonaClient();
  await client.stopSandbox(record.sandboxId, options?.signal).catch(() => {});
  await persistSandboxTransition(serviceClient, userId, projectId, {
    state: "idle",
    sandboxId: record.sandboxId,
    previewUrl: null,
    previewPort: null,
  });
  await auditLog(serviceClient, {
    userId,
    projectId,
    sandboxId: record.sandboxId,
    tool: "stop_sandbox",
    ok: true,
  });
  return { ok: true, sandboxId: record.sandboxId };
}

export async function deleteProjectSandbox(
  userId: string,
  projectId: string,
  options?: {
    serviceClient?: SupabaseClient | null;
    client?: DaytonaClient;
    signal?: AbortSignal;
  },
): Promise<{ ok: boolean; sandboxId: string | null }> {
  const serviceClient = options?.serviceClient ?? null;
  const record = await loadManagedSandbox(serviceClient, userId, projectId);
  if (!record?.sandboxId) return { ok: true, sandboxId: null };
  const client = options?.client ?? new DaytonaClient();
  await client.deleteSandbox(record.sandboxId, options?.signal).catch(() => {});
  await persistSandboxTransition(serviceClient, userId, projectId, {
    state: "terminated",
    sandboxId: record.sandboxId,
    previewUrl: null,
    previewPort: null,
  });
  await auditLog(serviceClient, {
    userId,
    projectId,
    sandboxId: record.sandboxId,
    tool: "delete_sandbox",
    ok: true,
  });
  return { ok: true, sandboxId: record.sandboxId };
}
