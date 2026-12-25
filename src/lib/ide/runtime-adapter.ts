/**
 * Orivelo AI — Phase 6.2 Extensible IDE Runtime Interface
 *
 * Clean provider-agnostic contract bridging the IDE terminal & status bar
 * to the existing E2B Cloud Runtime today, and prepared for future
 * Cloudflare Linux Runtime integration without implementing it now.
 *
 * STRICT RULE: Never simulates command execution, builds, or tests.
 */

import {
  fetchCloudRuntimeStatus,
  invokeCloudRuntimeTool,
} from "../cloud-runtime/client";
import type {
  CloudExecutionOutput,
  CloudRuntimeState,
  CloudSandboxRecord,
} from "../cloud-runtime/types";

export type IdeRuntimeProviderId = "e2b" | "cloudflare-linux-future";

export type IdeRuntimeConnectionStatus =
  | "connected"
  | "starting"
  | "disconnected"
  | "unconfigured"
  | "expired"
  | "error";

export interface IdeRuntimeSnapshot {
  provider: IdeRuntimeProviderId;
  status: IdeRuntimeConnectionStatus;
  runtimeState: CloudRuntimeState;
  label: string;
  detail: string;
  sandboxId: string | null;
  previewUrl: string | null;
  previewPort: number | null;
  error?: string;
}

export interface IdeCommandResult {
  ok: boolean;
  output?: CloudExecutionOutput;
  error?: string;
  category?: string;
}

export interface IdeRuntimeAdapter {
  readonly provider: IdeRuntimeProviderId;
  getStatus(userId: string, projectId: string): Promise<IdeRuntimeSnapshot>;
  execute(
    userId: string,
    projectId: string,
    command: string,
    cwd?: string,
    timeoutMs?: number,
  ): Promise<IdeCommandResult>;
  cancel(userId: string, projectId: string, pid: number): Promise<boolean>;
  getLogs(userId: string, projectId: string, tailLines?: number): Promise<string>;
}

function mapCloudRecordToSnapshot(
  configured: boolean,
  record: CloudSandboxRecord | null,
): IdeRuntimeSnapshot {
  if (!configured) {
    return {
      provider: "e2b",
      status: "unconfigured",
      runtimeState: "idle",
      label: "Cloud Runtime Offline",
      detail: "E2B runtime is not configured on this server. Local editing and QuickJS remain available.",
      sandboxId: null,
      previewUrl: null,
      previewPort: null,
    };
  }
  if (!record || record.state === "idle") {
    return {
      provider: "e2b",
      status: "disconnected",
      runtimeState: record?.state ?? "idle",
      label: "Runtime Disconnected",
      detail: "No active E2B sandbox for this project. Connect or run a task in Agent to start one.",
      sandboxId: record?.sandboxId ?? null,
      previewUrl: record?.previewUrl ?? null,
      previewPort: record?.previewPort ?? null,
    };
  }
  if (record.state === "provisioning" || record.state === "initializing" || record.state === "restoring") {
    return {
      provider: "e2b",
      status: "starting",
      runtimeState: record.state,
      label: "Starting Workspace",
      detail: `Runtime is ${record.state}…`,
      sandboxId: record.sandboxId,
      previewUrl: record.previewUrl,
      previewPort: record.previewPort,
    };
  }
  if (record.state === "expired" || record.state === "terminated") {
    return {
      provider: "e2b",
      status: "expired",
      runtimeState: record.state,
      label: "Session Expired",
      detail: "The previous E2B session expired. Reconnect to resume cloud execution.",
      sandboxId: record.sandboxId,
      previewUrl: null,
      previewPort: null,
    };
  }
  if (record.state === "failed") {
    return {
      provider: "e2b",
      status: "error",
      runtimeState: record.state,
      label: "Runtime Error",
      detail: record.error || "The cloud runtime encountered an error.",
      sandboxId: record.sandboxId,
      previewUrl: record.previewUrl,
      previewPort: record.previewPort,
      error: record.error ?? undefined,
    };
  }
  if (record.state === "disconnected") {
    return {
      provider: "e2b",
      status: "disconnected",
      runtimeState: record.state,
      label: "Reconnecting",
      detail: "Connection to E2B sandbox was lost.",
      sandboxId: record.sandboxId,
      previewUrl: record.previewUrl,
      previewPort: record.previewPort,
    };
  }
  return {
    provider: "e2b",
    status: "connected",
    runtimeState: record.state,
    label: record.state === "preview_running" ? "E2B · Preview Live" : "E2B · Connected",
    detail: record.sandboxId
      ? `Connected to sandbox ${record.sandboxId}`
      : "Connected to E2B cloud runtime",
    sandboxId: record.sandboxId,
    previewUrl: record.previewUrl,
    previewPort: record.previewPort,
  };
}

/**
 * Default adapter backed by the existing `/api/cloud-runtime` E2B integration.
 */
export const e2bIdeRuntimeAdapter: IdeRuntimeAdapter = {
  provider: "e2b",

  async getStatus(userId, projectId) {
    try {
      const res = await fetchCloudRuntimeStatus(userId, { projectId });
      return mapCloudRecordToSnapshot(
        Boolean(res.configured),
        res.workspace?.record ?? null,
      );
    } catch (err) {
      return {
        provider: "e2b",
        status: "disconnected",
        runtimeState: "disconnected",
        label: "Runtime Unavailable",
        detail: err instanceof Error ? err.message : "Could not reach cloud runtime endpoint.",
        sandboxId: null,
        previewUrl: null,
        previewPort: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async execute(userId, projectId, command, cwd, timeoutMs = 60_000) {
    const res = await invokeCloudRuntimeTool<CloudExecutionOutput>(
      userId,
      projectId,
      "execute_command",
      {
        command,
        ...(cwd ? { cwd } : {}),
        timeoutMs,
        authorized: true,
      },
    );
    if (!res.ok || !res.data) {
      return {
        ok: false,
        error: res.error?.message || "Command execution failed.",
        category: res.error?.category,
      };
    }
    return {
      ok: true,
      output: res.data,
    };
  },

  async cancel(userId, projectId, pid) {
    const res = await invokeCloudRuntimeTool(userId, projectId, "cancel_process", {
      pid,
      signal: "SIGTERM",
    });
    return res.ok;
  },

  async getLogs(userId, projectId, tailLines = 120) {
    const res = await invokeCloudRuntimeTool<{ logs?: string; output?: string }>(
      userId,
      projectId,
      "get_process_logs",
      { tailLines },
    );
    if (!res.ok || !res.data) return "";
    return res.data.logs ?? res.data.output ?? "";
  },
};
