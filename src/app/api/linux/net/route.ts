import { APK_CHUNK_BYTES, isRangedApk, parseApkOffset, parseApkRange } from "@/lib/linux-engine/artifact-range";
import { identity } from "@/server/auth";
import { bytes, Problem, route } from "@/server/security";
import {
  LINUX_NETWORK_LIMITS,
  validateRedirectTarget,
  validateRelayUrl,
} from "@/lib/linux-engine/security";

/**
 * GET /api/linux/net?url=<encoded-https-url>
 *
 * Phase 2 authenticated, strictly allowlisted HTTPS relay for browser-native
 * Linux package/repository fetches on Cloudflare Workers free tier.
 *
 * Security guarantees:
 * - Authenticated via existing `identity(req)` (no anonymous proxy).
 * - Origin-checked via existing `route()` wrapper.
 * - Strictly GET/HEAD only to `ALLOWED_NETWORK_HOSTS` on HTTPS port 443.
 * - Blocks localhost, loopback, RFC1918, metadata IPs, and IP literals.
 * - Manually follows redirects up to `maxRedirects` re-validating every hop.
 * - Never forwards cookies, authorization headers, or server secrets upstream.
 * - Enforces response size (`8 MiB`) and timeout (`20s`) ceilings.
 */
const RELAY_WINDOW_MS = 60_000;
const RELAY_MAX_PER_WINDOW = 30;
const relayHits = new Map<string, number[]>();

function checkRelayRateLimit(userId: string): void {
  const now = Date.now();
  const cutoff = now - RELAY_WINDOW_MS;
  const recent = (relayHits.get(userId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RELAY_MAX_PER_WINDOW) {
    throw new Problem(429, "Linux relay rate limit reached. Wait a moment before retrying.");
  }
  recent.push(now);
  relayHits.set(userId, recent);
  if (relayHits.size > 500) {
    for (const [key, stamps] of relayHits) {
      if (!stamps.some((ts) => ts > cutoff)) relayHits.delete(key);
    }
  }
}

export const GET = route(async (req) => {
  const { id } = await identity(req);
  checkRelayRateLimit(id);

  const reqUrl = new URL(req.url);
  const targetRaw = reqUrl.searchParams.get("url") ?? "";
  const initial = validateRelayUrl(targetRaw);
  if (!initial.ok || !initial.url) {
    throw new Problem(403, initial.reason ?? "Destination blocked.");
  }
  let currentUrl: URL = initial.url;
  const offsetRaw = reqUrl.searchParams.get("offset");
  const offset = offsetRaw === null ? null : parseApkOffset(offsetRaw);
  if (offsetRaw !== null && (offset === null || !isRangedApk(currentUrl))) {
    throw new Problem(400, "Invalid Alpine artifact range.");
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    LINUX_NETWORK_LIMITS.requestTimeoutMs,
  );
  const onClientAbort = () => controller.abort();
  req.signal.addEventListener("abort", onClientAbort, { once: true });

  try {
    let redirects = 0;
    let upstream: Response | null = null;

    while (redirects <= LINUX_NETWORK_LIMITS.maxRedirects) {
      upstream = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "Orivelo-Linux-Relay/1.0",
          Accept: "*/*",
          ...(offset !== null ? { Range: `bytes=${offset}-${offset + APK_CHUNK_BYTES - 1}`, "Accept-Encoding": "identity" } : {}),
        },
      });

      if (
        upstream.status >= 300 &&
        upstream.status < 400 &&
        upstream.headers.has("location")
      ) {
        if (redirects >= LINUX_NETWORK_LIMITS.maxRedirects) {
          await upstream.body?.cancel().catch(() => undefined);
          throw new Problem(502, "Too many redirects from upstream repository.");
        }
        const next = validateRedirectTarget(
          currentUrl,
          upstream.headers.get("location"),
        );
        await upstream.body?.cancel().catch(() => undefined);
        if (!next.ok || !next.url) {
          throw new Problem(403, next.reason ?? "Redirect target blocked.");
        }
        if (offset !== null && !isRangedApk(next.url)) throw new Problem(403, "Artifact redirect blocked.");
        currentUrl = next.url;
        redirects += 1;
        continue;
      }
      break;
    }

    if (!upstream) {
      throw new Problem(502, "Upstream request failed.");
    }
    if (!upstream.ok) {
      throw new Problem(upstream.status, `Upstream returned HTTP ${upstream.status}.`);
    }

    const contentRange = upstream.headers.get("content-range");
    const range = offset !== null ? parseApkRange(contentRange, offset) : null;
    if (offset !== null && (upstream.status !== 206 || !range)) {
      await upstream.body?.cancel().catch(() => undefined);
      throw new Problem(502, "Upstream did not return a valid bounded artifact range.");
    }
    const payload = await bytes(upstream, LINUX_NETWORK_LIMITS.maxResponseBytes);
    if (range && payload.byteLength !== range.length) throw new Problem(502, "Incomplete artifact range.");
    const contentType =
      upstream.headers.get("content-type") ?? "application/octet-stream";

    return new Response(payload, {
      status: range ? 206 : 200,
      headers: {
        "Content-Type": "application/octet-stream",
        ...(range ? { "Content-Range": contentRange! } : {}),
        "Content-Disposition": "attachment",
        "X-Orivelo-Upstream-Content-Type": contentType,
        "Content-Length": String(payload.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    if (err instanceof Problem) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new Problem(504, "Upstream repository request timed out.");
    }
    throw new Problem(502, "Failed to reach authorized repository.");
  } finally {
    clearTimeout(timer);
    req.signal.removeEventListener("abort", onClientAbort);
  }
});
