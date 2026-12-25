/**
 * Orivelo AI — IDE Runtime Interface (Local-First)
 *
 * Clean, provider-agnostic contract bridging the IDE terminal & status bar.
 * Remote cloud shell execution is disabled in this build (no external runtime
 * provider). Browser-local editing and QuickJS script execution remain active.
 *
 * STRICT RULE: Never simulates command execution, builds, or tests.
 */

export type IdeRuntimeProviderId = "local-disabled";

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
  previewUrl: string | null;
  previewPort: number | null;
  error?: string;
}

export interface IdeCommandResult {
  ok: boolean;
  output?: IdeRuntimeExecutionOutput;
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

const DISABLED_SNAPSHOT: IdeRuntimeSnapshot = {
  provider: "local-disabled",
  status: "unconfigured",
  label: "Local Mode",
  detail:
    "Cloud shell execution is disabled. File editing, live preview, and QuickJS (Local) remain available.",
  previewUrl: null,
  previewPort: null,
};

/**
 * Honest local-only runtime adapter: never fakes remote shell execution.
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
        "Cloud shell execution is disabled. Switch to the quickjs tab to run scripts locally in your browser.",
    };
  },

  async cancel() {
    return false;
  },

  async getLogs() {
    return "";
  },
};
