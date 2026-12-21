import { events } from "../lib/sse.ts";
import { Problem } from "./security.ts";
export type Turn = { role: "user" | "assistant" | "system"; content: string };
export function runtime() {
  const {
    FORGE_AI_URL: url,
    FORGE_AI_MODEL: model,
    FORGE_AI_TOKEN: token,
  } = process.env;
  if (!url || !model || !token || !url.startsWith("https://"))
    throw new Problem(
      503,
      "No authorized AI runtime is configured. Your work can still be saved.",
    );
  return { url, model, token };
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
export async function complete(
  messages: Turn[],
  signal: AbortSignal,
  delta: (text: string) => void,
  structured = false,
) {
  const { url, model, token } = runtime();
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    signal,
    cache: "no-store",
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 1600,
      ...(structured ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (response.status === 429)
    throw new Problem(429, "The runtime is rate limited. Retry later.");
  if (!response.ok || !response.body)
    throw new Problem(502, "The runtime could not complete this request.");
  let text = "",
    done = false,
    input: number | null = null,
    output: number | null = null;
  for await (const data of events(response.body, signal)) {
    if (data === "[DONE]") {
      done = true;
      break;
    }
    const event = JSON.parse(data);
    if (event.error) throw new Problem(502, "The runtime returned an error.");
    if (event.usage) {
      input = Number.isSafeInteger(event.usage.prompt_tokens)
        ? event.usage.prompt_tokens
        : null;
      output = Number.isSafeInteger(event.usage.completion_tokens)
        ? event.usage.completion_tokens
        : null;
    }
    const chunk = event.choices?.[0]?.delta?.content;
    if (typeof chunk === "string") {
      text += chunk;
      if (text.length > 24000) throw new Problem(502, "Response too long.");
      delta(chunk);
    }
  }
  if (!done || !text.trim())
    throw new Problem(502, "Incomplete response. Retry when connected.");
  return { text, input, output };
}
