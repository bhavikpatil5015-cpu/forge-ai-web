/**
 * Orivelo AI — Phase 5 Cline Runtime Adapter & Unified Orchestration Layer
 *
 * Compatible with the official @cline/agents@0.2.3 (Apache-2.0) runtime contract
 * without bundling @cline/llms (14.56 MB unpacked, includes @aws-sdk/credential-providers,
 * Bedrock, Vertex, and SAP providers) into Cloudflare Workers Free or the browser.
 *
 * Attribution: API event & tool patterns follow Cline SDK (https://github.com/cline/cline, Apache-2.0).
 *
 * Enforces:
 * - Single active orchestration engine per task (no nested agent loops).
 * - Duplicate tool-call detection and bounded iteration limits.
 * - Project-scoped file access, path traversal prevention, sensitive-file protection.
 * - Honest runtime availability reporting (never fakes a connected SDK state).
 */

import { isSensitivePath } from "../dev-tools.ts";
import { normalizePath } from "../dev-workspace.ts";

export const CLINE_TARGET_SDK_VERSION = "0.2.3";
export const CLINE_LICENSE = "Apache-2.0";

/**
 * Verified npm tarball inspection of @cline/agents@0.2.3 (Phase 5.2 audit).
 * - Actual dist/index.js is 170,018 bytes raw / 47,465 bytes gzipped (~46.4 KB).
 * - Ships a "browser" export with zero node:fs and zero @aws-sdk references.
 * - Imports only 2 external packages: `nanoid` and 3 functions from `@cline/llms`
 *   (`classifyProviderError`, `createGateway`, `isRetryableProviderError`).
 * - Installing `@cline/agents` directly pulls `@cline/llms` (14.56 MB unpacked)
 *   unless aliased to a lightweight OpenRouter shim. Not installed in package.json yet.
 */
export const CLINE_BUNDLE_AUDIT = {
  package: "@cline/agents",
  version: CLINE_TARGET_SDK_VERSION,
  rawBytes: 170_018,
  gzipBytes: 47_465,
  hasBrowserExport: true,
  hasNodeFs: false,
  hasAwsSdk: false,
  externalImports: ["nanoid", "@cline/llms"],
  llmsSymbolsUsed: [
    "classifyProviderError",
    "createGateway",
    "isRetryableProviderError",
  ],
  llmsUnpackedBytes: 14_558_125,
} as const;

export type AgentEngineId = "orivelo" | "cline";

export type ClineEventType =
  | "status"
  | "assistant-text-delta"
  | "tool-call"
  | "tool-result"
  | "approval-required"
  | "error"
  | "done";

export interface ClineAgentEvent {
  type: ClineEventType;
  timestamp: number;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  args?: Record<string, unknown>;
  result?: unknown;
  status?: string;
  error?: string;
}

export interface ClineToolDefinition {
  name: string;
  description: string;
  requiresApproval: boolean;
  maxOutputBytes: number;
  validateArgs: (args: Record<string, unknown>) => { ok: true } | { ok: false; error: string };
}

export interface AgentEngineSelection {
  requested: AgentEngineId;
  active: AgentEngineId;
  fallbackUsed: boolean;
  status: "active" | "disabled" | "unavailable";
  sdkVersion: string | null;
  reason: string;
}

/**
 * Determine the single active orchestration engine for a task.
 * Never activates nested engines or fabricates a connected Cline runtime.
 */
export function selectActiveAgentEngine(options: {
  clineEnabled: boolean;
  clineRuntimeReady: boolean;
}): AgentEngineSelection {
  if (!options.clineEnabled) {
    return {
      requested: "orivelo",
      active: "orivelo",
      fallbackUsed: false,
      status: "disabled",
      sdkVersion: null,
      reason: "Cline runtime is disabled. Using Orivelo native Agent engine.",
    };
  }
  if (!options.clineRuntimeReady) {
    return {
      requested: "cline",
      active: "orivelo",
      fallbackUsed: true,
      status: "unavailable",
      sdkVersion: null,
      reason: `@cline/agents ${CLINE_TARGET_SDK_VERSION} is not bundled in Cloudflare Workers (dependency @cline/llms is 14.56 MB unpacked). Using Orivelo native Agent engine fallback.`,
    };
  }
  return {
    requested: "cline",
    active: "cline",
    fallbackUsed: false,
    status: "active",
    sdkVersion: CLINE_TARGET_SDK_VERSION,
    reason: `Cline SDK ${CLINE_TARGET_SDK_VERSION} active.`,
  };
}

/**
 * Guard against duplicate tool calls and runaway loop iterations.
 */
export class ToolLoopGuard {
  private seen = new Set<string>();
  private count = 0;
  readonly maxIterations: number;

  constructor(maxIterations = 8) {
    this.maxIterations = Math.max(1, Math.min(20, maxIterations));
  }

  check(toolName: string, args: Record<string, unknown>): {
    allow: boolean;
    reason?: string;
  } {
    this.count++;
    if (this.count > this.maxIterations) {
      return {
        allow: false,
        reason: `Bounded iteration limit (${this.maxIterations}) reached.`,
      };
    }
    const fingerprint = `${toolName}:${JSON.stringify(args)}`;
    if (this.seen.has(fingerprint)) {
      return {
        allow: false,
        reason: `Duplicate tool call prevented: ${toolName}`,
      };
    }
    this.seen.add(fingerprint);
    return { allow: true };
  }

  reset() {
    this.seen.clear();
    this.count = 0;
  }
}

function validateSafePathArg(args: Record<string, unknown>) {
  if (typeof args.path !== "string" || !args.path.trim()) {
    return { ok: false as const, error: "A valid relative file path is required." };
  }
  const clean = normalizePath(args.path);
  if (!clean || clean !== args.path.trim()) {
    return { ok: false as const, error: `Invalid or unsafe path: ${args.path}` };
  }
  if (isSensitivePath(clean)) {
    return { ok: false as const, error: `Access denied to sensitive path: ${clean}` };
  }
  return { ok: true as const };
}

/**
 * Typed Cline-compatible registry wrapping existing Orivelo capabilities.
 * Shell execution, Python, Node host access, and unapproved MCP remain excluded.
 */
export function createOriveloToolRegistry(): readonly ClineToolDefinition[] {
  return [
    {
      name: "read_file",
      description: "Read a file inside the active Code Studio project.",
      requiresApproval: false,
      maxOutputBytes: 65_536,
      validateArgs: validateSafePathArg,
    },
    {
      name: "create_file",
      description: "Create a new file inside the active Code Studio project.",
      requiresApproval: true,
      maxOutputBytes: 16_384,
      validateArgs: (args) => {
        const p = validateSafePathArg(args);
        if (!p.ok) return p;
        return typeof args.content === "string"
          ? { ok: true }
          : { ok: false, error: "String content is required." };
      },
    },
    {
      name: "patch_file",
      description: "Apply a targeted search-and-replace patch to an existing Studio file.",
      requiresApproval: true,
      maxOutputBytes: 16_384,
      validateArgs: (args) => {
        const p = validateSafePathArg(args);
        if (!p.ok) return p;
        return typeof args.before === "string" && typeof args.content === "string"
          ? { ok: true }
          : { ok: false, error: "Both before and content strings are required." };
      },
    },
    {
      name: "search_code",
      description: "Search indexed CodeGraph symbols and files with PPR ranking.",
      requiresApproval: false,
      maxOutputBytes: 32_768,
      validateArgs: (args) =>
        typeof args.query === "string" && args.query.trim().length > 0
          ? { ok: true }
          : { ok: false, error: "Search query is required." },
    },
    {
      name: "get_relevant_context",
      description: "Retrieve token-budgeted excerpts via Orivelo Intelligent Context Engine.",
      requiresApproval: false,
      maxOutputBytes: 16_384,
      validateArgs: (args) =>
        typeof args.query === "string" && args.query.trim().length > 0
          ? { ok: true }
          : { ok: false, error: "Context query is required." },
    },
    {
      name: "detect_cycles",
      description: "Detect circular imports across the active CodeGraph project.",
      requiresApproval: false,
      maxOutputBytes: 16_384,
      validateArgs: () => ({ ok: true }),
    },
    {
      name: "git_status",
      description: "Inspect uncommitted changes in the isolated local Git store.",
      requiresApproval: false,
      maxOutputBytes: 16_384,
      validateArgs: () => ({ ok: true }),
    },
    {
      name: "run_script",
      description: "Run standalone synchronous JS/TS in isolated QuickJS WASM worker.",
      requiresApproval: true,
      maxOutputBytes: 65_536,
      validateArgs: validateSafePathArg,
    },
  ];
}

export function clinePreferenceKey(userId: string) {
  return `forge:${userId}:integration:cline`;
}

export function readClineEnabled(userId: string): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(clinePreferenceKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function writeClineEnabled(userId: string, enabled: boolean) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(clinePreferenceKey(userId), enabled ? "1" : "0");
  } catch {
    /* Ignore storage quota errors */
  }
}

export function truncateToolOutput(text: string, maxBytes: number): {
  output: string;
  truncated: boolean;
} {
  const enc = new TextEncoder();
  const buf = enc.encode(text);
  if (buf.length <= maxBytes) return { output: text, truncated: false };
  const slice = new TextDecoder("utf-8", { fatal: false }).decode(
    buf.slice(0, Math.max(0, maxBytes - 24)),
  );
  return { output: `${slice}\n…[output truncated]`, truncated: true };
}

/**
 * Validate, guard against loops/duplicates, and dispatch a single tool call
 * through an injected executor (e.g., Orivelo's registry invoke()).
 */
export async function executeGuardedToolCall(
  toolName: string,
  args: Record<string, unknown>,
  options: {
    guard: ToolLoopGuard;
    registry?: readonly ClineToolDefinition[];
    approved?: boolean;
    emit?: (event: ClineAgentEvent) => void;
    run: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  },
): Promise<{ ok: true; result: unknown; truncated: boolean } | { ok: false; error: string }> {
  const registry = options.registry ?? createOriveloToolRegistry();
  const def = registry.find((t) => t.name === toolName);
  if (!def) {
    return { ok: false, error: `Unknown or disallowed tool: ${toolName}` };
  }
  const guardCheck = options.guard.check(toolName, args);
  if (!guardCheck.allow) {
    return { ok: false, error: guardCheck.reason ?? "Tool call blocked by loop guard." };
  }
  const valid = def.validateArgs(args);
  if (!valid.ok) {
    return { ok: false, error: valid.error };
  }
  if (def.requiresApproval && !options.approved) {
    options.emit?.({
      type: "approval-required",
      timestamp: Date.now(),
      toolName,
      args,
    });
    return { ok: false, error: `Explicit approval required for ${toolName}.` };
  }

  options.emit?.({
    type: "tool-call",
    timestamp: Date.now(),
    toolName,
    args,
  });

  try {
    const rawResult = await options.run(toolName, args);
    const serialized =
      typeof rawResult === "string" ? rawResult : JSON.stringify(rawResult);
    const { output, truncated } = truncateToolOutput(serialized, def.maxOutputBytes);
    const finalResult =
      truncated || typeof rawResult === "string" ? output : rawResult;
    options.emit?.({
      type: "tool-result",
      timestamp: Date.now(),
      toolName,
      result: finalResult,
    });
    return { ok: true, result: finalResult, truncated };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    options.emit?.({
      type: "error",
      timestamp: Date.now(),
      toolName,
      error: msg,
    });
    return { ok: false, error: msg };
  }
}
