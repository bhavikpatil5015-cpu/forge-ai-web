/**
 * Orivelo AI — Phase 6.1 Supabase Durable Project & Runtime Persistence
 *
 * Uses existing authenticated Supabase client (RLS enforced, zero service-role
 * keys in browser). Gracefully degrades with explicit `persistenceMode` if the
 * additive `20261224020000_cloud_runtime.sql` migration has not been applied yet.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { redactRuntimeSecrets } from "../../lib/engine/unified-runtime.ts";
import {
  EMPTY_SANDBOX_CAPABILITIES,
  isExcludedFromPersistence,
  isValidE2BPreviewUrl,
  type CloudRuntimeState,
  type CloudSandboxRecord,
  type SandboxCapabilities,
} from "../../lib/cloud-runtime/types.ts";

export type CloudPersistenceMode = "supabase" | "memory-only";

export interface PersistedFileSnapshot {
  path: string;
  content: string;
  encoding?: "utf8" | "base64";
  size: number;
}

export interface CloudCheckpointRecord {
  id: string;
  userId: string;
  projectId: string;
  label: string;
  revision: number;
  fileCount: number;
  totalBytes: number;
  files: Record<string, { content: string; encoding?: "utf8" | "base64" }>;
  createdAt: number;
}

export interface AcquireResult {
  acquired: boolean;
  reason: "acquired" | "already_active" | "global_capacity_exhausted" | "user_capacity_exhausted";
  sandboxId: string | null;
  state: CloudRuntimeState;
  revision: number;
  persistenceMode: CloudPersistenceMode;
}

const memorySandboxes = new Map<string, CloudSandboxRecord>();
const memoryCheckpoints = new Map<string, CloudCheckpointRecord[]>();
const memoryUsage = new Map<string, Array<{ seconds: number; ts: number }>>();

function scopeKey(userId: string, projectId: string): string {
  return `${userId}::${projectId}`;
}

export async function acquireSandboxSlot(
  client: SupabaseClient | null,
  params: {
    userId: string;
    projectId: string;
    templateId: string;
    maxGlobal: number;
    maxPerUser: number;
  },
): Promise<AcquireResult> {
  if (client) {
    try {
      const { data, error } = await client.rpc("cloud_sandbox_acquire", {
        p_user_id: params.userId,
        p_project_id: params.projectId,
        p_template_id: params.templateId,
        p_max_global: Math.min(Math.max(1, params.maxGlobal), 10),
        p_max_per_user: Math.min(Math.max(1, params.maxPerUser), 10),
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        return {
          acquired: Boolean(row.acquired),
          reason: row.reason as AcquireResult["reason"],
          sandboxId: row.sandbox_id ? String(row.sandbox_id) : null,
          state: (row.state as CloudRuntimeState) ?? "idle",
          revision: Number(row.revision ?? 1),
          persistenceMode: "supabase",
        };
      }
    } catch {
      // Fall back to isolate memory when migration is pending.
    }
  }

  const key = scopeKey(params.userId, params.projectId);
  const now = Date.now();
  const activeStates = new Set<CloudRuntimeState>([
    "provisioning",
    "initializing",
    "restoring",
    "ready",
    "executing",
    "preview_running",
    "saving",
  ]);
  // Expire stale reservations (> 5 minutes inactive) and past-TTL records.
  for (const [k, s] of memorySandboxes.entries()) {
    if (!activeStates.has(s.state)) continue;
    const isPastTtl = Boolean(s.expiresAt && s.expiresAt <= now);
    const isStaleProvision =
      (s.state === "provisioning" || s.state === "initializing" || s.state === "restoring") &&
      now - s.lastActivityAt > 5 * 60 * 1000;
    if (isPastTtl || isStaleProvision) {
      memorySandboxes.set(k, {
        ...s,
        state: "expired",
        previewUrl: null,
        previewPid: null,
        revision: s.revision + 1,
      });
    }
  }
  const existing = memorySandboxes.get(key);
  if (existing && activeStates.has(existing.state)) {
    return {
      acquired: false,
      reason: "already_active",
      sandboxId: existing.sandboxId,
      state: existing.state,
      revision: existing.revision,
      persistenceMode: "memory-only",
    };
  }

  let globalActive = 0;
  let userActive = 0;
  for (const s of memorySandboxes.values()) {
    if (!activeStates.has(s.state)) continue;
    if (s.expiresAt && s.expiresAt <= now) continue;
    globalActive++;
    if (s.userId === params.userId && s.projectId !== params.projectId) {
      userActive++;
    }
  }
  if (globalActive >= params.maxGlobal) {
    return {
      acquired: false,
      reason: "global_capacity_exhausted",
      sandboxId: existing?.sandboxId ?? null,
      state: existing?.state ?? "idle",
      revision: existing?.revision ?? 1,
      persistenceMode: "memory-only",
    };
  }
  if (userActive >= params.maxPerUser) {
    return {
      acquired: false,
      reason: "user_capacity_exhausted",
      sandboxId: existing?.sandboxId ?? null,
      state: existing?.state ?? "idle",
      revision: existing?.revision ?? 1,
      persistenceMode: "memory-only",
    };
  }

  const record: CloudSandboxRecord = existing
    ? {
        ...existing,
        state: "provisioning",
        templateId: params.templateId,
        error: null,
        lastActivityAt: now,
        revision: existing.revision + 1,
      }
    : {
        id: crypto.randomUUID(),
        userId: params.userId,
        projectId: params.projectId,
        sandboxId: null,
        templateId: params.templateId,
        state: "provisioning",
        domain: null,
        workspaceRoot: "/home/user/workspace",
        previewPort: null,
        previewUrl: null,
        previewPid: null,
        startedAt: null,
        expiresAt: null,
        lastActivityAt: now,
        lastSavedAt: null,
        lastCheckpointId: null,
        capabilities: { ...EMPTY_SANDBOX_CAPABILITIES },
        estimatedComputeSeconds: 0,
        error: null,
        revision: 1,
      };
  memorySandboxes.set(key, record);
  return {
    acquired: true,
    reason: "acquired",
    sandboxId: record.sandboxId,
    state: record.state,
    revision: record.revision,
    persistenceMode: "memory-only",
  };
}

export async function transitionSandboxState(
  client: SupabaseClient | null,
  params: {
    userId: string;
    projectId: string;
    state: CloudRuntimeState;
    sandboxId?: string | null;
    domain?: string | null;
    previewPort?: number | null;
    previewUrl?: string | null;
    previewPid?: number | null;
    startedAt?: number | null;
    expiresAt?: number | null;
    capabilities?: SandboxCapabilities;
    error?: string | null;
    lastCheckpointId?: string | null;
  },
): Promise<void> {
  const safeError = params.error ? redactRuntimeSecrets(params.error).slice(0, 1000) : null;
  const safePreviewUrl =
    params.previewUrl && isValidE2BPreviewUrl(params.previewUrl)
      ? params.previewUrl
      : params.previewUrl === null
        ? null
        : undefined;
  const key = scopeKey(params.userId, params.projectId);
  const existing = memorySandboxes.get(key);
  const now = Date.now();
  const clearPreview =
    params.state === "terminated" || params.state === "expired" || params.state === "failed";

  memorySandboxes.set(key, {
    id: existing?.id ?? crypto.randomUUID(),
    userId: params.userId,
    projectId: params.projectId,
    sandboxId: params.sandboxId !== undefined ? params.sandboxId : (existing?.sandboxId ?? null),
    templateId: existing?.templateId ?? "base",
    state: params.state,
    domain: params.domain !== undefined ? params.domain : (existing?.domain ?? null),
    workspaceRoot: existing?.workspaceRoot ?? "/home/user/workspace",
    previewPort: params.previewPort !== undefined ? params.previewPort : (existing?.previewPort ?? null),
    previewUrl: clearPreview ? null : (safePreviewUrl !== undefined ? safePreviewUrl : (existing?.previewUrl ?? null)),
    previewPid: clearPreview ? null : (params.previewPid !== undefined ? params.previewPid : (existing?.previewPid ?? null)),
    startedAt: params.startedAt !== undefined ? params.startedAt : (existing?.startedAt ?? null),
    expiresAt: params.expiresAt !== undefined ? params.expiresAt : (existing?.expiresAt ?? null),
    lastActivityAt: now,
    lastSavedAt: params.state === "saving" ? now : (existing?.lastSavedAt ?? null),
    lastCheckpointId: params.lastCheckpointId ?? existing?.lastCheckpointId ?? null,
    capabilities: params.capabilities ?? existing?.capabilities ?? { ...EMPTY_SANDBOX_CAPABILITIES },
    estimatedComputeSeconds: existing?.estimatedComputeSeconds ?? 0,
    error: params.state === "failed" ? safeError : null,
    revision: (existing?.revision ?? 0) + 1,
  });

  if (client) {
    try {
      await client.rpc("cloud_sandbox_transition", {
        p_user_id: params.userId,
        p_project_id: params.projectId,
        p_state: params.state,
        p_sandbox_id: params.sandboxId ?? null,
        p_domain: params.domain ?? null,
        p_preview_port: params.previewPort ?? null,
        p_preview_url: safePreviewUrl ?? null,
        p_preview_pid: params.previewPid ?? null,
        p_started_at: params.startedAt ? new Date(params.startedAt).toISOString() : null,
        p_expires_at: params.expiresAt ? new Date(params.expiresAt).toISOString() : null,
        p_capabilities: params.capabilities ?? null,
        p_error: safeError,
        p_last_checkpoint_id: params.lastCheckpointId ?? null,
      });
    } catch {
      // Migration pending or transient DB issue; local record stays updated.
    }
  }
}

export async function getSandboxRecord(
  client: SupabaseClient | null,
  userId: string,
  projectId: string,
): Promise<{ record: CloudSandboxRecord | null; persistenceMode: CloudPersistenceMode }> {
  if (client) {
    try {
      const { data, error } = await client
        .from("cloud_sandboxes")
        .select("*")
        .eq("user_id", userId)
        .eq("project_id", projectId)
        .maybeSingle();
      if (error) throw error;
      if (data) {
        return {
          persistenceMode: "supabase",
          record: {
            id: String(data.id),
            userId: String(data.user_id),
            projectId: String(data.project_id),
            sandboxId: data.sandbox_id ? String(data.sandbox_id) : null,
            templateId: String(data.template_id ?? "base"),
            state: (data.state as CloudRuntimeState) ?? "idle",
            domain: data.domain ? String(data.domain) : null,
            workspaceRoot: String(data.workspace_root ?? "/home/user/workspace"),
            previewPort: typeof data.preview_port === "number" ? data.preview_port : null,
            previewUrl: data.preview_url ? String(data.preview_url) : null,
            previewPid: typeof data.preview_pid === "number" ? data.preview_pid : null,
            startedAt: data.started_at ? Date.parse(String(data.started_at)) : null,
            expiresAt: data.expires_at ? Date.parse(String(data.expires_at)) : null,
            lastActivityAt: data.last_activity_at ? Date.parse(String(data.last_activity_at)) : Date.now(),
            lastSavedAt: data.last_saved_at ? Date.parse(String(data.last_saved_at)) : null,
            lastCheckpointId: data.last_checkpoint_id ? String(data.last_checkpoint_id) : null,
            capabilities: (data.capabilities as SandboxCapabilities) ?? { ...EMPTY_SANDBOX_CAPABILITIES },
            estimatedComputeSeconds: Number(data.estimated_compute_seconds ?? 0),
            error: data.error ? String(data.error) : null,
            revision: Number(data.revision ?? 1),
          },
        };
      }
      return { record: null, persistenceMode: "supabase" };
    } catch {
      // Fall back to memory record when table does not exist yet.
    }
  }
  return {
    record: memorySandboxes.get(scopeKey(userId, projectId)) ?? null,
    persistenceMode: "memory-only",
  };
}

export async function checkAndRecordUsage(
  client: SupabaseClient | null,
  params: {
    userId: string;
    projectId: string;
    sandboxId: string | null;
    computeSeconds: number;
    operation: string;
    dailyLimitSeconds: number;
    monthlyLimitSeconds: number;
    source?: "provider" | "estimated";
  },
): Promise<{ allowed: boolean; dailyUsed: number; monthlyUsed: number }> {
  if (client) {
    try {
      const { data, error } = await client.rpc("cloud_usage_check_and_record", {
        p_user_id: params.userId,
        p_project_id: params.projectId,
        p_sandbox_id: params.sandboxId,
        p_compute_seconds: Math.max(0, Math.floor(params.computeSeconds)),
        p_operation: params.operation,
        p_daily_limit_seconds: Math.min(Math.max(1, params.dailyLimitSeconds), 86_400),
        p_monthly_limit_seconds: Math.min(Math.max(1, params.monthlyLimitSeconds), 360_000),
        p_source: params.source ?? "estimated",
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        return {
          allowed: Boolean(row.allowed),
          dailyUsed: Number(row.daily_used ?? 0),
          monthlyUsed: Number(row.monthly_used ?? 0),
        };
      }
    } catch {
      // Fallback to in-memory ledger.
    }
  }

  const now = Date.now();
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const monthStart = new Date(now);
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const list = memoryUsage.get(params.userId) ?? [];
  const dailyUsed = list
    .filter((e) => e.ts >= dayStart.getTime())
    .reduce((acc, e) => acc + e.seconds, 0);
  const monthlyUsed = list
    .filter((e) => e.ts >= monthStart.getTime())
    .reduce((acc, e) => acc + e.seconds, 0);
  const delta = Math.max(0, Math.floor(params.computeSeconds));

  if (dailyUsed + delta > params.dailyLimitSeconds || monthlyUsed + delta > params.monthlyLimitSeconds) {
    return { allowed: false, dailyUsed, monthlyUsed };
  }
  if (delta > 0) {
    list.push({ seconds: delta, ts: now });
    if (list.length > 1000) list.splice(0, list.length - 1000);
    memoryUsage.set(params.userId, list);
  }
  return { allowed: true, dailyUsed: dailyUsed + delta, monthlyUsed: monthlyUsed + delta };
}

export async function saveCloudCheckpoint(
  client: SupabaseClient | null,
  params: {
    userId: string;
    projectId: string;
    label: string;
    files: PersistedFileSnapshot[];
    revision?: number;
    metadata?: Record<string, unknown>;
  },
): Promise<{ checkpointId: string; fileCount: number; totalBytes: number; persistenceMode: CloudPersistenceMode }> {
  const checkpointId = `chk_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  const filtered = params.files.filter((f) => !isExcludedFromPersistence(f.path));
  const snapshot: Record<string, { content: string; encoding?: "utf8" | "base64" }> = {};
  const manifest: Record<string, { size: number; encoding: string }> = {};
  let totalBytes = 0;

  for (const file of filtered) {
    const safeContent = file.encoding === "base64"
      ? file.content
      : redactRuntimeSecrets(file.content);
    snapshot[file.path] = { content: safeContent, encoding: file.encoding ?? "utf8" };
    manifest[file.path] = { size: file.size, encoding: file.encoding ?? "utf8" };
    totalBytes += file.size;
  }

  const record: CloudCheckpointRecord = {
    id: checkpointId,
    userId: params.userId,
    projectId: params.projectId,
    label: params.label.slice(0, 120),
    revision: params.revision ?? 1,
    fileCount: filtered.length,
    totalBytes,
    files: snapshot,
    createdAt: Date.now(),
  };

  const key = scopeKey(params.userId, params.projectId);
  const existing = memoryCheckpoints.get(key) ?? [];
  memoryCheckpoints.set(key, [record, ...existing].slice(0, 20));

  if (client) {
    try {
      const { error } = await client.from("cloud_checkpoints").insert({
        id: checkpointId,
        user_id: params.userId,
        project_id: params.projectId,
        label: record.label,
        revision: record.revision,
        file_count: record.fileCount,
        total_bytes: record.totalBytes,
        manifest,
        snapshot,
        metadata: params.metadata ?? {},
      });
      if (!error) {
        return {
          checkpointId,
          fileCount: record.fileCount,
          totalBytes,
          persistenceMode: "supabase",
        };
      }
    } catch {
      // Fall back to memory checkpoint.
    }
  }

  return {
    checkpointId,
    fileCount: record.fileCount,
    totalBytes,
    persistenceMode: "memory-only",
  };
}

export async function loadCloudCheckpoint(
  client: SupabaseClient | null,
  userId: string,
  projectId: string,
  checkpointId?: string,
): Promise<CloudCheckpointRecord | null> {
  if (client) {
    try {
      let query = client
        .from("cloud_checkpoints")
        .select("*")
        .eq("user_id", userId)
        .eq("project_id", projectId);
      if (checkpointId) {
        query = query.eq("id", checkpointId);
      } else {
        query = query.order("created_at", { ascending: false }).limit(1);
      }
      const { data, error } = await query;
      if (!error && Array.isArray(data) && data[0]) {
        const row = data[0];
        return {
          id: String(row.id),
          userId: String(row.user_id),
          projectId: String(row.project_id),
          label: String(row.label),
          revision: Number(row.revision ?? 1),
          fileCount: Number(row.file_count ?? 0),
          totalBytes: Number(row.total_bytes ?? 0),
          files: (row.snapshot as CloudCheckpointRecord["files"]) ?? {},
          createdAt: row.created_at ? Date.parse(String(row.created_at)) : Date.now(),
        };
      }
    } catch {
      // Fall back to memory checkpoints.
    }
  }

  const list = memoryCheckpoints.get(scopeKey(userId, projectId)) ?? [];
  if (!checkpointId) return list[0] ?? null;
  return list.find((c) => c.id === checkpointId) ?? null;
}

export async function recordAuditEvent(
  client: SupabaseClient | null,
  entry: {
    userId: string;
    projectId?: string;
    sandboxId?: string | null;
    operationId: string;
    tool: string;
    ok: boolean;
    durationMs: number;
    errorCategory?: string;
  },
): Promise<void> {
  if (!client) return;
  try {
    await client.from("cloud_audit_log").insert({
      user_id: entry.userId,
      project_id: entry.projectId ?? null,
      sandbox_id: entry.sandboxId ?? null,
      operation_id: entry.operationId,
      tool: entry.tool.slice(0, 64),
      ok: entry.ok,
      duration_ms: Math.max(0, Math.floor(entry.durationMs)),
      error_category: entry.errorCategory ?? null,
    });
  } catch {
    // Audit logging must not break primary runtime operations.
  }
}

export async function getActiveSandboxCounts(
  client: SupabaseClient | null,
  userId: string,
): Promise<{ global: number; user: number }> {
  const activeStates = [
    "provisioning",
    "initializing",
    "restoring",
    "ready",
    "executing",
    "preview_running",
    "saving",
  ];
  if (client) {
    try {
      const { data, error } = await client
        .from("cloud_sandboxes")
        .select("user_id,state,expires_at")
        .in("state", activeStates);
      if (!error && Array.isArray(data)) {
        const now = Date.now();
        let globalCount = 0;
        let userCount = 0;
        for (const row of data) {
          const exp = row.expires_at ? Date.parse(String(row.expires_at)) : null;
          if (exp && exp <= now) continue;
          globalCount++;
          if (row.user_id === userId) userCount++;
        }
        return { global: globalCount, user: userCount };
      }
    } catch {
      // Fallback below.
    }
  }
  const now = Date.now();
  let globalCount = 0;
  let userCount = 0;
  for (const s of memorySandboxes.values()) {
    if (!activeStates.includes(s.state)) continue;
    if (s.expiresAt && s.expiresAt <= now) continue;
    globalCount++;
    if (s.userId === userId) userCount++;
  }
  return { global: globalCount, user: userCount };
}

/**
 * Helper for isolated test cleanup.
 */
export function _resetMemoryCloudPersistenceForTests(): void {
  memorySandboxes.clear();
  memoryCheckpoints.clear();
  memoryUsage.clear();
}
