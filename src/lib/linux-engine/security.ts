/**
 * Orivelo Linux Engine — Phase 2 Network & Package Security Policy
 *
 * Strict defense-in-depth rules shared by client and Cloudflare Workers relay:
 * - Zero unrestricted public proxy: ONLY explicitly allowlisted package/repo
 *   HTTPS origins on port 443 are permitted.
 * - Blocks localhost, loopback, RFC1918 private ranges, link-local/metadata
 *   endpoints (169.254.169.254, fd00::/8, fe80::/10, etc.), and IP literals.
 * - Validates redirects manually so an allowlisted origin cannot bounce a
 *   request to an internal or unauthorized host (SSRF / DNS rebinding guard).
 * - Enforces byte, concurrency, and timeout ceilings.
 */

export const LINUX_NETWORK_LIMITS = {
  /** Hard per-request response body limit (8 MiB — safe on CF Workers free tier). */
  maxResponseBytes: 8 * 1024 * 1024,
  /** Maximum HTTP redirects followed with full allowlist re-validation. */
  maxRedirects: 3,
  /** Per-request timeout (ms). */
  requestTimeoutMs: 20_000,
  /** Maximum concurrent relay requests per browser session. */
  maxConcurrentRequests: 4,
  /** Maximum package cache storage in IndexedDB/OPFS (64 MiB). */
  maxPackageCacheBytes: 64 * 1024 * 1024,
  /** Maximum single cached package artifact (32 MiB). */
  maxCachedArtifactBytes: 32 * 1024 * 1024,
  /** Maximum session bandwidth budget hint (100 MiB/hour). */
  maxHourlyBandwidthBytes: 100 * 1024 * 1024,
} as const;

/**
 * Explicitly allowlisted public HTTPS hosts for Phase 2 Linux package
 * repositories and public read-only Git/source downloads.
 */
export const ALLOWED_NETWORK_HOSTS: ReadonlySet<string> = new Set([
  "dl-cdn.alpinelinux.org",
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "github.com",
  "codeload.github.com",
  "raw.githubusercontent.com",
  "i.copy.sh",
]);

/**
 * Returns true if the hostname is an IPv4/IPv6 literal or a private/local name
 * that must never be reached by the relay.
 */
export function isPrivateOrLiteralHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }
  // Reject IPv4 literals outright (prevents private CIDR / 169.254.169.254 / hex-obfuscated IPs).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^\d+$/.test(host)) {
    return true;
  }
  // Reject IPv6 literals outright.
  if (host.includes(":")) {
    return true;
  }
  return false;
}

export interface UrlValidationResult {
  ok: boolean;
  url?: URL;
  reason?: string;
}

/**
 * Validates that a target URL is strictly HTTPS (port 443), non-literal,
 * non-private, credential-free, and on `ALLOWED_NETWORK_HOSTS`.
 */
export function validateRelayUrl(
  rawUrl: string,
  allowedHosts: ReadonlySet<string> = ALLOWED_NETWORK_HOSTS,
): UrlValidationResult {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, reason: "URL is required." };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL syntax." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Only HTTPS URLs are permitted by the relay." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Embedded credentials in URLs are forbidden." };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, reason: "Only standard HTTPS port 443 is permitted." };
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLiteralHost(host)) {
    return { ok: false, reason: "Private, loopback, metadata, and IP-literal hosts are blocked." };
  }
  if (!allowedHosts.has(host)) {
    return {
      ok: false,
      reason: `Host "${host}" is not on the authorized package/repository allowlist.`,
    };
  }
  return { ok: true, url: parsed };
}

/**
 * Validates a package identifier (apk / npm / pip) against shell injection
 * characters and path traversal sequences.
 */
export function validatePackageName(name: string): string | null {
  if (typeof name !== "string") return null;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 100) return null;
  // Allow scoped npm names (@scope/pkg) and standard apk/pip identifiers.
  if (!/^(@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._+-]*$/i.test(trimmed)) return null;
  if (trimmed.includes("..")) return null;
  return trimmed;
}

/**
 * Resolves a redirect `Location` header relative to the current URL and
 * re-validates it against the exact same allowlist and SSRF policy.
 */
export function validateRedirectTarget(
  currentUrl: URL,
  locationHeader: string | null,
  allowedHosts: ReadonlySet<string> = ALLOWED_NETWORK_HOSTS,
): UrlValidationResult {
  if (!locationHeader) {
    return { ok: false, reason: "Redirect response missing Location header." };
  }
  let resolved: string;
  try {
    resolved = new URL(locationHeader, currentUrl).toString();
  } catch {
    return { ok: false, reason: "Malformed redirect Location header." };
  }
  return validateRelayUrl(resolved, allowedHosts);
}
