import { events } from "../lib/sse.ts";
import { Problem } from "./security.ts";
export type Turn = { role: "user" | "assistant" | "system"; content: string };
import { runtime, providerCapabilities, resolveModel } from "./providers.ts";
export { runtime };
// Stable, pseudonymous and scoped to Orivelo AI Web. Never send raw email,
// name, IP address, or a browser-supplied end-user identifier.
async function kadoIdentifier(userId: string | undefined) {
  if (
    !userId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      userId,
    )
  )
    throw new Problem(401, "A verified user is required for Kado.");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      "forge-ai-web:xmcbdyslpsnjkkqphpvx:" + userId.toLowerCase(),
    ),
  );
  return (
    "usr_" +
    Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")
  );
}
export function context(turns: Turn[], budget = 12000, query = "") {
  const terms = [
    ...new Set(query.toLowerCase().match(/[\p{L}\p{M}\d]{3,}/gu)),
  ].slice(0, 24);
  const seen = new Set<string>();
  const candidates = turns
    .slice(-48)
    .map(({ role, content }, i, all) => {
      const lower = content.toLowerCase();
      const score =
        (i >= all.length - 2 ? 100 : 0) +
        terms.filter((t) => lower.includes(t)).length;
      return { role, content, i, score };
    })
    .filter((t) => t.role !== "system")
    .sort((a, b) => b.score - a.score || b.i - a.i);
  const selected = [];
  for (const t of candidates) {
    if (budget <= 0 || selected.length >= 16) break;
    const key = t.role + t.content.trim();
    if (seen.has(key) || !t.content.trim()) continue;
    seen.add(key);
    const content = t.content.slice(-Math.min(3000, budget));
    selected.push({ ...t, content });
    budget -= content.length;
  }
  return selected
    .sort((a, b) => a.i - b.i)
    .map(({ role, content }) => ({ role, content }));
}
export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/kado_live_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/sk-or-[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .slice(0, 160);
}

export async function complete(
  messages: Turn[],
  signal: AbortSignal,
  delta: (text: string) => void,
  structured = false,
  userId?: string,
  requestedModel?: string,
) {
  const { url, token, kado, openrouter } = runtime();
  const model = resolveModel(requestedModel);
  const provider = openrouter ? "openrouter" : kado ? "kado" : "legacy";
  signal = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  signal.throwIfAborted();
  const selected = providerCapabilities().find(
    (p) => p.id === provider && p.configured && p.supportsStreaming,
  );
  const bytes = new TextEncoder().encode(JSON.stringify(messages)).length;
  const maxTokens = structured
    ? 1600
    : bytes < 1400
      ? 640
      : bytes < 4000
        ? 1100
        : 1600;
  if (
    !selected ||
    Math.ceil(bytes / 3) + maxTokens > (selected.contextLimit ?? 0)
  )
    throw new Problem(
      413,
      "Shorten the request or attachments to fit the context budget.",
    );
  const safety = kado ? await kadoIdentifier(userId) : undefined;
  console.info("[orivelo:run] upstream_request", {
    provider,
    model,
    structured,
    messageCount: messages.length,
    hasSafetyId: Boolean(safety),
  });
  let response: Response;
  try {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      response = await fetch(url, {
        method: "POST",
        // Fail closed without depending on workerd's fetch_redirect_error flag
        // (only enabled by default starting compatibility_date 2026-12-22).
        redirect: "manual",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          ...(openrouter
            ? {
                "HTTP-Referer": process.env.APP_ORIGIN?.trim() || "https://orivelo.ai",
                "X-Title": "Orivelo AI",
              }
            : {}),
          // Tool-enabled research is a separate upgrade. Keep built-in search off
          // while the workspace advertises text-only execution.
          ...(kado ? { "x-kado-web-search": "off" } : {}),
        },
        signal,
        cache: "no-store",
        body: JSON.stringify({
          model,
          messages,
          ...(safety ? { safety_identifier: safety } : {}),
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: maxTokens,
          ...(structured ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      if (
        attempt ||
        kado ||
        ![502, 503, 504].includes(response.status) ||
        response.headers.has("retry-after")
      )
        break;
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } catch (err) {
    console.error("[orivelo:run] upstream_fetch_error", {
      provider,
      errorName: err instanceof Error ? err.name : "UnknownError",
      detail: sanitizeErrorMessage(err),
    });
    if (signal.aborted) throw signal.reason;
    throw new Problem(502, "Unable to reach the configured AI runtime.");
  }
  console.info("[orivelo:run] upstream_response", {
    provider,
    status: response.status,
    contentType: response.headers.get("content-type"),
    hasBody: Boolean(response.body),
    requestId: response.headers.get("x-request-id"),
    cfRay: response.headers.get("cf-ray"),
  });
  if (response.status >= 300 && response.status < 400)
    throw new Problem(502, "The runtime returned an unexpected redirect.");
  if (response.status === 429) {
    const wait = Number(response.headers.get("retry-after"));
    throw new Problem(
      429,
      wait > 0 && Number.isSafeInteger(wait)
        ? "Rate limited. Retry in " + wait + " seconds."
        : "The runtime is rate limited. Retry later.",
    );
  }
  if (response.status === 401 || response.status === 403)
    throw new Problem(503, "The configured AI runtime could not authenticate.");
  if (!response.ok || !response.body)
    throw new Problem(502, "The runtime could not complete this request.");
  let text = "",
    done = false,
    input: number | null = null,
    output: number | null = null,
    eventCount = 0;
  for await (const data of events(response.body, signal)) {
    if (!data) continue;
    if (data === "[DONE]") {
      done = true;
      break;
    }
    let event: {
      error?: unknown;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      choices?: Array<{ delta?: { content?: unknown } }>;
    };
    try {
      event = JSON.parse(data);
    } catch {
      console.error("[orivelo:run] upstream_sse_parse_error", {
        provider,
        eventCount,
      });
      throw new Problem(502, "The runtime returned an unreadable event.");
    }
    eventCount += 1;
    if (event.error) {
      console.error("[orivelo:run] upstream_sse_error_event", {
        provider,
        eventCount,
      });
      throw new Problem(502, "The runtime returned an error.");
    }
    if (event.usage) {
      input =
        Number.isSafeInteger(event.usage.prompt_tokens) &&
        Number(event.usage.prompt_tokens) >= 0
          ? (event.usage.prompt_tokens as number)
          : null;
      output =
        Number.isSafeInteger(event.usage.completion_tokens) &&
        Number(event.usage.completion_tokens) >= 0
          ? (event.usage.completion_tokens as number)
          : null;
    }
    const chunk = event.choices?.[0]?.delta?.content;
    if (typeof chunk === "string") {
      text += chunk;
      if (text.length > 24000) throw new Problem(502, "Response too long.");
      delta(chunk);
    }
  }
  console.info("[orivelo:run] upstream_stream_complete", {
    provider,
    done,
    eventCount,
    hasText: Boolean(text.trim()),
    textLength: text.length,
    inputTokens: input,
    outputTokens: output,
  });
  if (!done || !text.trim())
    throw new Problem(502, "Incomplete response. Retry when connected.");
  return { text, input, output };
}
