/**
 * Orivelo AI — IDE Runtime Adapter (Browser-Native Orivelo Linux + Local Fallback)
 *
 * Bridges the IDE terminal, file sync, dependency install, tests, and preview
 * status bar directly to the browser-native Orivelo Linux Engine (v86 WASM +
 * Alpine 3.25.1 + OPFS/IDB chunked persistence).
 *
 * STRICT RULE: Never simulates command execution, builds, or tests.
 */

import { getOrCreateLinuxRuntime } from "../linux-engine/runtime.ts";
import type { LinuxRuntimeSnapshot } from "../linux-engine/types.ts";

export type IdeRuntimeProviderId = "orivelo-linux" | "local-disabled";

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
    userId?: string,
  ): Promise<{ ok: boolean; synced: string[]; skipped: string[]; error?: string }>;
  getPreviewUrl(
    projectId: string,
    port: number,
  ): Promise<{ ok: boolean; url?: string; error?: string }>;
  cancel(userId: string, projectId: string, pid: number): Promise<boolean>;
  stop(projectId: string, userId?: string): Promise<boolean>;
  getLogs(userId: string, projectId: string, tailLines?: number): Promise<string>;
}

const DISABLED_SNAPSHOT: IdeRuntimeSnapshot = {
  provider: "local-disabled",
  status: "unconfigured",
  label: "Local Mode",
  detail:
    "Orivelo Linux Engine is not running. Start the Linux terminal or use QuickJS (Local).",
  sandboxId: null,
  previewUrl: null,
  previewPort: null,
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

  async syncFiles(projectId, files, userId) {
    if (!userId) {
      return { ok: false, synced: [], skipped: [], error: "Account required for Linux file sync." };
    }
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    return rt.syncFilesToGuest(files);
  },

  async getPreviewUrl() {
    return {
      ok: false,
      error: "Use the IDE live preview panel to render synced project files locally.",
    };
  },

  async cancel(userId, projectId) {
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    return rt.interrupt();
  },

  async stop(projectId, userId) {
    if (!userId) return false;
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    await rt.stop();
    return true;
  },

  async getLogs() {
    return "";
  },
};

export const defaultIdeRuntimeAdapter: IdeRuntimeAdapter =
  browserLinuxIdeRuntimeAdapter;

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
        "Orivelo Linux Engine is unavailable. Switch to the quickjs tab to run scripts locally in your browser.",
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
