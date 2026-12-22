/**
 * Orivelo Execution Runtime — Isolation Contract
 *
 * Untrusted user/generated code MUST NEVER execute inside Cloudflare Workers
 * or Supabase. This module defines the strict contract for a future isolated
 * execution sandbox (e.g., ephemeral microVM or container service with
 * explicit user approval and free-tier quotas).
 */

export interface ExecutionLimits {
  maxCpuSeconds: number;
  maxMemoryMb: number;
  maxDiskMb: number;
  maxTimeoutMs: number;
  networkPolicy: "none" | "allowlist";
  maxOutputBytes: number;
}

export const DEFAULT_EXECUTION_LIMITS: ExecutionLimits = {
  maxCpuSeconds: 10,
  maxMemoryMb: 256,
  maxDiskMb: 128,
  maxTimeoutMs: 30_000,
  networkPolicy: "none",
  maxOutputBytes: 65_536,
};

export type ExecutionStage =
  | "analyzing"
  | "reading"
  | "editing"
  | "command"
  | "installing"
  | "testing"
  | "debugging"
  | "building"
  | "verifying";

export interface ExecutionEvent {
  id: string;
  stage: ExecutionStage;
  timestamp: number;
  label: string;
  detail?: string;
  status: "running" | "done" | "failed" | "cancelled";
}

export interface ExecutionResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
}

export interface ExecutionRuntimeStatus {
  available: boolean;
  reason: string;
  limits: ExecutionLimits;
  capabilities: {
    id: string;
    label: string;
    supported: boolean;
  }[];
}

/**
 * Honest runtime capability status for the current Cloudflare Workers +
 * Supabase production deployment. No fake shell or simulated runner exists.
 */
export function getExecutionRuntimeStatus(): ExecutionRuntimeStatus {
  return {
    available: false,
    reason:
      "No isolated execution sandbox is attached to this deployment. Cloudflare Workers and Supabase are application infrastructure and must not run untrusted code.",
    limits: DEFAULT_EXECUTION_LIMITS,
    capabilities: [
      { id: "terminal", label: "Terminal commands", supported: false },
      { id: "python", label: "Python execution", supported: false },
      { id: "node", label: "Node.js / TypeScript execution", supported: false },
      { id: "install", label: "Package installation", supported: false },
      { id: "build", label: "Application builds", supported: false },
      { id: "tests", label: "Automated test execution", supported: false },
      { id: "preview", label: "Live server previews", supported: false },
    ],
  };
}
