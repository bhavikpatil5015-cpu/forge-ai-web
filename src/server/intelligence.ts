import { events } from "../lib/sse.ts";
import { summarizeConversationHistory } from "../lib/engine/conversation-budget.ts";
import { Problem } from "./security.ts";
export type ToolCallRecord = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
export type ToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};
export type Turn = {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: ToolCallRecord[];
};
import { runtime, providerCapabilities, resolveModel, isOpenRouterFreeOnly } from "./providers.ts";
import { getCachedModelsSnapshot } from "./model-registry.ts";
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
  const cleanTurns = turns.filter(
    (t): t is { role: "user" | "assistant"; content: string } =>
      (t.role === "user" || t.role === "assistant") && Boolean(t.content.trim()),
  );
  const terms = [
    ...new Set(query.toLowerCase().match(/[\p{L}\p{M}\d]{3,}/gu)),
  ].slice(0, 24);
  const seen = new Set<string>();
  const candidates = cleanTurns
    .slice(-48)
    .map(({ role, content }, i, all) => {
      const lower = content.toLowerCase();
      const score =
        (i >= all.length - 2 ? 100 : 0) +
        terms.filter((t) => lower.includes(t)).length;
      return { role, content, i, score };
    })
    .sort((a, b) => b.score - a.score || b.i - a.i);
  const selected = [];
  for (const t of candidates) {
    if (budget <= 0 || selected.length >= 16) break;
    const key = t.role + t.content.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const content = t.content.slice(-Math.min(3000, budget));
    selected.push({ ...t, content });
    budget -= content.length;
  }
  const ordered = selected
    .sort((a, b) => a.i - b.i)
    .map(({ role, content }) => ({ role, content }));
  const droppedTurns = cleanTurns.slice(
    0,
    Math.max(0, cleanTurns.length - ordered.length),
  );
  if (droppedTurns.length > 0 && budget > 256) {
    const compacted = summarizeConversationHistory(
      [...droppedTurns, ...ordered],
      Math.max(400, Math.floor((budget + 2000) / 4)),
    );
    if (compacted.summary) {
      return [
        { role: "user" as const, content: compacted.summary.slice(0, 600) },
        ...ordered,
      ];
    }
  }
  return ordered;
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
  options?: {
    tools?: ToolDefinition[];
    toolChoice?: "auto" | "none";
  },
) {
  const { url, token, kado, openrouter } = runtime();
  const cachedCatalog = openrouter
    ? getCachedModelsSnapshot(isOpenRouterFreeOnly())?.models
    : undefined;
  const model = resolveModel(requestedModel, cachedCatalog);
  const provider = openrouter ? "openrouter" : kado ? "kado" : "legacy";
  signal = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  signal.throwIfAborted();
  const selected = providerCapabilities().find(
    (p) => p.id === provider && p.configured && p.supportsStreaming,
  );
  const bytes = new TextEncoder().encode(JSON.stringify(messages)).length;
  const enableTools =
    !kado &&
    Boolean(options?.tools?.length) &&
    !structured;
  const maxTokens = structured
    ? 2048
    : enableTools
      ? 4096
      : bytes < 1400
        ? 1200
        : bytes < 4000
          ? 2048
          : 3072;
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
    toolCount: enableTools ? options!.tools!.length : 0,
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
                "HTTP-Referer":
                  process.env.APP_ORIGIN?.trim() ||
                  "https://orivelo-ai-web.forgeai08.workers.dev",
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
          ...(enableTools
            ? {
                tools: options!.tools,
                tool_choice: options?.toolChoice ?? "auto",
              }
            : {}),
        }),
      });
      const retryAfterRaw = Number(response.headers.get("retry-after"));
      const canRetryRateLimit =
        !kado &&
        attempt === 0 &&
        response.status === 429 &&
        Number.isFinite(retryAfterRaw) &&
        retryAfterRaw > 0 &&
        retryAfterRaw <= 3;
      const canRetryTransient =
        !kado &&
        attempt === 0 &&
        [502, 503, 504].includes(response.status) &&
        !response.headers.has("retry-after");
      if (!canRetryRateLimit && !canRetryTransient) break;
      await response.body?.cancel();
      const delayMs = canRetryRateLimit ? retryAfterRaw * 1000 : 250;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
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
  if (!response.ok || !response.body) {
    let errorCode: string | null = null;
    let detail = "";
    try {
      const rawErr = (await response.text()).slice(0, 512);
      if (rawErr) {
        try {
          const parsedErr = JSON.parse(rawErr) as {
            error?: { code?: unknown; message?: unknown; type?: unknown };
          };
          errorCode =
            typeof parsedErr?.error?.code === "string" || typeof parsedErr?.error?.code === "number"
              ? String(parsedErr.error.code)
              : typeof parsedErr?.error?.type === "string"
                ? parsedErr.error.type
                : null;
          detail = sanitizeErrorMessage(
            typeof parsedErr?.error?.message === "string"
              ? parsedErr.error.message
              : rawErr,
          );
        } catch {
          detail = sanitizeErrorMessage(rawErr);
        }
      }
    } catch {
      // Ignore unreadable upstream error body.
    }
    console.error("[orivelo:run] upstream_error_detail", {
      provider,
      model,
      status: response.status,
      errorCode,
      detail: detail || null,
      openRouterKeyConfigured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      toolCount: enableTools ? options!.tools!.length : 0,
      requestId: response.headers.get("x-request-id"),
      cfRay: response.headers.get("cf-ray"),
    });
    if (response.status === 402) {
      throw new Problem(402, "Free-only mode blocked a model requiring credits.");
    }
    if (response.status === 404) {
      throw new Problem(
        502,
        `Selected free model (${model}) is no longer available on the provider.`,
      );
    }
    if (response.status === 400 && /tool|function/i.test(detail)) {
      throw new Problem(
        502,
        `Selected free model (${model}) rejected tool-calling parameters.`,
      );
    }
    throw new Problem(
      502,
      detail
        ? `The runtime could not complete this request (${response.status}: ${detail}).`
        : `The runtime could not complete this request (HTTP ${response.status}).`,
    );
  }
  let text = "",
    done = false,
    input: number | null = null,
    output: number | null = null,
    eventCount = 0;
  const toolCallMap = new Map<number, ToolCallRecord>();
  for await (const data of events(response.body, signal)) {
    if (!data) continue;
    if (data === "[DONE]") {
      done = true;
      break;
    }
    let event: {
      error?: unknown;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      choices?: Array<{
        finish_reason?: unknown;
        delta?: {
          content?: unknown;
          tool_calls?: Array<{
            index?: unknown;
            id?: unknown;
            type?: unknown;
            function?: { name?: unknown; arguments?: unknown };
          }>;
        };
      }>;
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
    const choice = event.choices?.[0];
    const chunk = choice?.delta?.content;
    if (typeof chunk === "string") {
      text += chunk;
      if (text.length > 24000) throw new Problem(502, "Response too long.");
      delta(chunk);
    }
    if (Array.isArray(choice?.delta?.tool_calls)) {
      for (const tc of choice.delta.tool_calls) {
        const idx =
          typeof tc.index === "number" && Number.isInteger(tc.index) && tc.index >= 0
            ? tc.index
            : 0;
        const existing = toolCallMap.get(idx) ?? {
          id: typeof tc.id === "string" && tc.id ? tc.id : `call_${idx}`,
          type: "function" as const,
          function: { name: "", arguments: "" },
        };
        if (typeof tc.id === "string" && tc.id) existing.id = tc.id;
        if (typeof tc.function?.name === "string") {
          existing.function.name += tc.function.name;
        }
        if (typeof tc.function?.arguments === "string") {
          existing.function.arguments += tc.function.arguments;
        }
        if (existing.function.arguments.length > 32768) {
          throw new Problem(502, "Tool call arguments exceeded safe limit.");
        }
        toolCallMap.set(idx, existing);
      }
    }
    if (choice?.finish_reason === "tool_calls") {
      done = true;
    }
  }
  const toolCalls = [...toolCallMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call]) => call)
    .filter((call) => call.function.name.trim().length > 0);
  console.info("[orivelo:run] upstream_stream_complete", {
    provider,
    done,
    eventCount,
    hasText: Boolean(text.trim()),
    textLength: text.length,
    toolCallCount: toolCalls.length,
    inputTokens: input,
    outputTokens: output,
  });
  if (!done || (!text.trim() && toolCalls.length === 0))
    throw new Problem(502, "Incomplete response. Retry when connected.");
  return toolCalls.length
    ? { text, input, output, toolCalls }
    : { text, input, output };
}
