/**
 * Orivelo AI — Phase 6.1 Browser Client for E2B Cloud Linux Runtime
 *
 * Calls authenticated `/api/cloud-runtime` endpoints from the Orivelo website.
 * No E2B API key, endpoint configuration, or local software is ever required.
 */

import type {
  CloudBudgetStatus,
  CloudRuntimeToolName,
  CloudSandboxRecord,
  CloudToolResult,
} from "./types";

export interface CloudRuntimeStatusResponse {
  ok: boolean;
  provider: "e2b";
  configured: boolean;
  keyStatus: "configured-server" | "missing";
  limits: {
    observedPlan: string;
    maxConcurrentGlobal: number;
    maxConcurrentPerUser: number;
    maxSessionSeconds: number;
    idleShutdownSeconds: number;
    dailyComputeLimitSeconds: number;
    monthlyComputeLimitSeconds: number;
  };
  workspace?: {
    configured: boolean;
    record: CloudSandboxRecord | null;
    budget: CloudBudgetStatus;
    persistenceMode: "supabase" | "memory-only";
  } | null;
  authCheck?: { ok: boolean; runningCount: number } | null;
}

export async function fetchCloudRuntimeStatus(
  userId: string,
  options?: { projectId?: string; verify?: boolean },
): Promise<CloudRuntimeStatusResponse> {
  const params = new URLSearchParams();
  if (options?.projectId) params.set("projectId", options.projectId);
  if (options?.verify) params.set("verify", "1");
  const qs = params.toString();
  const res = await fetch(`/api/cloud-runtime${qs ? `?${qs}` : ""}`, {
    method: "GET",
    cache: "no-store",
    headers: {
      "x-forge-user": userId,
    },
  });
  if (!res.ok) {
    throw new Error(`Cloud runtime status failed (${res.status})`);
  }
  return (await res.json()) as CloudRuntimeStatusResponse;
}

export async function invokeCloudRuntimeTool<T = unknown>(
  userId: string,
  projectId: string,
  tool: CloudRuntimeToolName,
  input: Record<string, unknown> = {},
  idempotencyKey?: string,
): Promise<CloudToolResult<T>> {
  const res = await fetch("/api/cloud-runtime", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "x-forge-user": userId,
    },
    body: JSON.stringify({
      tool,
      projectId,
      input,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    }),
  });
  return (await res.json()) as CloudToolResult<T>;
}
