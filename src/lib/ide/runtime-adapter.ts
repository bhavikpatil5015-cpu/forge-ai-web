/**
 * Orivelo AI — IDE Runtime Adapter (Daytona Cloud Linux + Local Fallback)
 *
 * Bridges the IDE terminal, file sync, dependency install, tests, and preview
 * status bar to `/api/cloud/runtime` (backed by Daytona REST/Toolbox APIs
 * with `DAYTONA_API_KEY` from Cloudflare Secrets).
 *
 * STRICT RULE: Never simulates command execution, builds, or tests.
 * If `DAYTONA_API_KEY` is not configured, reports `unconfigured` honestly
 * and points users to the browser-local QuickJS runner.
 */

import { getOrCreateLinuxRuntime } from "../linux-engine/runtime.ts";
import type { LinuxRuntimeSnapshot } from "../linux-engine/types.ts";

export type IdeRuntimeProviderId = "daytona" | "orivelo-linux" | "local-disabled";

export type IdeRuntimeConnectionStatus =
  | "connected"
  | "starting"
  | "disconnected"
  | "unconfigured"
  | "expired"
  | "error";

export interface IdeRuntimeExecutionOutput {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  pid?: number;
}

export interface IdeRuntimeSnapshot {
  provider: IdeRuntimeProviderId;
  status: IdeRuntimeConnectionStatus;
  label: string;
  detail: string;
  sandboxId?: string | null;
  previewUrl: string | null;
  previewPort: number | null;
  autoStopMinutes?: number;
  error?: string;
}

export interface IdeCommandResult {
  ok: boolean;
  output?: IdeRuntimeExecutionOutput;
  error?: string;
  category?: string;
  sandboxId?: string;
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
    options?: { approved?: boolean },
  ): Promise<IdeCommandResult>;
  syncFiles(
    projectId: string,
    files: ReadonlyArray<{ path: string; content: string }>,
  ): Promise<{ ok: boolean; synced: string[]; skipped: string[]; error?: string }>;
  getPreviewUrl(
    projectId: string,
    port: number,
  ): Promise<{ ok: boolean; url?: string; error?: string }>;
  cancel(userId: string, projectId: string, pid: number): Promise<boolean>;
  stop(projectId: string): Promise<boolean>;
  getLogs(userId: string, projectId: string, tailLines?: number): Promise<string>;
}

const DISABLED_SNAPSHOT: IdeRuntimeSnapshot = {
  provider: "local-disabled",
  status: "unconfigured",
  label: "Local Mode",
  detail:
    "DAYTONA_API_KEY is not configured. File editing, live preview, and QuickJS (Local) remain available.",
  sandboxId: null,
  previewUrl: null,
  previewPort: null,
};

function mapDaytonaStateToSnapshot(status: {
  configured?: boolean;
  state?: string;
  sandboxId?: string | null;
  previewUrl?: string | null;
  previewPort?: number | null;
  autoStopMinutes?: number;
  message?: string;
}): IdeRuntimeSnapshot {
  if (!status.configured) return DISABLED_SNAPSHOT;

  switch (status.state) {
    case "ready":
      return {
        provider: "daytona",
        status: "connected",
        label: "Daytona Linux",
        detail:
          status.message ||
          `Cloud sandbox ready (auto-stop after ${status.autoStopMinutes ?? 15}m idle).`,
        sandboxId: status.sandboxId ?? null,
        previewUrl: status.previewUrl ?? null,
        previewPort: status.previewPort ?? null,
        autoStopMinutes: status.autoStopMinutes,
      };
    case "idle":
    case "stopped":
      return {
        provider: "daytona",
        status: "connected",
        label: "Daytona (On-Demand)",
        detail:
          status.message ||
          "Sandbox starts automatically on your first command or file sync.",
        sandboxId: status.sandboxId ?? null,
        previewUrl: null,
        previewPort: null,
        autoStopMinutes: status.autoStopMinutes,
      };
    case "provisioning":
    case "starting":
      return {
        provider: "daytona",
        status: "starting",
        label: "Daytona Starting",
        detail: status.message || "Starting Linux cloud sandbox…",
        sandboxId: status.sandboxId ?? null,
        previewUrl: null,
        previewPort: null,
        autoStopMinutes: status.autoStopMinutes,
      };
    case "terminated":
      return {
        provider: "daytona",
        status: "connected",
        label: "Daytona (On-Demand)",
        detail:
          "Previous sandbox stopped. A fresh Linux sandbox will start automatically on demand.",
        sandboxId: null,
        previewUrl: null,
        previewPort: null,
        autoStopMinutes: status.autoStopMinutes,
      };
    default:
      return {
        provider: "daytona",
        status: "error",
        label: "Daytona Error",
        detail: status.message || "Unable to reach Daytona runtime.",
        sandboxId: status.sandboxId ?? null,
        previewUrl: null,
        previewPort: null,
        error: status.message,
      };
  }
}

/**
 * Production Daytona IDE runtime adapter calling authenticated `/api/cloud/runtime`.
 */
export const daytonaIdeRuntimeAdapter: IdeRuntimeAdapter = {
  provider: "daytona",

  async getStatus(_userId, projectId) {
    try {
      const res = await fetch(
        `/api/cloud/runtime?projectId=${encodeURIComponent(projectId)}`,
        { method: "GET", credentials: "same-origin" },
      );
      if (!res.ok) {
        if (res.status === 503) return DISABLED_SNAPSHOT;
        const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        return {
          provider: "daytona",
          status: "error",
          label: "Daytona Unavailable",
          detail: data.error || data.message || `HTTP ${res.status}`,
          previewUrl: null,
          previewPort: null,
          error: data.error || data.message,
        };
      }
      const data = (await res.json()) as {
        status?: Parameters<typeof mapDaytonaStateToSnapshot>[0];
      };
      return mapDaytonaStateToSnapshot(data.status ?? {});
    } catch (err) {
      return {
        provider: "daytona",
        status: "disconnected",
        label: "Offline",
        detail: err instanceof Error ? err.message : "Network error",
        previewUrl: null,
        previewPort: null,
      };
    }
  },

  async execute(_userId, projectId, command, cwd, timeoutMs, options) {
    try {
      const res = await fetch("/api/cloud/runtime", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "exec",
          projectId,
          command,
          cwd,
          timeoutSeconds: timeoutMs
            ? Math.max(1, Math.min(300, Math.round(timeoutMs / 1000)))
            : 60,
          approved: options?.approved,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sandboxId?: string;
        error?: string;
        message?: string;
        result?: {
          exitCode: number;
          stdout: string;
          stderr: string;
          durationMs: number;
        };
      };
      if (!res.ok || !data.ok || !data.result) {
        return {
          ok: false,
          category: res.status === 503 ? "unconfigured" : "runtime_error",
          error: data.error || data.message || `HTTP ${res.status}`,
        };
      }
      return {
        ok: true,
        sandboxId: data.sandboxId,
        output: {
          exitCode: data.result.exitCode,
          stdout: data.result.stdout,
          stderr: data.result.stderr,
          durationMs: data.result.durationMs,
        },
      };
    } catch (err) {
      return {
        ok: false,
        category: "network",
        error: err instanceof Error ? err.message : "Failed to execute command.",
      };
    }
  },

  async syncFiles(projectId, files) {
    try {
      const res = await fetch("/api/cloud/runtime", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync_files", projectId, files }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        synced?: string[];
        skipped?: string[];
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          synced: [],
          skipped: [],
          error: data.error || data.message || `HTTP ${res.status}`,
        };
      }
      return {
        ok: true,
        synced: data.synced ?? [],
        skipped: data.skipped ?? [],
      };
    } catch (err) {
      return {
        ok: false,
        synced: [],
        skipped: [],
        error: err instanceof Error ? err.message : "File sync failed.",
      };
    }
  },

  async getPreviewUrl(projectId, port) {
    try {
      const res = await fetch("/api/cloud/runtime", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview_url", projectId, port }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        preview?: { url?: string };
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.ok || !data.preview?.url) {
        return {
          ok: false,
          error: data.error || data.message || "Preview URL unavailable.",
        };
      }
      return { ok: true, url: data.preview.url };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to fetch preview URL.",
      };
    }
  },

  async cancel() {
    return false;
  },

  async stop(projectId) {
    try {
      const res = await fetch("/api/cloud/runtime", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop", projectId }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async getLogs() {
    return "";
  },
};

/**
 * Browser-native Orivelo Linux (v86 WASM) adapter conforming to IdeRuntimeAdapter.
 * Lazily boots only when `execute()` or explicit Start is invoked.
 */
export function mapLinuxSnapshotToIdeSnapshot(
  snap: LinuxRuntimeSnapshot,
): IdeRuntimeSnapshot {
  const statusMap: Record<LinuxRuntimeSnapshot["state"], IdeRuntimeConnectionStatus> = {
    uninitialized: "disconnected",
    checking: "starting",
    "loading-assets": "starting",
    booting: "starting",
    ready: "connected",
    running: "connected",
    recovering: "starting",
    stopping: "disconnected",
    stopped: "disconnected",
    error: "error",
    unavailable: "unconfigured",
  };
  return {
    provider: "orivelo-linux",
    status: statusMap[snap.state],
    label:
      snap.state === "ready" || snap.state === "running"
        ? `Orivelo Linux (${snap.metrics.allocatedMemoryMb} MB)`
        : snap.state === "booting" || snap.state === "loading-assets"
          ? "Linux Booting…"
          : snap.state === "unavailable"
            ? "Linux Assets Missing"
            : snap.state === "error"
              ? "Linux Error"
              : "Orivelo Linux (Idle)",
    detail: snap.detail,
    sandboxId: snap.sessionKey,
    previewUrl: null,
    previewPort: null,
    error: snap.error ?? undefined,
  };
}

export const browserLinuxIdeRuntimeAdapter: IdeRuntimeAdapter = {
  provider: "orivelo-linux",

  async getStatus(userId, projectId) {
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    return mapLinuxSnapshotToIdeSnapshot(rt.getSnapshot());
  },

  async execute(userId, projectId, command, cwd, timeoutMs, options) {
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    const state = rt.getSnapshot().state;
    if (state !== "ready" && state !== "running") {
      const booted = await rt.start();
      if (!booted.ok) {
        return {
          ok: false,
          category: "unavailable",
          error: booted.error ?? "Orivelo Linux could not start.",
        };
      }
    }
    const res = await rt.exec(command, {
      cwd,
      timeoutMs,
      approved: options?.approved,
    });
    if (!res.ok) {
      return {
        ok: false,
        category: res.interrupted ? "interrupted" : "runtime_error",
        error: res.error ?? "Command failed.",
        output: {
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr,
          durationMs: res.durationMs,
        },
      };
    }
    return {
      ok: true,
      sandboxId: rt.sessionKey,
      output: {
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        durationMs: res.durationMs,
      },
    };
  },

  async syncFiles(projectId, files) {
    const rt = getOrCreateLinuxRuntime({ userId: "anon", projectId });
    return rt.syncFilesToGuest(files);
  },

  async getPreviewUrl() {
    return {
      ok: false,
      error: "Browser-native Linux preview networking is planned for Phase 2.",
    };
  },

  async cancel(userId, projectId) {
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    return rt.interrupt();
  },

  async stop(projectId) {
    const rt = getOrCreateLinuxRuntime({ userId: "anon", projectId });
    await rt.stop();
    return true;
  },

  async getLogs() {
    return "";
  },
};

/**
 * Fallback local-only adapter preserved for offline tests & callers.
 */
export const localIdeRuntimeAdapter: IdeRuntimeAdapter = {
  provider: "local-disabled",
  async getStatus() {
    return DISABLED_SNAPSHOT;
  },
  async execute() {
    return {
      ok: false,
      category: "disabled",
      error:
        "DAYTONA_API_KEY is not configured. Switch to the quickjs tab to run scripts locally in your browser.",
    };
  },
  async syncFiles() {
    return { ok: false, synced: [], skipped: [], error: "Local mode only." };
  },
  async getPreviewUrl() {
    return { ok: false, error: "Local mode only." };
  },
  async cancel() {
    return false;
  },
  async stop() {
    return false;
  },
  async getLogs() {
    return "";
  },
};
