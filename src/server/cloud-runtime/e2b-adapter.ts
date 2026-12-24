/**
 * Orivelo AI — Phase 6.1 E2B Cloud Sandbox Adapter (Cloudflare Workers Native)
 *
 * Uses official documented E2B Platform REST API (`https://api.e2b.app`) and
 * the in-sandbox `envd` HTTP + Connect-RPC protocol over standard `fetch()`.
 *
 * Zero Node.js-only APIs, zero extra npm bundle bloat, fully compatible with
 * Cloudflare Workers and OpenNext.
 *
 * Security invariants:
 * - `E2B_API_KEY` is read strictly server-side and NEVER returned, logged,
 *   forwarded to sandboxes, or included in error messages.
 * - `envdAccessToken` is scoped to a single sandbox and NEVER exposed to the browser.
 */

import { redactRuntimeSecrets } from "../../lib/engine/unified-runtime.ts";
import type {
  CloudExecutionOutput,
  CloudRuntimeError,
  SandboxCapabilities,
} from "../../lib/cloud-runtime/types.ts";
import { E2B_HOBBY_LIMITS, EMPTY_SANDBOX_CAPABILITIES } from "../../lib/cloud-runtime/types.ts";

const DEFAULT_E2B_API_URL = "https://api.e2b.app";
const DEFAULT_E2B_DOMAIN = "e2b.app";
const ENVD_PORT = 49983;

export interface E2BConfig {
  apiKey: string;
  apiUrl: string;
  domain: string;
}

export interface E2BSandboxInfo {
  sandboxId: string;
  templateId: string;
  clientId?: string;
  alias?: string;
  state: string;
  domain: string;
  envdVersion?: string;
  envdAccessToken?: string;
  startedAt: string;
  endAt: string;
  cpuCount?: number;
  memoryMB?: number;
  metadata?: Record<string, string>;
}

function normalizeSandboxInfo(
  raw: Record<string, unknown>,
  fallbackDomain: string,
): E2BSandboxInfo {
  const sandboxId = String(raw.sandboxID ?? raw.sandboxId ?? "").trim();
  const templateId = String(raw.templateID ?? raw.templateId ?? "base").trim();
  const clientId = raw.clientID ?? raw.clientId;
  const envdAccessToken =
    typeof raw.envdAccessToken === "string" && raw.envdAccessToken
      ? raw.envdAccessToken
      : typeof raw.accessToken === "string" && raw.accessToken
        ? raw.accessToken
        : undefined;
  return {
    sandboxId,
    templateId,
    clientId: typeof clientId === "string" ? clientId : undefined,
    alias: typeof raw.alias === "string" ? raw.alias : undefined,
    state: typeof raw.state === "string" ? raw.state : "running",
    domain: typeof raw.domain === "string" && raw.domain.trim()
      ? raw.domain.trim()
      : fallbackDomain,
    envdVersion: typeof raw.envdVersion === "string" ? raw.envdVersion : undefined,
    envdAccessToken,
    startedAt: typeof raw.startedAt === "string" ? raw.startedAt : new Date().toISOString(),
    endAt: typeof raw.endAt === "string" ? raw.endAt : "",
    cpuCount: typeof raw.cpuCount === "number" ? raw.cpuCount : undefined,
    memoryMB: typeof raw.memoryMB === "number" ? raw.memoryMB : undefined,
    metadata:
      raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)
        ? (raw.metadata as Record<string, string>)
        : undefined,
  };
}

function logE2BDiagnostic(
  operation: string,
  info: {
    sandboxId?: string;
    statusCode?: number;
    category?: string;
    endpoint?: string;
    errorName?: string;
    detail?: string;
  },
): void {
  console.error("[orivelo:e2b]", {
    operation,
    ...(info.sandboxId ? { sandboxId: info.sandboxId } : {}),
    ...(info.endpoint ? { endpoint: info.endpoint } : {}),
    ...(info.statusCode !== undefined ? { statusCode: info.statusCode } : {}),
    ...(info.category ? { category: info.category } : {}),
    ...(info.errorName ? { errorName: info.errorName } : {}),
    ...(info.detail ? { detail: redactRuntimeSecrets(info.detail).slice(0, 240) } : {}),
  });
}

export class E2BError extends Error {
  readonly details: CloudRuntimeError;

  constructor(details: CloudRuntimeError) {
    super(redactRuntimeSecrets(details.message));
    this.name = "E2BError";
    this.details = {
      ...details,
      message: redactRuntimeSecrets(details.message),
    };
  }
}

export function getE2BConfig(env: Record<string, string | undefined> = process.env): E2BConfig | null {
  const apiKey = env.E2B_API_KEY?.trim();
  if (!apiKey) return null;
  const apiUrl = (env.E2B_API_URL?.trim() || DEFAULT_E2B_API_URL).replace(/\/+$/, "");
  const domain = env.E2B_DOMAIN?.trim() || DEFAULT_E2B_DOMAIN;
  return { apiKey, apiUrl, domain };
}

export function isE2BConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return getE2BConfig(env) !== null;
}

export function buildE2BPreviewUrl(sandboxId: string, port: number, domain = DEFAULT_E2B_DOMAIN): string {
  const cleanId = sandboxId.replace(/[^a-zA-Z0-9-]/g, "");
  const safePort = Math.max(1024, Math.min(65535, Math.floor(port)));
  return `https://${safePort}-${cleanId}.${domain}`;
}

function envdBaseUrl(sandboxId: string, domain: string): string {
  const cleanId = String(sandboxId ?? "").replace(/[^a-zA-Z0-9-]/g, "");
  if (!cleanId) {
    throw new E2BError({
      category: "internal",
      message: "Missing E2B sandboxID when constructing daemon URL.",
      retryable: false,
    });
  }
  return `https://${ENVD_PORT}-${cleanId}.${domain}`;
}

function classifyHttpError(status: number, bodyText: string, retryAfterHeader?: string | null): CloudRuntimeError {
  const safeText = redactRuntimeSecrets(bodyText.slice(0, 500));
  const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
    ? Math.min(retryAfterSec * 1000, 60_000)
    : undefined;

  if (status === 401) {
    return {
      category: "auth_failed",
      message: "E2B authentication failed. Verify the server-side E2B_API_KEY secret.",
      retryable: false,
      statusCode: 401,
    };
  }
  if (status === 403) {
    return {
      category: "forbidden",
      message: safeText || "E2B request forbidden.",
      retryable: false,
      statusCode: 403,
    };
  }
  if (status === 404) {
    return {
      category: "not_found",
      message: "E2B sandbox not found or already terminated.",
      retryable: false,
      statusCode: 404,
    };
  }
  if (status === 429) {
    return {
      category: "rate_limited",
      message: "E2B API rate limit reached. Please retry shortly.",
      retryable: true,
      statusCode: 429,
      retryAfterMs: retryAfterMs ?? 2000,
    };
  }
  if (status >= 500) {
    return {
      category: "network",
      message: `E2B service error (${status}).`,
      retryable: true,
      statusCode: status,
      retryAfterMs: retryAfterMs ?? 1500,
    };
  }
  return {
    category: "internal",
    message: safeText || `E2B request failed with HTTP ${status}.`,
    retryable: false,
    statusCode: status,
  };
}

/**
 * Encodes a single Connect-RPC streaming envelope:
 * [flags: 1 byte (0x00 = data)] [length: 4 bytes big-endian] [payload bytes]
 */
function encodeConnectEnvelope(payload: unknown): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const frame = new Uint8Array(5 + json.length);
  frame[0] = 0x00;
  const view = new DataView(frame.buffer);
  view.setUint32(1, json.length, false);
  frame.set(json, 5);
  return frame;
}

/**
 * Decodes Connect-RPC streaming response envelopes into parsed JSON frames.
 */
export function decodeConnectEnvelopes(bytes: Uint8Array): Array<{ flags: number; data: Record<string, unknown> }> {
  const frames: Array<{ flags: number; data: Record<string, unknown> }> = [];
  const decoder = new TextDecoder();
  let offset = 0;
  while (offset + 5 <= bytes.length) {
    const flags = bytes[offset];
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 5);
    const length = view.getUint32(1, false);
    if (offset + 5 + length > bytes.length) break;
    const chunk = bytes.slice(offset + 5, offset + 5 + length);
    offset += 5 + length;
    try {
      const parsed = JSON.parse(decoder.decode(chunk));
      if (parsed && typeof parsed === "object") {
        frames.push({ flags, data: parsed as Record<string, unknown> });
      }
    } catch {
      // Skip malformed frame without crashing stream parsing.
    }
  }
  return frames;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Escape a string safely for POSIX single-quoted bash arguments.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface E2BAdapterOptions {
  config?: E2BConfig;
  fetchImpl?: typeof fetch;
}

export class E2BAdapter {
  private readonly config: E2BConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(options: E2BAdapterOptions = {}) {
    const resolved = options.config ?? getE2BConfig();
    if (!resolved) {
      throw new E2BError({
        category: "unconfigured",
        message: "E2B_API_KEY is not configured in the server environment.",
        retryable: false,
      });
    }
    this.config = resolved;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get domain(): string {
    return this.config.domain;
  }

  private async controlRequest<T>(
    path: string,
    init: RequestInit = {},
    timeoutMs = 20_000,
    retries = 1,
  ): Promise<T> {
    const url = `${this.config.apiUrl}${path}`;
    let lastError: E2BError | null = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const signal = init.signal
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal;

      try {
        const res = await this.fetchImpl(url, {
          ...init,
          signal,
          headers: {
            "X-API-KEY": this.config.apiKey,
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
          },
        });
        clearTimeout(timer);

        if (res.ok) {
          if (res.status === 204) return undefined as T;
          const text = await res.text();
          return (text ? JSON.parse(text) : undefined) as T;
        }

        const errText = await res.text().catch(() => "");
        const classified = classifyHttpError(
          res.status,
          errText,
          res.headers.get("retry-after"),
        );
        lastError = new E2BError(classified);

        if (classified.retryable && attempt < retries) {
          const delay = Math.min(classified.retryAfterMs ?? 1200, 4000);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        throw lastError;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof E2BError) throw err;
        const isAbort = err instanceof DOMException && err.name === "AbortError";
        lastError = new E2BError({
          category: isAbort ? "timeout" : "network",
          message: isAbort
            ? `E2B API request timed out after ${timeoutMs}ms.`
            : "Network error communicating with E2B API.",
          retryable: !isAbort,
        });
        if (!isAbort && attempt < retries) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        throw lastError;
      }
    }

    throw (
      lastError ??
      new E2BError({
        category: "internal",
        message: "Unknown E2B control-plane failure.",
        retryable: false,
      })
    );
  }

  /**
   * Verify E2B API authentication and connectivity by listing sandboxes.
   */
  async verifyAuth(): Promise<{ ok: boolean; runningCount: number; error?: CloudRuntimeError }> {
    try {
      const list = await this.listSandboxes();
      return { ok: true, runningCount: list.length };
    } catch (err) {
      if (err instanceof E2BError) {
        return { ok: false, runningCount: 0, error: err.details };
      }
      return {
        ok: false,
        runningCount: 0,
        error: {
          category: "network",
          message: "Unable to verify E2B connection.",
          retryable: true,
        },
      };
    }
  }

  /**
   * Create a new E2B sandbox with strict Hobby plan timeout caps.
   * Never forwards Orivelo/Supabase/Kado credentials into the sandbox env.
   */
  async createSandbox(options: {
    templateId?: string;
    timeoutSeconds?: number;
    metadata?: Record<string, string>;
    envVars?: Record<string, string>;
  } = {}): Promise<E2BSandboxInfo> {
    const safeTimeout = Math.max(
      60,
      Math.min(options.timeoutSeconds ?? 1800, E2B_HOBBY_LIMITS.maxSessionSeconds),
    );
    const body = {
      templateID: options.templateId ?? "base",
      timeout: safeTimeout,
      metadata: options.metadata ?? {},
      ...(options.envVars ? { envVars: sanitizeSandboxEnv(options.envVars) } : {}),
    };
    const res = await this.controlRequest<Record<string, unknown>>("/sandboxes", {
      method: "POST",
      body: JSON.stringify(body),
    }, 30_000, 1);

    const normalized = normalizeSandboxInfo(res ?? {}, this.config.domain);
    if (!normalized.sandboxId) {
      logE2BDiagnostic("createSandbox", {
        category: "internal",
        endpoint: "POST /sandboxes",
        detail: `E2B response missing sandboxID field. Keys: ${Object.keys(res ?? {}).join(",")}`,
      });
      throw new E2BError({
        category: "internal",
        message: "E2B API returned a sandbox response without a valid sandboxID.",
        retryable: false,
      });
    }
    return normalized;
  }

  /**
   * List active sandboxes, optionally filtered by metadata key-value pairs.
   */
  async listSandboxes(metadata?: Record<string, string>): Promise<E2BSandboxInfo[]> {
    let query = "";
    if (metadata && Object.keys(metadata).length > 0) {
      const pairs = Object.entries(metadata)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join("&");
      query = `?metadata=${encodeURIComponent(pairs)}`;
    }
    const list = await this.controlRequest<Array<Record<string, unknown>>>(`/sandboxes${query}`, {
      method: "GET",
    });
    return Array.isArray(list)
      ? list.map((item) => normalizeSandboxInfo(item, this.config.domain))
      : [];
  }

  /**
   * Retrieve current metadata and status for a specific sandbox.
   */
  async getSandbox(sandboxId: string): Promise<E2BSandboxInfo> {
    const res = await this.controlRequest<Record<string, unknown>>(
      `/sandboxes/${encodeURIComponent(sandboxId)}`,
      { method: "GET" },
    );
    return normalizeSandboxInfo(res ?? {}, this.config.domain);
  }

  /**
   * Bounded readiness check against the sandbox `envd` daemon `/health` endpoint
   * before executing commands or uploading files.
   */
  async waitForReady(
    sandbox: { sandboxId: string; domain?: string | null; envdAccessToken?: string },
    timeoutMs = 15_000,
  ): Promise<boolean> {
    const domain = sandbox.domain || this.config.domain;
    const base = envdBaseUrl(sandbox.sandboxId, domain);
    const deadline = Date.now() + Math.max(2_000, Math.min(timeoutMs, 30_000));
    const headers: Record<string, string> = {
      "E2b-Sandbox-Id": sandbox.sandboxId,
      "E2b-Sandbox-Port": String(ENVD_PORT),
    };
    if (sandbox.envdAccessToken) {
      headers["X-Access-Token"] = sandbox.envdAccessToken;
    }

    let lastDetail = "";
    while (Date.now() < deadline) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3_500);
      try {
        const res = await this.fetchImpl(`${base}/health`, {
          method: "GET",
          headers,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.status === 204 || res.ok) {
          return true;
        }
        // 401/403 means daemon is reachable but auth token is wrong — fail fast!
        if (res.status === 401 || res.status === 403) {
          const text = await res.text().catch(() => "");
          logE2BDiagnostic("waitForReady", {
            sandboxId: sandbox.sandboxId,
            endpoint: "/health",
            statusCode: res.status,
            category: res.status === 401 ? "auth_failed" : "forbidden",
            detail: text,
          });
          throw new E2BError(classifyHttpError(res.status, text));
        }
        lastDetail = `HTTP ${res.status}`;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof E2BError) throw err;
        lastDetail = err instanceof Error ? `${err.name}: ${err.message}` : "connection error";
      }
      await new Promise((r) => setTimeout(r, 700));
    }

    logE2BDiagnostic("waitForReady", {
      sandboxId: sandbox.sandboxId,
      endpoint: "/health",
      category: "timeout",
      detail: lastDetail || "timed out waiting for envd health check",
    });
    return false;
  }

  /**
   * Update the TTL timeout of an active sandbox (capped at 1 hour Hobby limit).
   */
  async setTimeout(sandboxId: string, timeoutSeconds: number): Promise<void> {
    const safeTimeout = Math.max(
      30,
      Math.min(Math.floor(timeoutSeconds), E2B_HOBBY_LIMITS.maxSessionSeconds),
    );
    await this.controlRequest<void>(
      `/sandboxes/${encodeURIComponent(sandboxId)}/timeout`,
      {
        method: "POST",
        body: JSON.stringify({ timeout: safeTimeout }),
      },
    );
  }

  /**
   * Terminate a sandbox immediately and release compute capacity.
   */
  async killSandbox(sandboxId: string): Promise<void> {
    try {
      await this.controlRequest<void>(
        `/sandboxes/${encodeURIComponent(sandboxId)}`,
        { method: "DELETE" },
      );
    } catch (err) {
      // Treating already-terminated sandboxes as successfully killed is idempotent.
      if (err instanceof E2BError && err.details.category === "not_found") return;
      throw err;
    }
  }

  /**
   * Execute a command inside the running sandbox via `envd` Connect-RPC.
   */
  async runCommand(
    sandbox: { sandboxId: string; domain?: string | null; envdAccessToken?: string },
    options: {
      command: string;
      cwd?: string;
      env?: Record<string, string>;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<CloudExecutionOutput> {
    const startedAt = Date.now();
    const domain = sandbox.domain || this.config.domain;
    const cwd = options.cwd || "/home/user/workspace";
    const timeoutMs = Math.max(
      1000,
      Math.min(options.timeoutMs ?? E2B_HOBBY_LIMITS.defaultCommandTimeoutMs, 300_000),
    );
    const maxOutputBytes = E2B_HOBBY_LIMITS.defaultMaxOutputBytes;
    const safeEnv = options.env ? sanitizeSandboxEnv(options.env) : undefined;

    const controller = new AbortController();
    let timedOut = false;
    let cancelled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => {
      cancelled = true;
      controller.abort();
    };
    options.signal?.addEventListener("abort", onExternalAbort, { once: true });

    const payload = {
      process: {
        cmd: "/bin/bash",
        args: ["-lc", options.command],
        cwd,
        ...(safeEnv ? { envs: safeEnv } : {}),
      },
      stdin: false,
    };

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/connect+json",
        "Connect-Protocol-Version": "1",
        "E2b-Sandbox-Id": sandbox.sandboxId,
        "E2b-Sandbox-Port": String(ENVD_PORT),
      };
      if (sandbox.envdAccessToken) {
        headers["X-Access-Token"] = sandbox.envdAccessToken;
      }

      const res = await this.fetchImpl(
        `${envdBaseUrl(sandbox.sandboxId, domain)}/process.Process/Start`,
        {
          method: "POST",
          headers,
          body: encodeConnectEnvelope(payload) as unknown as BodyInit,
          signal: controller.signal,
        },
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new E2BError(classifyHttpError(res.status, errText, res.headers.get("retry-after")));
      }

      const raw = new Uint8Array(await res.arrayBuffer());
      const frames = decodeConnectEnvelopes(raw);

      let stdout = "";
      let stderr = "";
      let exitCode: number | null = null;
      let pid: number | undefined;
      let truncated = false;
      const decoder = new TextDecoder();

      for (const frame of frames) {
        const evt = (frame.data.event ?? frame.data) as Record<string, unknown>;
        if (evt.start && typeof evt.start === "object") {
          const startObj = evt.start as Record<string, unknown>;
          if (typeof startObj.pid === "number") pid = startObj.pid;
        }
        if (evt.data && typeof evt.data === "object") {
          const dataObj = evt.data as Record<string, unknown>;
          if (typeof dataObj.stdout === "string") {
            const chunk = decoder.decode(decodeBase64ToBytes(dataObj.stdout));
            if (stdout.length + chunk.length > maxOutputBytes) {
              stdout += chunk.slice(0, Math.max(0, maxOutputBytes - stdout.length));
              truncated = true;
            } else {
              stdout += chunk;
            }
          }
          if (typeof dataObj.stderr === "string") {
            const chunk = decoder.decode(decodeBase64ToBytes(dataObj.stderr));
            if (stderr.length + chunk.length > maxOutputBytes) {
              stderr += chunk.slice(0, Math.max(0, maxOutputBytes - stderr.length));
              truncated = true;
            } else {
              stderr += chunk;
            }
          }
        }
        if (evt.end && typeof evt.end === "object") {
          const endObj = evt.end as Record<string, unknown>;
          if (typeof endObj.exitCode === "number") {
            exitCode = endObj.exitCode;
          }
          if (typeof endObj.error === "string" && endObj.error && exitCode === null) {
            stderr = stderr ? `${stderr}\n${endObj.error}` : endObj.error;
          }
        }
        if (frame.flags === 0x02 && frame.data.error && typeof frame.data.error === "object") {
          const rpcErr = frame.data.error as Record<string, unknown>;
          const msg = typeof rpcErr.message === "string" ? rpcErr.message : "envd RPC error";
          stderr = stderr ? `${stderr}\n${msg}` : msg;
        }
      }

      return {
        exitCode,
        stdout: redactRuntimeSecrets(stdout),
        stderr: redactRuntimeSecrets(stderr),
        durationMs: Date.now() - startedAt,
        truncated,
        timedOut: false,
        cancelled: false,
        pid,
        command: redactRuntimeSecrets(options.command),
        cwd,
      };
    } catch (err) {
      if (err instanceof E2BError) throw err;
      if (timedOut || cancelled) {
        return {
          exitCode: null,
          stdout: "",
          stderr: timedOut
            ? `Command timed out after ${timeoutMs}ms.`
            : "Command cancelled.",
          durationMs: Date.now() - startedAt,
          truncated: false,
          timedOut,
          cancelled,
          command: redactRuntimeSecrets(options.command),
          cwd,
        };
      }
      const errName = err instanceof Error ? err.name : "Error";
      const errMsg = err instanceof Error ? err.message : String(err);
      logE2BDiagnostic("runCommand", {
        sandboxId: sandbox.sandboxId,
        endpoint: "/process.Process/Start",
        category: "network",
        errorName: errName,
        detail: errMsg,
      });
      throw new E2BError({
        category: "network",
        message: `Failed to communicate with sandbox execution daemon (${errName}: ${redactRuntimeSecrets(errMsg).slice(0, 140)}).`,
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  /**
   * Send a POSIX signal to a running process inside the sandbox via `envd`.
   */
  async sendSignal(
    sandbox: { sandboxId: string; domain?: string | null; envdAccessToken?: string },
    pid: number,
    signal: "SIGINT" | "SIGTERM" | "SIGKILL" = "SIGTERM",
  ): Promise<boolean> {
    const domain = sandbox.domain || this.config.domain;
    const signalMap = { SIGINT: 2, SIGKILL: 9, SIGTERM: 15 } as const;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
      "E2b-Sandbox-Id": sandbox.sandboxId,
      "E2b-Sandbox-Port": String(ENVD_PORT),
    };
    if (sandbox.envdAccessToken) {
      headers["X-Access-Token"] = sandbox.envdAccessToken;
    }

    const res = await this.fetchImpl(
      `${envdBaseUrl(sandbox.sandboxId, domain)}/process.Process/SendSignal`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          process: { pid },
          signal: signalMap[signal],
        }),
      },
    );
    return res.ok;
  }

  /**
   * Upload a file directly to `envd` HTTP `/files` endpoint.
   */
  async uploadFile(
    sandbox: { sandboxId: string; domain?: string | null; envdAccessToken?: string },
    absolutePath: string,
    content: string | Uint8Array,
    encoding: "utf8" | "base64" = "utf8",
  ): Promise<void> {
    const domain = sandbox.domain || this.config.domain;
    const bytes = typeof content === "string"
      ? encoding === "base64"
        ? decodeBase64ToBytes(content)
        : new TextEncoder().encode(content)
      : content;

    const form = new FormData();
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    form.append("file", new Blob([copy]), absolutePath.split("/").pop() || "file");

    const headers: Record<string, string> = {
      "E2b-Sandbox-Id": sandbox.sandboxId,
      "E2b-Sandbox-Port": String(ENVD_PORT),
    };
    if (sandbox.envdAccessToken) {
      headers["X-Access-Token"] = sandbox.envdAccessToken;
    }

    const url = `${envdBaseUrl(sandbox.sandboxId, domain)}/files?path=${encodeURIComponent(absolutePath)}`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers,
      body: form,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new E2BError(classifyHttpError(res.status, errText, res.headers.get("retry-after")));
    }
  }

  /**
   * Download a file directly from `envd` HTTP `/files` endpoint.
   */
  async downloadFile(
    sandbox: { sandboxId: string; domain?: string | null; envdAccessToken?: string },
    absolutePath: string,
    encoding: "utf8" | "base64" = "utf8",
  ): Promise<{ content: string; size: number }> {
    const domain = sandbox.domain || this.config.domain;
    const headers: Record<string, string> = {
      "E2b-Sandbox-Id": sandbox.sandboxId,
      "E2b-Sandbox-Port": String(ENVD_PORT),
    };
    if (sandbox.envdAccessToken) {
      headers["X-Access-Token"] = sandbox.envdAccessToken;
    }

    const url = `${envdBaseUrl(sandbox.sandboxId, domain)}/files?path=${encodeURIComponent(absolutePath)}`;
    const res = await this.fetchImpl(url, {
      method: "GET",
      headers,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new E2BError(classifyHttpError(res.status, errText, res.headers.get("retry-after")));
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      content: encoding === "base64"
        ? encodeBytesToBase64(bytes)
        : new TextDecoder().decode(bytes),
      size: bytes.length,
    };
  }

  /**
   * Probe actual Linux capabilities inside the running sandbox using real commands.
   */
  async verifyCapabilities(
    sandbox: { sandboxId: string; domain?: string | null; envdAccessToken?: string },
  ): Promise<SandboxCapabilities> {
    const script = [
      'printf "UNAME=%s\\n" "$(uname -srm 2>/dev/null || echo unknown)"',
      'printf "ARCH=%s\\n" "$(uname -m 2>/dev/null || echo unknown)"',
      'printf "BASH=%s\\n" "$(command -v bash >/dev/null && echo 1 || echo 0)"',
      'printf "NODE=%s\\n" "$(node -v 2>/dev/null || echo missing)"',
      'printf "NPM=%s\\n" "$(npm -v 2>/dev/null || echo missing)"',
      'printf "PY=%s\\n" "$(python3 --version 2>/dev/null | awk \'{print $2}\' || echo missing)"',
      'printf "PIP=%s\\n" "$(python3 -m pip --version >/dev/null 2>&1 && echo 1 || echo 0)"',
      'printf "GIT=%s\\n" "$(git --version 2>/dev/null | awk \'{print $3}\' || echo missing)"',
      'printf "DISK_MB=%s\\n" "$(df -m /home/user 2>/dev/null | awk \'NR==2{print $4}\' || echo 0)"',
      'printf "MEM_MB=%s\\n" "$(free -m 2>/dev/null | awk \'/Mem:/{print $7}\' || echo 0)"',
    ].join("; ");

    const out = await this.runCommand(sandbox, {
      command: script,
      cwd: "/home/user",
      timeoutMs: 15_000,
    });

    if (out.exitCode !== 0 && !out.stdout.includes("UNAME=")) {
      return { ...EMPTY_SANDBOX_CAPABILITIES, verifiedAt: Date.now() };
    }

    const kv = new Map<string, string>();
    for (const line of out.stdout.split("\n")) {
      const idx = line.indexOf("=");
      if (idx > 0) kv.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
    }

    const nodeVer = kv.get("NODE");
    const npmVer = kv.get("NPM");
    const pyVer = kv.get("PY");
    const gitVer = kv.get("GIT");
    const diskMb = Number(kv.get("DISK_MB"));
    const memMb = Number(kv.get("MEM_MB"));

    return {
      bash: kv.get("BASH") === "1",
      node: Boolean(nodeVer && nodeVer !== "missing"),
      nodeVersion: nodeVer && nodeVer !== "missing" ? nodeVer : null,
      npm: Boolean(npmVer && npmVer !== "missing"),
      npmVersion: npmVer && npmVer !== "missing" ? npmVer : null,
      python: Boolean(pyVer && pyVer !== "missing"),
      pythonVersion: pyVer && pyVer !== "missing" ? pyVer : null,
      pip: kv.get("PIP") === "1",
      git: Boolean(gitVer && gitVer !== "missing"),
      gitVersion: gitVer && gitVer !== "missing" ? gitVer : null,
      pty: false, // Documented limitation: HTTP Connect-RPC command execution is used.
      dockerInDocker: false,
      privilegedOperations: false,
      osInfo: kv.get("UNAME") || null,
      arch: kv.get("ARCH") || null,
      diskAvailableMb: Number.isFinite(diskMb) && diskMb > 0 ? diskMb : null,
      memoryAvailableMb: Number.isFinite(memMb) && memMb > 0 ? memMb : null,
      verifiedAt: Date.now(),
    };
  }
}

/**
 * Strips any control-plane or platform secrets before forwarding env vars to a sandbox.
 */
const FORBIDDEN_SANDBOX_ENV_KEYS = /^(E2B_API_KEY|KADO_API_KEY|SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY|TAVILY_API_KEY|ORIVELO_AI_TOKEN|FORGE_AI_TOKEN|FORGE_ADMIN_IDS|ORIVELO_ADMIN_IDS)$/i;

export function sanitizeSandboxEnv(env: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(key)) continue;
    if (FORBIDDEN_SANDBOX_ENV_KEYS.test(key)) continue;
    clean[key] = value;
  }
  return clean;
}
