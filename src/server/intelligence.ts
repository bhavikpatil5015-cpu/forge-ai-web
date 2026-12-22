import { events } from "../lib/sse.ts";
import { Problem } from "./security.ts";
export type Turn = { role: "user" | "assistant" | "system"; content: string };
const KADO_ENDPOINT = "https://api.kado.so/v1/chat/completions";
function managedKado(token: string) {
  if (!token.startsWith("kado_live_") || token.startsWith("kado_live_byok_"))
    throw new Problem(503, "A Kado Managed Free key is required.");
  return { url: KADO_ENDPOINT, model: "kado", token, kado: true };
}

export function runtime() {
  // A single configured server-side runtime; no browser keys or automatic fallback.
  const kadoKey = process.env.KADO_API_KEY?.trim();
  if (kadoKey) return managedKado(kadoKey);

  // Preserve explicit legacy runtime configuration (including local fixtures).
  // Never send a Kado key to an alternate endpoint.
  const {
    FORGE_AI_URL: url,
    FORGE_AI_MODEL: model,
    FORGE_AI_TOKEN: token,
  } = process.env;
  if (url === KADO_ENDPOINT && token) return managedKado(token.trim());
  if (token?.startsWith("kado_live_"))
    throw new Problem(503, "Kado credentials require the official Kado endpoint.");
  if (!url || !model || !token || !url.startsWith("https://"))
    throw new Problem(
      503,
      "No authorized AI runtime is configured. Your work can still be saved.",
    );
  return { url, model, token, kado: false };
}

// Stable, pseudonymous and scoped to Orivelo AI Web. Never send raw email,
// name, IP address, or a browser-supplied end-user identifier.
async function kadoIdentifier(userId: string | undefined) {
  if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId))
    throw new Problem(401, "A verified user is required for Kado.");
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("forge-ai-web:xmcbdyslpsnjkkqphpvx:" + userId.toLowerCase()),
  );
  return "usr_" + Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
export function context(turns: Turn[], budget = 12000) {
  const recent: Turn[] = [];
  for (const { role, content } of turns.slice(-16).reverse()) {
    if (role === "system" || budget <= 0) continue;
    recent.unshift({ role, content: content.slice(-budget) });
    budget -= content.length;
  }
  return recent;
}
export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/kado_live_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .slice(0, 160);
}

export async function complete(
  messages: Turn[],
  signal: AbortSignal,
  delta: (text: string) => void,
  structured = false,
  userId?: string,
) {
  const { url, model, token, kado } = runtime();
  const provider = kado ? "kado" : "legacy";
  const safety = kado ? await kadoIdentifier(userId) : undefined;
  console.info("[forge:run] upstream_request", {
    provider,
    model,
    structured,
    messageCount: messages.length,
    hasSafetyId: Boolean(safety),
  });
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      // Fail closed without depending on workerd's fetch_redirect_error flag
      // (only enabled by default starting compatibility_date 2026-12-22).
      redirect: "manual",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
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
        max_tokens: 1600,
        ...(structured ? { response_format: { type: "json_object" } } : {}),
      }),
    });
  } catch (err) {
    console.error("[forge:run] upstream_fetch_error", {
      provider,
      errorName: err instanceof Error ? err.name : "UnknownError",
      detail: sanitizeErrorMessage(err),
    });
    if (signal.aborted) throw err;
    throw new Problem(502, "Unable to reach the configured AI runtime.");
  }
  console.info("[forge:run] upstream_response", {
    provider,
    status: response.status,
    contentType: response.headers.get("content-type"),
    hasBody: Boolean(response.body),
    requestId: response.headers.get("x-request-id"),
    cfRay: response.headers.get("cf-ray"),
  });
  if (response.status >= 300 && response.status < 400)
    throw new Problem(502, "The runtime returned an unexpected redirect.");
  if (response.status === 429)
    throw new Problem(429, "The runtime is rate limited. Retry later.");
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
      console.error("[forge:run] upstream_sse_parse_error", {
        provider,
        eventCount,
      });
      throw new Problem(502, "The runtime returned an unreadable event.");
    }
    eventCount += 1;
    if (event.error) {
      console.error("[forge:run] upstream_sse_error_event", {
        provider,
        eventCount,
      });
      throw new Problem(502, "The runtime returned an error.");
    }
    if (event.usage) {
      input = Number.isSafeInteger(event.usage.prompt_tokens)
        ? (event.usage.prompt_tokens as number)
        : null;
      output = Number.isSafeInteger(event.usage.completion_tokens)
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
  console.info("[forge:run] upstream_stream_complete", {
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
