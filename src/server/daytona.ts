/**
 * Orivelo AI — Daytona Cloud Linux Runtime Client (Cloudflare Workers Native)
 *
 * Pure Web `fetch` implementation against Daytona's official REST API
 * (`https://app.daytona.io/api`) and per-sandbox Toolbox API.
 *
 * Why pure REST over `@daytona/sdk`:
 * - Zero Node.js-only dependencies (no S3 SDK, sockets, or telemetry bloat).
 * - 100% compatible with Cloudflare Workers (`nodejs_compat` + `fetch`).
 * - Tiny bundle footprint with strict timeouts, AbortSignal support, and
 *   guaranteed secret redaction.
 *
 * Server-side ONLY: reads `DAYTONA_API_KEY` from Cloudflare Secrets /
 * server environment. Never import this module into Client Components.
 */

import { isSensitivePath } from "../lib/dev-tools.ts";
import { normalizePath } from "../lib/dev-workspace.ts";
import { redactRuntimeSecrets } from "../lib/engine/unified-runtime.ts";

export const DEFAULT_DAYTONA_API_URL = "https://app.daytona.io/api";
export const DEFAULT_DAYTONA_TOOLBOX_PROXY_URL =
  "https://proxy.app.daytona.io/toolbox";
export const DEFAULT_DAYTONA_WORKSPACE_ROOT = "/home/daytona/workspace";

export interface DaytonaConfig {
  apiKey: string;
  apiUrl: string;
  toolboxProxyUrl: string;
  defaultLanguage: string;
  defaultImage?: string;
  snapshot?: string;
  cpu: number;
  memoryGb: number;
  diskGb: number;
  autoStopMinutes: number;
  autoArchiveMinutes: number;
  autoDeleteMinutes: number;
  dailyLimitSeconds: number;
  monthlyLimitSeconds: number;
  maxGlobalSandboxes: number;
  maxPerUserSandboxes: number;
  requestTimeoutMs: number;
}

export type DaytonaSandboxState =
  | "creating"
  | "starting"
  | "started"
  | "stopping"
  | "stopped"
  | "archiving"
  | "archived"
  | "deleting"
  | "deleted"
  | "error"
  | "unknown";

export interface DaytonaSandbox {
  id: string;
  name?: string;
  state: DaytonaSandboxState;
  cpu?: number;
  memory?: number;
  disk?: number;
  autoStopInterval?: number;
  autoArchiveInterval?: number;
  autoDeleteInterval?: number;
  toolboxProxyUrl?: string;
  public?: boolean;
  labels?: Record<string, string>;
  errorReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface DaytonaExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  result: string;
  durationMs: number;
  command: string;
}

export interface DaytonaFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modTime?: string;
}

export interface DaytonaPreviewLink {
  url: string;
  port: number;
  signed: boolean;
  expiresAt?: string;
}

export class DaytonaError extends Error {
  status: number;
  category:
    | "unconfigured"
    | "auth"
    | "rate_limit"
    | "not_found"
    | "timeout"
    | "invalid_input"
    | "security"
    | "upstream"
    | "network";
  retryable: boolean;
  endpoint?: string;
  responseBody?: string;

  constructor(
    message: string,
    status = 502,
    category: DaytonaError["category"] = "upstream",
    retryable = false,
    meta?: { endpoint?: string; responseBody?: string },
  ) {
    super(redactDaytonaSecrets(message));
    this.name = "DaytonaError";
    this.status = status;
    this.category = category;
    this.retryable = retryable;
    if (meta?.endpoint) this.endpoint = redactDaytonaSecrets(meta.endpoint);
    if (meta?.responseBody) {
      this.responseBody = redactDaytonaSecrets(meta.responseBody).slice(0, 500);
    }
  }
}

function clampInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Redacts any Daytona API keys, bearer tokens, or preview tokens from strings.
 */
export function redactDaytonaSecrets(text: string): string {
  if (!text) return "";
  const apiKey = process.env.DAYTONA_API_KEY?.trim();
  let safe = redactRuntimeSecrets(text);
  if (apiKey && apiKey.length >= 6) {
    safe = safe.split(apiKey).join("[REDACTED_DAYTONA_KEY]");
  }
  return safe
    .replace(/\bdtn_[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_DAYTONA_KEY]")
    .replace(
      /(x-daytona-preview-token\s*[:=]\s*)[^\s"';,]+/gi,
      "$1[REDACTED]",
    );
}

/**
 * True only when a non-empty `DAYTONA_API_KEY` server secret is configured.
 */
export function isDaytonaConfigured(): boolean {
  return Boolean(process.env.DAYTONA_API_KEY?.trim());
}

/**
 * Reads bounded, safe Daytona configuration from server environment /
 * Cloudflare Secrets.
 */
export function getDaytonaConfig(overrides?: Partial<DaytonaConfig>): DaytonaConfig {
  const apiKey = overrides?.apiKey ?? process.env.DAYTONA_API_KEY?.trim() ?? "";
  const apiUrl = stripTrailingSlash(
    overrides?.apiUrl ??
      process.env.DAYTONA_API_URL?.trim() ??
      DEFAULT_DAYTONA_API_URL,
  );
  const toolboxProxyUrl = stripTrailingSlash(
    overrides?.toolboxProxyUrl ??
      process.env.DAYTONA_TOOLBOX_PROXY_URL?.trim() ??
      DEFAULT_DAYTONA_TOOLBOX_PROXY_URL,
  );

  return {
    apiKey,
    apiUrl,
    toolboxProxyUrl,
    defaultLanguage: overrides?.defaultLanguage ?? "typescript",
    defaultImage: overrides?.defaultImage ?? (process.env.DAYTONA_IMAGE?.trim() || undefined),
    snapshot: overrides?.snapshot ?? (process.env.DAYTONA_SNAPSHOT?.trim() || undefined),
    cpu: overrides?.cpu ?? clampInt(process.env.DAYTONA_MAX_CPU, 1, 1, 4),
    memoryGb: overrides?.memoryGb ?? clampInt(process.env.DAYTONA_MAX_MEMORY_GB, 2, 1, 8),
    diskGb: overrides?.diskGb ?? clampInt(process.env.DAYTONA_MAX_DISK_GB, 10, 1, 20),
    autoStopMinutes:
      overrides?.autoStopMinutes ??
      clampInt(process.env.DAYTONA_AUTO_STOP_MINUTES, 15, 1, 120),
    autoArchiveMinutes:
      overrides?.autoArchiveMinutes ??
      clampInt(process.env.DAYTONA_AUTO_ARCHIVE_MINUTES, 60, 5, 10080),
    autoDeleteMinutes:
      overrides?.autoDeleteMinutes ??
      clampInt(process.env.DAYTONA_AUTO_DELETE_MINUTES, 1440, 10, 43200),
    dailyLimitSeconds:
      overrides?.dailyLimitSeconds ??
      clampInt(process.env.DAYTONA_DAILY_COMPUTE_LIMIT_SECONDS, 3600, 60, 86400),
    monthlyLimitSeconds:
      overrides?.monthlyLimitSeconds ??
      clampInt(process.env.DAYTONA_MONTHLY_COMPUTE_LIMIT_SECONDS, 18000, 300, 360000),
    maxGlobalSandboxes:
      overrides?.maxGlobalSandboxes ??
      clampInt(process.env.DAYTONA_MAX_GLOBAL_SANDBOXES, 10, 1, 50),
    maxPerUserSandboxes:
      overrides?.maxPerUserSandboxes ??
      clampInt(process.env.DAYTONA_MAX_USER_SANDBOXES, 1, 1, 5),
    requestTimeoutMs: overrides?.requestTimeoutMs ?? 30_000,
  };
}

/**
 * Validates that a hostname belongs to Daytona's official proxy domains.
 */
export function isValidDaytonaDomain(host: string): boolean {
  if (!host || host.length > 253) return false;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.daytona\.(io|work|works)$/i.test(host.trim());
}

/**
 * Validates that a preview URL is strictly HTTPS and hosted on a Daytona domain.
 */
export function isValidDaytonaPreviewUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    return isValidDaytonaDomain(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Ensures any file path written to or read from the sandbox workspace stays
 * cleanly inside `workspaceRoot` with zero traversal or secret-file writes.
 */
export function resolveSafeWorkspacePath(
  relativePath: string,
  workspaceRoot = DEFAULT_DAYTONA_WORKSPACE_ROOT,
): string {
  const clean = normalizePath(relativePath);
  if (!clean || clean.includes("..") || clean.startsWith("/") || isSensitivePath(clean)) {
    throw new DaytonaError(
      `Blocked unsafe or sensitive sandbox path: "${relativePath}".`,
      400,
      "security",
      false,
    );
  }
  return `${stripTrailingSlash(workspaceRoot)}/${clean}`;
}

export function safeShellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function normalizeSandboxState(raw?: string): DaytonaSandboxState {
  const s = (raw ?? "").trim().toLowerCase();
  switch (s) {
    case "creating":
    case "pending":
    case "pending_build":
    case "building_snapshot":
      return "creating";
    case "starting":
    case "resuming":
    case "restoring":
    case "pulling_snapshot":
      return "starting";
    case "started":
    case "running":
    case "ready":
      return "started";
    case "stopping":
      return "stopping";
    case "stopped":
    case "paused":
      return "stopped";
    case "archiving":
      return "archiving";
    case "archived":
      return "archived";
    case "deleting":
    case "destroying":
      return "deleting";
    case "deleted":
    case "destroyed":
      return "deleted";
    case "error":
    case "failed":
    case "build_failed":
      return "error";
    default:
      return "unknown";
  }
}

function mapSandbox(raw: Record<string, unknown>): DaytonaSandbox {
  return {
    id: String(raw.id ?? ""),
    name: typeof raw.name === "string" ? raw.name : undefined,
    state: normalizeSandboxState(
      typeof raw.state === "string" ? raw.state : undefined,
    ),
    cpu: typeof raw.cpu === "number" ? raw.cpu : undefined,
    memory: typeof raw.memory === "number" ? raw.memory : undefined,
    disk: typeof raw.disk === "number" ? raw.disk : undefined,
    autoStopInterval:
      typeof raw.autoStopInterval === "number" ? raw.autoStopInterval : undefined,
    autoArchiveInterval:
      typeof raw.autoArchiveInterval === "number"
        ? raw.autoArchiveInterval
        : undefined,
    autoDeleteInterval:
      typeof raw.autoDeleteInterval === "number"
        ? raw.autoDeleteInterval
        : undefined,
    toolboxProxyUrl:
      typeof raw.toolboxProxyUrl === "string"
        ? raw.toolboxProxyUrl
        : typeof raw.toolbox_proxy_url === "string"
          ? raw.toolbox_proxy_url
          : undefined,
    public: typeof raw.public === "boolean" ? raw.public : undefined,
    labels:
      raw.labels && typeof raw.labels === "object"
        ? (raw.labels as Record<string, string>)
        : undefined,
    errorReason:
      typeof raw.errorReason === "string"
        ? redactDaytonaSecrets(raw.errorReason)
        : undefined,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : undefined,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

function classifyHttpStatus(status: number): {
  category: DaytonaError["category"];
  retryable: boolean;
} {
  if (status === 401 || status === 403) {
    return { category: "auth", retryable: false };
  }
  if (status === 404) {
    return { category: "not_found", retryable: false };
  }
  if (status === 408 || status === 504) {
    return { category: "timeout", retryable: true };
  }
  if (status === 429) {
    return { category: "rate_limit", retryable: true };
  }
  if (status >= 500) {
    return { category: "upstream", retryable: true };
  }
  return { category: "invalid_input", retryable: false };
}

/**
 * Pure Web `fetch` Daytona REST + Toolbox client.
 * Accepts an injectable `fetchImpl` for deterministic unit testing.
 */
export interface CreateSandboxOptions {
  name?: string;
  language?: string;
  snapshot?: string;
  image?: string;
  labels?: Record<string, string>;
  envVars?: Record<string, string>;
  cpu?: number;
  memoryGb?: number;
  diskGb?: number;
  autoStopMinutes?: number;
  autoArchiveMinutes?: number;
  autoDeleteMinutes?: number;
  public?: boolean;
}

/**
 * Builds a Daytona REST API `POST /sandbox` payload conforming to Daytona's
 * resource rules:
 * - Snapshot-based creation (explicit `snapshot` OR default snapshot when no
 *   custom `image` is supplied) MUST omit `cpu`, `memory`, `disk`, and
 *   `resources` to avoid HTTP 400 "Cannot specify Sandbox resources when using a snapshot".
 * - Custom image creation (`image` provided without `snapshot`) includes
 *   credit-capped `cpu`, `memory`, and `disk`.
 */
export function buildCreateSandboxPayload(
  config: DaytonaConfig,
  options: CreateSandboxOptions = {},
): Record<string, unknown> {
  const snapshot = options.snapshot?.trim() || config.snapshot;
  const image = !snapshot ? (options.image?.trim() || config.defaultImage) : undefined;

  const payload: Record<string, unknown> = {
    language: options.language ?? config.defaultLanguage,
    autoStopInterval: options.autoStopMinutes ?? config.autoStopMinutes,
    autoArchiveInterval:
      options.autoArchiveMinutes ?? config.autoArchiveMinutes,
    autoDeleteInterval:
      options.autoDeleteMinutes ?? config.autoDeleteMinutes,
    public: Boolean(options.public),
  };

  if (options.name) payload.name = options.name.slice(0, 80);
  if (options.labels) payload.labels = options.labels;
  if (options.envVars) payload.env = options.envVars;

  if (snapshot) {
    payload.snapshot = snapshot;
  } else if (image) {
    payload.image = image;
    payload.cpu = Math.min(options.cpu ?? config.cpu, config.cpu);
    payload.memory = Math.min(options.memoryGb ?? config.memoryGb, config.memoryGb);
    payload.disk = Math.min(options.diskGb ?? config.diskGb, config.diskGb);
  }

  return payload;
}

function formatSafeEndpoint(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split("?")[0] ?? rawUrl;
  }
}

function summarizeErrorDetail(rawText: string, statusText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return statusText || "Request failed";
  // Avoid dumping raw HTML error pages into user-facing messages.
  if (/^<!doctype html|^<html/i.test(trimmed)) {
    return statusText || "Upstream HTML error response";
  }
  try {
    const json = JSON.parse(trimmed) as {
      message?: string | string[];
      error?: string;
      detail?: string;
    };
    const msg = Array.isArray(json.message)
      ? json.message.join("; ")
      : json.message ?? json.error ?? json.detail;
    if (typeof msg === "string" && msg.trim()) {
      return msg.trim().slice(0, 280);
    }
  } catch {
    // Keep sanitized text slice.
  }
  return trimmed.replace(/\s+/g, " ").slice(0, 280);
}

export class DaytonaClient {
  private readonly config: DaytonaConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly toolboxUrlCache = new Map<string, string>();
  private readonly workspaceRootCache = new Map<string, string>();

  constructor(
    config?: Partial<DaytonaConfig>,
    fetchImpl: typeof fetch = globalThis.fetch,
  ) {
    this.config = getDaytonaConfig(config);
    this.fetchImpl = fetchImpl;
  }

  getConfig(): Omit<DaytonaConfig, "apiKey"> & { configured: boolean } {
    const { apiKey, ...rest } = this.config;
    return { ...rest, configured: Boolean(apiKey) };
  }

  private assertConfigured(): void {
    if (!this.config.apiKey) {
      throw new DaytonaError(
        "Daytona runtime is not configured. Add DAYTONA_API_KEY to Cloudflare Secrets to enable cloud Linux sandboxes.",
        503,
        "unconfigured",
        false,
      );
    }
  }

  private async request(
    url: string,
    init: RequestInit & { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<Response> {
    this.assertConfigured();
    const { timeoutMs, signal: externalSignal, headers, ...rest } = init;
    const timeout = AbortSignal.timeout(timeoutMs ?? this.config.requestTimeoutMs);
    const signal = externalSignal ? AbortSignal.any([externalSignal, timeout]) : timeout;

    const mergedHeaders = new Headers(headers);
    if (!mergedHeaders.has("Authorization")) {
      mergedHeaders.set("Authorization", `Bearer ${this.config.apiKey}`);
    }
    if (!mergedHeaders.has("Accept")) {
      mergedHeaders.set("Accept", "application/json");
    }

    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...rest, headers: mergedHeaders, signal });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|abort/i.test(msg);
      throw new DaytonaError(
        isTimeout
          ? "Daytona API request timed out."
          : `Unable to reach Daytona API: ${msg}`,
        isTimeout ? 504 : 502,
        isTimeout ? "timeout" : "network",
        true,
      );
    }

    if (!res.ok) {
      const rawText = await res.text().catch(() => "");
      const { category, retryable } = classifyHttpStatus(res.status);
      const endpoint = formatSafeEndpoint(url);
      const safeBody = redactDaytonaSecrets(rawText).slice(0, 500);
      const detail = summarizeErrorDetail(safeBody, res.statusText);
      console.error("[orivelo:daytona] http_error", {
        method: rest.method ?? "GET",
        endpoint,
        status: res.status,
        detail,
      });
      throw new DaytonaError(
        `Daytona HTTP ${res.status} (${detail})`,
        res.status,
        category,
        retryable,
        { endpoint, responseBody: safeBody },
      );
    }

    return res;
  }

  private async requestJson<T>(
    url: string,
    init: RequestInit & { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<T> {
    const res = await this.request(url, init);
    const text = await res.text();
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  }

  /**
   * Creates a new Daytona sandbox with strict resource limits and automatic
   * idle shutdown / archive / delete lifecycle policies for credit protection.
   */
  async createSandbox(
    options: CreateSandboxOptions = {},
    signal?: AbortSignal,
  ): Promise<DaytonaSandbox> {
    const payload = buildCreateSandboxPayload(this.config, options);

    const raw = await this.requestJson<Record<string, unknown>>(
      `${this.config.apiUrl}/sandbox`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal,
        timeoutMs: 60_000,
      },
    );
    const sandbox = mapSandbox(raw);
    if (sandbox.toolboxProxyUrl) {
      this.toolboxUrlCache.set(
        sandbox.id,
        this.normalizeToolboxUrl(sandbox.toolboxProxyUrl, sandbox.id),
      );
    }
    return sandbox;
  }

  async getSandbox(sandboxId: string, signal?: AbortSignal): Promise<DaytonaSandbox> {
    const raw = await this.requestJson<Record<string, unknown>>(
      `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}`,
      { method: "GET", signal },
    );
    const sandbox = mapSandbox(raw);
    if (sandbox.toolboxProxyUrl) {
      this.toolboxUrlCache.set(
        sandbox.id,
        this.normalizeToolboxUrl(sandbox.toolboxProxyUrl, sandbox.id),
      );
    }
    return sandbox;
  }

  async listSandboxes(
    labels?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<DaytonaSandbox[]> {
    const params = new URLSearchParams();
    if (labels && Object.keys(labels).length > 0) {
      params.set("labels", JSON.stringify(labels));
    }
    const qs = params.toString();
    const raw = await this.requestJson<unknown>(
      `${this.config.apiUrl}/sandbox${qs ? `?${qs}` : ""}`,
      { method: "GET", signal },
    );
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];
    return list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map(mapSandbox);
  }

  async startSandbox(sandboxId: string, signal?: AbortSignal): Promise<void> {
    await this.request(
      `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}/start`,
      { method: "POST", signal, timeoutMs: 45_000 },
    );
  }

  async stopSandbox(sandboxId: string, signal?: AbortSignal): Promise<void> {
    await this.request(
      `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}/stop`,
      { method: "POST", signal, timeoutMs: 30_000 },
    );
  }

  async archiveSandbox(sandboxId: string, signal?: AbortSignal): Promise<void> {
    await this.request(
      `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}/archive`,
      { method: "POST", signal, timeoutMs: 30_000 },
    );
  }

  async deleteSandbox(sandboxId: string, signal?: AbortSignal): Promise<void> {
    this.toolboxUrlCache.delete(sandboxId);
    this.workspaceRootCache.delete(sandboxId);
    await this.request(
      `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}`,
      { method: "DELETE", signal, timeoutMs: 30_000 },
    );
  }

  /**
   * Polls sandbox state until it reaches `started` (or fails/times out).
   */
  async waitUntilStarted(
    sandboxId: string,
    options?: { maxWaitMs?: number; pollMs?: number; signal?: AbortSignal },
  ): Promise<DaytonaSandbox> {
    const maxWaitMs = options?.maxWaitMs ?? 45_000;
    const pollMs = options?.pollMs ?? 800;
    const deadline = Date.now() + maxWaitMs;

    while (Date.now() < deadline) {
      const sb = await this.getSandbox(sandboxId, options?.signal);
      if (sb.state === "started") return sb;
      if (sb.state === "error" || sb.state === "deleted") {
        throw new DaytonaError(
          sb.errorReason || `Sandbox entered ${sb.state} state.`,
          502,
          "upstream",
          false,
        );
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, pollMs);
        options?.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new DaytonaError("Sandbox startup cancelled.", 499, "timeout", false));
          },
          { once: true },
        );
      });
    }

    throw new DaytonaError(
      "Timed out waiting for Daytona sandbox to start.",
      504,
      "timeout",
      true,
    );
  }

  /**
   * Normalizes a Daytona Toolbox proxy base URL so it ALWAYS ends with
   * `/{sandboxId}` (never omitting it and never double-appending it).
   *
   * Official Daytona `GET /sandbox/{id}/toolbox-proxy-url` returns
   * `{ "url": "https://proxy.app.daytona.io/toolbox" }` WITHOUT `/{sandboxId}`.
   */
  private normalizeToolboxUrl(rawUrl: string, sandboxId: string): string {
    const clean = stripTrailingSlash(rawUrl);
    const encodedId = encodeURIComponent(sandboxId);
    if (clean.endsWith(`/${sandboxId}`) || clean.endsWith(`/${encodedId}`)) {
      return clean;
    }
    return `${clean}/${encodedId}`;
  }

  /**
   * Resolves the Toolbox REST base URL for a running sandbox.
   */
  async resolveToolboxBaseUrl(
    sandboxId: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = this.toolboxUrlCache.get(sandboxId);
    if (cached) return cached;

    try {
      const info = await this.requestJson<{ url?: string; toolboxProxyUrl?: string }>(
        `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}/toolbox-proxy-url`,
        { method: "GET", signal },
      );
      const url = info.url ?? info.toolboxProxyUrl;
      if (url && typeof url === "string") {
        const normalized = this.normalizeToolboxUrl(url, sandboxId);
        this.toolboxUrlCache.set(sandboxId, normalized);
        return normalized;
      }
    } catch (err) {
      console.warn("[orivelo:daytona] toolbox_url_lookup_failed", {
        sandboxId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const fallback = this.normalizeToolboxUrl(this.config.toolboxProxyUrl, sandboxId);
    this.toolboxUrlCache.set(sandboxId, fallback);
    return fallback;
  }

  /**
   * Dynamically resolves the actual writable workspace directory inside the
   * sandbox (different snapshots run as `root`, `daytona`, or custom users).
   */
  async resolveWorkspaceRoot(
    sandboxId: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = this.workspaceRootCache.get(sandboxId);
    if (cached) return cached;

    const base = await this.resolveToolboxBaseUrl(sandboxId, signal);
    let candidate = "";

    // 1. Official Toolbox `GET /work-dir`
    try {
      const wd = await this.requestJson<{ dir?: string; workDir?: string }>(
        `${base}/work-dir`,
        { method: "GET", signal },
      );
      const dir = wd.dir ?? wd.workDir;
      if (typeof dir === "string" && dir.trim().startsWith("/")) {
        candidate = stripTrailingSlash(dir.trim());
      }
    } catch {
      // Fall back to shell probe.
    }

    // 2. Shell fallback (`$HOME` / `pwd`)
    if (!candidate) {
      try {
        const probe = await this.executeCommand(
          sandboxId,
          'printf "%s" "${HOME:-$(pwd)}"',
          { timeoutSeconds: 10, signal },
        );
        const probed = probe.stdout.trim();
        if (probe.exitCode === 0 && probed.startsWith("/")) {
          candidate = stripTrailingSlash(probed);
        }
      } catch {
        // Use default.
      }
    }

    const resolved = candidate
      ? /\/workspace$/i.test(candidate)
        ? candidate
        : `${candidate}/workspace`
      : DEFAULT_DAYTONA_WORKSPACE_ROOT;

    await this.createFolder(sandboxId, resolved, "0755", signal).catch(async () => {
      await this.executeCommand(
        sandboxId,
        `mkdir -p ${safeShellQuote(resolved)}`,
        { timeoutSeconds: 15, signal },
      ).catch(() => {});
    });

    this.workspaceRootCache.set(sandboxId, resolved);
    return resolved;
  }

  /**
   * Ensures a workspace directory exists inside the sandbox.
   */
  async createFolder(
    sandboxId: string,
    path: string,
    mode = "0755",
    signal?: AbortSignal,
  ): Promise<void> {
    const base = await this.resolveToolboxBaseUrl(sandboxId, signal);
    const params = new URLSearchParams({ path, mode });
    await this.request(`${base}/files/folder?${params.toString()}`, {
      method: "POST",
      signal,
    });
  }

  /**
   * Ensures the parent directory of `filePath` exists inside the sandbox.
   */
  async ensureParentDir(
    sandboxId: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const lastSlash = filePath.lastIndexOf("/");
    if (lastSlash <= 0) return;
    const parent = filePath.slice(0, lastSlash);
    try {
      await this.createFolder(sandboxId, parent, "0755", signal);
    } catch {
      await this.executeCommand(
        sandboxId,
        `mkdir -p ${safeShellQuote(parent)}`,
        { timeoutSeconds: 15, signal },
      );
    }
  }

  /**
   * Executes a shell command inside the running Daytona Linux sandbox.
   */
  async executeCommand(
    sandboxId: string,
    command: string,
    options?: { cwd?: string; timeoutSeconds?: number; signal?: AbortSignal },
  ): Promise<DaytonaExecResult> {
    const trimmed = command.trim();
    if (!trimmed) {
      throw new DaytonaError("Command cannot be empty.", 400, "invalid_input", false);
    }
    const base = await this.resolveToolboxBaseUrl(sandboxId, options?.signal);
    const timeoutSeconds = Math.max(1, Math.min(options?.timeoutSeconds ?? 60, 300));
    const startedAt = Date.now();

    const body: Record<string, unknown> = {
      command: trimmed,
      timeout: timeoutSeconds,
    };
    if (options?.cwd) body.cwd = options.cwd;

    const raw = await this.requestJson<{
      exitCode?: number;
      exit_code?: number;
      result?: string;
      stdout?: string;
      stderr?: string;
    }>(`${base}/process/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      timeoutMs: Math.min(timeoutSeconds * 1000 + 10_000, 310_000),
      signal: options?.signal,
    });

    const exitCode =
      typeof raw.exitCode === "number"
        ? raw.exitCode
        : typeof raw.exit_code === "number"
          ? raw.exit_code
          : 0;
    const result = redactDaytonaSecrets(
      typeof raw.result === "string"
        ? raw.result
        : typeof raw.stdout === "string"
          ? raw.stdout
          : "",
    );
    const stdout = redactDaytonaSecrets(
      typeof raw.stdout === "string" ? raw.stdout : result,
    );
    const stderr = redactDaytonaSecrets(
      typeof raw.stderr === "string" ? raw.stderr : exitCode !== 0 && !raw.stderr ? result : "",
    );

    return {
      exitCode,
      stdout,
      stderr,
      result,
      durationMs: Date.now() - startedAt,
      command: trimmed,
    };
  }

  /**
   * Lists directory entries inside the sandbox via Toolbox API.
   */
  async listFiles(
    sandboxId: string,
    path = DEFAULT_DAYTONA_WORKSPACE_ROOT,
    signal?: AbortSignal,
  ): Promise<DaytonaFileEntry[]> {
    const base = await this.resolveToolboxBaseUrl(sandboxId, signal);
    const params = new URLSearchParams({ path });
    let raw: unknown;
    try {
      raw = await this.requestJson<unknown>(`${base}/files?${params.toString()}`, {
        method: "GET",
        signal,
      });
    } catch (err) {
      if (err instanceof DaytonaError && err.status === 404) {
        return [];
      }
      throw err;
    }

    const items = Array.isArray(raw) ? raw : [];
    return items
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((item) => ({
        name: String(item.name ?? ""),
        path: `${stripTrailingSlash(path)}/${String(item.name ?? "")}`,
        isDir: Boolean(item.isDir ?? item.is_dir),
        size: typeof item.size === "number" ? item.size : 0,
        modTime: typeof item.modTime === "string" ? item.modTime : undefined,
      }));
  }

  /**
   * Reads a single UTF-8 file from the sandbox filesystem.
   */
  async readFile(
    sandboxId: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const base = await this.resolveToolboxBaseUrl(sandboxId, signal);
    const params = new URLSearchParams({ path: filePath });
    const res = await this.request(`${base}/files/download?${params.toString()}`, {
      method: "GET",
      headers: { Accept: "*/*" },
      signal,
    });
    return await res.text();
  }

  /**
   * Writes/uploads a single UTF-8 file into the sandbox filesystem using
   * Web-standard `FormData` + `Blob` (100% Cloudflare Workers compatible).
   *
   * Ensures parent directory exists first and captures exact HTTP status &
   * sanitized response body on failure. Falls back to `POST /files/bulk-upload`
   * if a Daytona cluster rejects the single-file endpoint with 404/405.
   */
  async writeFile(
    sandboxId: string,
    filePath: string,
    content: string,
    signal?: AbortSignal,
    options?: { skipEnsureDir?: boolean },
  ): Promise<void> {
    if (!options?.skipEnsureDir) {
      await this.ensureParentDir(sandboxId, filePath, signal).catch(() => {});
    }
    const base = await this.resolveToolboxBaseUrl(sandboxId, signal);
    const params = new URLSearchParams({ path: filePath });
    const fileName = filePath.split("/").pop() || "file";
    const form = new FormData();
    form.append("file", new Blob([content], { type: "text/plain;charset=utf-8" }), fileName);

    try {
      await this.request(`${base}/files/upload?${params.toString()}`, {
        method: "POST",
        body: form,
        signal,
      });
    } catch (err) {
      if (err instanceof DaytonaError && (err.status === 404 || err.status === 405)) {
        const bulkForm = new FormData();
        bulkForm.append("files[0].path", filePath);
        bulkForm.append(
          "files[0].file",
          new Blob([content], { type: "text/plain;charset=utf-8" }),
          fileName,
        );
        await this.request(`${base}/files/bulk-upload`, {
          method: "POST",
          body: bulkForm,
          signal,
        });
        return;
      }
      throw err;
    }
  }

  /**
   * Deletes a file inside the sandbox filesystem.
   */
  async deleteFile(
    sandboxId: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const base = await this.resolveToolboxBaseUrl(sandboxId, signal);
    const params = new URLSearchParams({ path: filePath });
    await this.request(`${base}/files?${params.toString()}`, {
      method: "DELETE",
      signal,
    });
  }

  /**
   * Synchronizes multiple project files into the sandbox workspace root with
   * strict path-traversal protection and bounded concurrency.
   */
  async syncFiles(
    sandboxId: string,
    files: ReadonlyArray<{ path: string; content: string }>,
    options?: { workspaceRoot?: string; signal?: AbortSignal },
  ): Promise<{ synced: string[]; skipped: string[]; failed: Array<{ path: string; error: string }> }> {
    const workspaceRoot =
      options?.workspaceRoot ??
      (await this.resolveWorkspaceRoot(sandboxId, options?.signal));
    const synced: string[] = [];
    const skipped: string[] = [];
    const failed: Array<{ path: string; error: string }> = [];

    // Ensure workspace root and parent dirs exist in a single fast shell call.
    const safeTargets: Array<{ rel: string; abs: string; content: string }> = [];
    const dirs = new Set<string>([workspaceRoot]);

    for (const file of files.slice(0, 200)) {
      if (new TextEncoder().encode(file.content).length > 512_000) {
        skipped.push(file.path);
        continue;
      }
      try {
        const abs = resolveSafeWorkspacePath(file.path, workspaceRoot);
        const rel = normalizePath(file.path)!;
        safeTargets.push({ rel, abs, content: file.content });
        const lastSlash = abs.lastIndexOf("/");
        if (lastSlash > workspaceRoot.length) {
          dirs.add(abs.slice(0, lastSlash));
        }
      } catch {
        skipped.push(file.path);
      }
    }

    if (safeTargets.length === 0) {
      return { synced, skipped, failed };
    }

    const mkdirCmd = `mkdir -p ${Array.from(dirs).map(safeShellQuote).join(" ")}`;
    await this.executeCommand(sandboxId, mkdirCmd, {
      timeoutSeconds: 20,
      signal: options?.signal,
    });

    const BATCH = 6;
    for (let i = 0; i < safeTargets.length; i += BATCH) {
      const batch = safeTargets.slice(i, i + BATCH);
      await Promise.all(
        batch.map(async (target) => {
          try {
            await this.writeFile(sandboxId, target.abs, target.content, options?.signal, {
              skipEnsureDir: true,
            });
            synced.push(target.rel);
          } catch (err) {
            failed.push({
              path: target.rel,
              error: redactDaytonaSecrets(
                err instanceof Error ? err.message : String(err),
              ),
            });
          }
        }),
      );
    }

    return { synced, skipped, failed };
  }

  /**
   * Requests a secure, expiring signed preview URL for a port running inside
   * the sandbox. Falls back to the standard preview URL if signed preview URLs
   * are not enabled on the Daytona cluster.
   */
  async getPreviewUrl(
    sandboxId: string,
    port: number,
    options?: { expiresInSeconds?: number; signal?: AbortSignal },
  ): Promise<DaytonaPreviewLink> {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new DaytonaError(
        "Preview port must be an integer between 1024 and 65535.",
        400,
        "invalid_input",
        false,
      );
    }

    const ttl = Math.max(60, Math.min(options?.expiresInSeconds ?? 3600, 86400));
    let url = "";
    let signed = false;
    let expiresAt: string | undefined;

    try {
      const signedRes = await this.requestJson<{ url?: string; expiresAt?: string }>(
        `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}/ports/${port}/signed-preview-url?expiresInSeconds=${ttl}`,
        { method: "GET", signal: options?.signal },
      );
      if (signedRes.url && typeof signedRes.url === "string") {
        url = signedRes.url;
        signed = true;
        expiresAt =
          typeof signedRes.expiresAt === "string"
            ? signedRes.expiresAt
            : new Date(Date.now() + ttl * 1000).toISOString();
      }
    } catch (err) {
      if (err instanceof DaytonaError && err.category === "auth") throw err;
    }

    if (!url) {
      const stdRes = await this.requestJson<{ url?: string; token?: string }>(
        `${this.config.apiUrl}/sandbox/${encodeURIComponent(sandboxId)}/ports/${port}/preview-url`,
        { method: "GET", signal: options?.signal },
      );
      if (stdRes.url && typeof stdRes.url === "string") {
        url = stdRes.url;
      }
    }

    if (!url || !isValidDaytonaPreviewUrl(url)) {
      throw new DaytonaError(
        "Daytona did not return a valid HTTPS preview URL.",
        502,
        "upstream",
        false,
      );
    }

    return { url, port, signed, expiresAt };
  }
}

/**
 * Picks the right dependency install command for a project's file manifest.
 */
export function detectInstallCommand(filePaths: readonly string[]): string | null {
  const lower = new Set(filePaths.map((p) => p.toLowerCase().replace(/^\.\//, "")));
  if (lower.has("pnpm-lock.yaml")) return "pnpm install --frozen-lockfile || pnpm install";
  if (lower.has("package-lock.json")) return "npm ci || npm install";
  if (lower.has("yarn.lock")) return "yarn install";
  if (lower.has("package.json")) return "pnpm install";
  if (lower.has("requirements.txt")) return "pip install -r requirements.txt";
  if (lower.has("pyproject.toml")) return "pip install -e .";
  return null;
}

/**
 * Picks the right test command for a project's file manifest.
 */
export function detectTestCommand(
  filePaths: readonly string[],
  packageJsonContent?: string,
): string | null {
  const lower = new Set(filePaths.map((p) => p.toLowerCase().replace(/^\.\//, "")));
  if (packageJsonContent) {
    try {
      const pkg = JSON.parse(packageJsonContent) as { scripts?: Record<string, string> };
      if (pkg.scripts?.test && !/no test specified/i.test(pkg.scripts.test)) {
        if (lower.has("pnpm-lock.yaml")) return "pnpm test";
        if (lower.has("yarn.lock")) return "yarn test";
        return "npm test";
      }
    } catch {
      // Ignore malformed package.json and continue fallback detection.
    }
  }
  if (lower.has("package.json")) {
    return lower.has("pnpm-lock.yaml") ? "pnpm test" : "npm test";
  }
  if (
    lower.has("pytest.ini") ||
    lower.has("pyproject.toml") ||
    lower.has("requirements.txt") ||
    filePaths.some((p) => /(^|\/)test_.*\.py$|_test\.py$/i.test(p))
  ) {
    return "pytest";
  }
  return null;
}
