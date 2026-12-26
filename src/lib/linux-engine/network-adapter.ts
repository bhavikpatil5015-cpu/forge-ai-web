/**
 * Orivelo Linux Engine — Phase 2 Authenticated HTTPS Relay Adapter
 *
 * Connects the browser Linux engine to `/api/linux/net` (authenticated,
 * origin-checked, strictly allowlisted Cloudflare Workers HTTPS relay).
 *
 * Guarantees:
 * - Zero unrestricted public proxy.
 * - Enforces concurrency limits, request timeouts, byte limits, and hourly
 *   bandwidth tracking.
 * - Honestly reports that raw TCP/UDP/ICMP sockets are unavailable on
 *   Cloudflare Workers free tier; supports HTTPS package & repo fetches.
 */

import { APK_CHUNK_BYTES, isRangedApk, parseApkRange, parseApkOffset } from "./artifact-range.ts";
import {
  ALLOWED_NETWORK_HOSTS,
  LINUX_NETWORK_LIMITS,
  validateRelayUrl,
} from "./security.ts";
import type {
  LinuxNetworkAdapter,
  LinuxNetworkCapabilities,
  LinuxNetworkRelayConfig,
} from "./types.ts";

export interface RelayFetchResult {
  ok: boolean;
  status: number;
  contentType: string | null;
  data?: ArrayBuffer;
  bytes: number;
  error?: string;
  contentRange?: string | null;
}

export interface NetworkUsageStats {
  requestCount: number;
  bytesTransferred: number;
  activeRequests: number;
  errors: number;
  windowStartedAt: number;
}

export class OriveloRelayNetworkAdapter implements LinuxNetworkAdapter {
  readonly mode = "wss-relay" as const;
  private readonly relayEndpoint: string;
  private readonly userId?: string;
  private activeRequests = 0;
  private requestCount = 0;
  private bytesTransferred = 0;
  private errors = 0;
  private windowStartedAt = Date.now();
  private connected = false;

  constructor(relayEndpoint = "/api/linux/net", userId?: string) {
    if (relayEndpoint !== "/api/linux/net") throw new Error("Linux relay must use the same-origin endpoint.");
    this.relayEndpoint = relayEndpoint;
    this.userId = userId;
  }

  getCapabilities(): LinuxNetworkCapabilities {
    return {
      mode: this.connected ? "wss-relay" : "disabled",
      available: this.connected,
      supportsDns: false, // Host resolves allowlisted HTTPS; no guest DNS socket.
      supportsHttps: this.connected,
      supportsPackageManagers: {
        apk: false, // Requires Alpine x86 guest image (Buildroot 5.6.15 has no apk)
        apt: false,
        npm: false, // Requires Node.js inside guest or Daytona fallback
        pip: false, // Requires Python 3 inside guest or Daytona fallback
        git: false, // Requires Git inside guest or Daytona fallback
      },
      reason:
        "Allowlisted HTTPS relay (/api/linux/net) available for authenticated package/repo fetches on Cloudflare Workers free tier. Raw TCP/UDP/NAT sockets are unsupported.",
    };
  }

  async connect(config: LinuxNetworkRelayConfig): Promise<{ ok: boolean; error?: string }> {
    if (config.allowPublicTargets) {
      return {
        ok: false,
        error: "Unrestricted public proxy access is permanently forbidden.",
      };
    }
    this.connected = true;
    return { ok: true };
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  getStats(): NetworkUsageStats {
    return {
      requestCount: this.requestCount,
      bytesTransferred: this.bytesTransferred,
      activeRequests: this.activeRequests,
      errors: this.errors,
      windowStartedAt: this.windowStartedAt,
    };
  }

  /** Assemble only bounded signed APK artifacts; APK verifies final signature. */
  async fetchArtifact(url: string, signal?: AbortSignal): Promise<RelayFetchResult> {
    let merged: Uint8Array<ArrayBuffer> | null = null;
    let total = 0;
    for (let offset = 0; ; offset += APK_CHUNK_BYTES) {
      const result = await this.fetchAllowed(url, { signal, offset });
      if (!result.ok || !result.data) return result;
      const range = parseApkRange(result.contentRange ?? null, offset);
      if (result.status !== 206 || !range || result.data.byteLength !== range.length || (total && total !== range.total)) {
        return { ok: false, status: 502, bytes: 0, contentType: null, error: "Invalid or incomplete APK range." };
      }
      total = range.total;
      merged ??= new Uint8Array(total);
      merged.set(new Uint8Array(result.data), offset);
      if (offset + range.length === total) {
        return { ok: true, status: 200, data: merged.buffer, bytes: total, contentType: "application/octet-stream" };
      }
    }
  }

  /**
   * Fetches an allowlisted HTTPS package or public repository resource via
   * `/api/linux/net` with strict SSRF, timeout, concurrency, and quota guards.
   */
  async fetchAllowed(
    targetUrl: string,
    options?: { signal?: AbortSignal; timeoutMs?: number; offset?: number },
  ): Promise<RelayFetchResult> {
    if (options?.signal?.aborted) return { ok: false, status: 499, contentType: null, bytes: 0, error: "Relay request cancelled." };
    const check = validateRelayUrl(targetUrl, ALLOWED_NETWORK_HOSTS);
    if (!check.ok || !check.url) {
      this.errors += 1;
      return {
        ok: false,
        status: 403,
        contentType: null,
        bytes: 0,
        error: check.reason ?? "URL blocked by security policy.",
      };
    }

    if (options?.offset !== undefined && (!isRangedApk(check.url) || parseApkOffset(String(options.offset)) === null)) {
      return { ok: false, status: 400, contentType: null, bytes: 0, error: "Invalid artifact range." };
    }
    if (!this.userId) {
      return { ok: false, status: 401, contentType: null, bytes: 0, error: "An authenticated account is required for relay requests." };
    }

    // Reset hourly bandwidth window
    if (Date.now() - this.windowStartedAt > 3_600_000) {
      this.windowStartedAt = Date.now();
      this.bytesTransferred = 0;
    }
    if (this.bytesTransferred >= LINUX_NETWORK_LIMITS.maxHourlyBandwidthBytes) {
      this.errors += 1;
      return {
        ok: false,
        status: 429,
        contentType: null,
        bytes: 0,
        error: "Hourly session bandwidth limit reached.",
      };
    }
    if (this.activeRequests >= LINUX_NETWORK_LIMITS.maxConcurrentRequests) {
      this.errors += 1;
      return {
        ok: false,
        status: 429,
        contentType: null,
        bytes: 0,
        error: "Too many concurrent relay requests.",
      };
    }

    const controller = new AbortController();
    const timeoutMs = Math.min(
      LINUX_NETWORK_LIMITS.requestTimeoutMs,
      options?.timeoutMs ?? LINUX_NETWORK_LIMITS.requestTimeoutMs,
    );
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onParentAbort, { once: true });

    this.activeRequests += 1;
    this.requestCount += 1;

    try {
      const res = await fetch(
        `${this.relayEndpoint}?url=${encodeURIComponent(check.url.toString())}${options?.offset === undefined ? "" : "&offset=" + options.offset}`,
        {
          method: "GET",
          credentials: "same-origin",
          redirect: "error",
          headers: { "x-forge-user": this.userId },
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        this.errors += 1;
        await res.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          status: res.status,
          contentType: res.headers.get("content-type"),
          bytes: 0,
          error: `Relay returned HTTP ${res.status}`,
        };
      }
      // Bound downloads before buffering, even if the upstream omits Content-Length.
      const limit = Math.min(LINUX_NETWORK_LIMITS.maxResponseBytes,
        LINUX_NETWORK_LIMITS.maxHourlyBandwidthBytes - this.bytesTransferred);
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (Number(res.headers.get("content-length")) > limit || !res.body) {
        await res.body?.cancel();
        return { ok: false, status: 413, contentType: null, bytes: 0, error: "Relay response exceeded byte budget or was empty." };
      }
      const reader = res.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          this.bytesTransferred += value.byteLength;
          if (size > limit || this.bytesTransferred > LINUX_NETWORK_LIMITS.maxHourlyBandwidthBytes) {
            await reader.cancel();
            return { ok: false, status: 413, contentType: null, bytes: 0, error: "Relay response exceeded byte budget." };
          }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
      const data = merged.buffer;
      if (data.byteLength > LINUX_NETWORK_LIMITS.maxResponseBytes) {
        this.errors += 1;
        return {
          ok: false,
          status: 413,
          contentType: res.headers.get("content-type"),
          bytes: 0,
          error: "Relay response exceeded max byte limit.",
        };
      }

      return {
        ok: true,
        status: res.status,
        contentType: res.headers.get("content-type"),
        data,
        contentRange: res.headers.get("content-range"),
        bytes: data.byteLength,
      };
    } catch (err) {
      this.errors += 1;
      return {
        ok: false,
        status: 502,
        contentType: null,
        bytes: 0,
        error: err instanceof Error ? err.message : "Relay fetch failed.",
      };
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onParentAbort);
      this.activeRequests = Math.max(0, this.activeRequests - 1);
    }
  }
}
