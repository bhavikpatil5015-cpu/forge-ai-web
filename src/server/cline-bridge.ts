/**
 * Orivelo AI — Server-Side OpenRouter ↔ `@cline/agents@0.2.3` Bridge
 *
 * Converts `@cline/agents` `AgentModelRequest` messages & tools directly into
 * Orivelo's existing `complete()` OpenRouter SSE pipeline (enforcing free-only
 * pricing, server-side keys, bounded context, AbortSignal, 429 backoff,
 * malformed tool-call safety, duplicate tool-call suppression, and bounded
 * free-model fallback).
 */

import type {
  AgentMessage,
  AgentModel,
  AgentModelRequest,
} from "@cline/agents";

type AgentModelEvent =
  ReturnType<AgentModel["stream"]> extends
    | AsyncIterable<infer E>
    | Promise<AsyncIterable<infer E>>
    ? E
    : never;
import {
  classifyProviderError,
  isRetryableProviderError,
} from "../lib/engine/cline-llms-shim.ts";
import {
  isFreeModelId,
  type ModelOption,
} from "../lib/models.ts";
import { getCachedModelsSnapshot } from "./model-registry.ts";
import {
  classifyPrompt,
  rankEligibleModels,
} from "../lib/route-engine.ts";
import {
  complete,
  type ToolDefinition,
  type Turn,
} from "./intelligence.ts";
import { isOpenRouterFreeOnly } from "./providers.ts";
import { classifyRouteError, globalRouteTelemetry } from "./route-engine.ts";

function extractPartsText(message: AgentMessage): string {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
        return part.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function toOpenRouterTurns(request: AgentModelRequest): Turn[] {
  const turns: Turn[] = [];
  if (request.systemPrompt?.trim()) {
    turns.push({ role: "system", content: request.systemPrompt.trim() });
  }
  for (const msg of request.messages) {
    if (msg.role === "user") {
      turns.push({ role: "user", content: extractPartsText(msg) });
      continue;
    }
    if (msg.role === "assistant") {
      const toolCalls = Array.isArray(msg.content)
        ? msg.content
            .filter(
              (p): p is { type: "tool-call"; toolCallId: string; toolName: string; input: unknown } =>
                Boolean(p && typeof p === "object" && "type" in p && p.type === "tool-call"),
            )
            .map((p) => ({
              id: p.toolCallId,
              type: "function" as const,
              function: {
                name: p.toolName,
                arguments: JSON.stringify(p.input ?? {}),
              },
            }))
        : [];
      turns.push({
        role: "assistant",
        content: extractPartsText(msg),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }
    if (msg.role === "tool" && Array.isArray(msg.content)) {
      for (const p of msg.content) {
        if (
          p &&
          typeof p === "object" &&
          "type" in p &&
          p.type === "tool-result" &&
          "toolCallId" in p
        ) {
          const out =
            "output" in p
              ? typeof p.output === "string"
                ? p.output
                : JSON.stringify(p.output)
              : "";
          turns.push({
            role: "tool",
            tool_call_id: String(p.toolCallId),
            content: out,
          });
        }
      }
    }
  }
  return turns;
}

function toOpenRouterTools(request: AgentModelRequest): ToolDefinition[] {
  return request.tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}

/**
 * Picks the highest-ranked verified free fallback model with tool-calling
 * support when the primary free model fails transiently or is rate-limited.
 * Never returns a paid model.
 */
export function selectFreeFallbackModel(
  failedModel?: string,
  requireTools = true,
  catalog?: readonly ModelOption[],
): string | null {
  const effectiveCatalog =
    catalog ?? getCachedModelsSnapshot(true)?.models ?? [];
  const classification = {
    ...classifyPrompt({ prompt: "fix bug and update project code" }),
    requiresTools: requireTools,
  };
  const excludeIds = new Set<string>(failedModel ? [failedModel] : []);
  const { ranked } = rankEligibleModels(effectiveCatalog, classification, {
    freeOnly: true,
    excludeIds,
    tracker: globalRouteTelemetry,
  });
  const top = ranked[0]?.model;
  if (top && isFreeModelId(top.id)) return top.id;
  return null;
}

/**
 * Safely parses tool-call JSON arguments without throwing or silently
 * dropping malformed call diagnostics.
 */
export function parseToolArgumentsSafely(raw: string): {
  ok: boolean;
  input: unknown;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, input: {} };
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        input: {},
        error: "Tool call arguments must be a JSON object.",
      };
    }
    return { ok: true, input: parsed };
  } catch (err) {
    return {
      ok: false,
      input: {},
      error: err instanceof Error ? err.message : "Malformed tool JSON arguments.",
    };
  }
}

/**
 * Build a live server-side `AgentModel` backed by Orivelo's authorized
 * OpenRouter `complete()` pipeline (zero `@cline/llms` bloat).
 */
export function buildOpenRouterClineModel(options: {
  userId?: string;
  requestedModel?: string;
  allowFreeFallback?: boolean;
  catalog?: readonly ModelOption[];
}): AgentModel {
  const freeOnly = isOpenRouterFreeOnly();
  const seenToolCallIds = new Set<string>();
  const catalog =
    options.catalog ?? getCachedModelsSnapshot(freeOnly)?.models ?? [];

  return {
    async *stream(request: AgentModelRequest): AsyncIterable<AgentModelEvent> {
      const signal = request.signal ?? new AbortController().signal;
      const turns = toOpenRouterTurns(request);
      const tools = toOpenRouterTools(request);
      const candidates: Array<string | undefined> = [options.requestedModel];
      if (options.allowFreeFallback !== false) {
        const tried = new Set<string>(
          options.requestedModel ? [options.requestedModel] : [],
        );
        for (let i = 0; i < 3; i++) {
          const fb = selectFreeFallbackModel(
            Array.from(tried).at(-1),
            tools.length > 0,
            catalog.filter((m) => !tried.has(m.id)),
          );
          if (!fb || tried.has(fb)) break;
          if (freeOnly && !isFreeModelId(fb)) break;
          tried.add(fb);
          candidates.push(fb);
        }
      }

      let lastErr: unknown = null;
      for (let attempt = 0; attempt < candidates.length; attempt++) {
        const modelId = candidates[attempt];
        if (freeOnly && modelId && !isFreeModelId(modelId)) {
          yield {
            type: "finish",
            reason: "error",
            error: "Free-only mode blocked non-free fallback model.",
            errorClass: "auth",
            errorRetryable: false,
          };
          return;
        }
        const chunks: string[] = [];
        const attemptStart = Date.now();
        try {
          const res = await complete(
            turns,
            signal,
            (text) => chunks.push(text),
            false,
            options.userId,
            modelId,
            { tools, toolChoice: tools.length ? "auto" : "none" },
          );
          if (modelId) {
            globalRouteTelemetry.record({
              modelId,
              category: "software_development",
              success: true,
              latencyMs: Date.now() - attemptStart,
              toolCallAttempted: tools.length > 0,
              toolCallSucceeded: tools.length > 0 ? true : undefined,
            });
          }
          for (const chunk of chunks) {
            yield { type: "text-delta", text: chunk };
          }
          if (res.input !== null || res.output !== null) {
            yield {
              type: "usage",
              usage: {
                inputTokens: res.input ?? 0,
                outputTokens: res.output ?? 0,
              },
            };
          }
          if (res.toolCalls?.length) {
            let emittedCount = 0;
            const malformedErrors: string[] = [];
            for (let i = 0; i < res.toolCalls.length; i++) {
              const call = res.toolCalls[i];
              if (seenToolCallIds.has(call.id)) continue;
              seenToolCallIds.add(call.id);
              const parsed = parseToolArgumentsSafely(call.function.arguments || "{}");
              if (!parsed.ok) {
                malformedErrors.push(`${call.function.name}: ${parsed.error}`);
                continue;
              }
              yield {
                type: "tool-call-delta",
                index: emittedCount,
                toolCallId: call.id,
                toolName: call.function.name,
                input: parsed.input,
              };
              emittedCount += 1;
            }
            if (malformedErrors.length > 0 && emittedCount === 0) {
              yield {
                type: "finish",
                reason: "error",
                error: `Malformed tool call arguments: ${malformedErrors.join("; ")}`,
                errorClass: "unknown",
                errorRetryable: false,
              };
              return;
            }
            if (emittedCount > 0) {
              yield { type: "finish", reason: "tool-calls" };
              return;
            }
          }
          yield { type: "finish", reason: "stop" };
          return;
        } catch (err) {
          if (signal.aborted) {
            yield { type: "finish", reason: "aborted" };
            return;
          }
          if (modelId) {
            const info = classifyRouteError(err);
            globalRouteTelemetry.record({
              modelId,
              category: "software_development",
              success: false,
              latencyMs: Date.now() - attemptStart,
              toolCallAttempted: tools.length > 0,
              toolCallSucceeded: tools.length > 0 ? false : undefined,
              errorCategory: info.category,
              retryAfterSeconds: info.retryAfterSeconds,
              fallbackTriggered: attempt < candidates.length - 1,
            });
          }
          lastErr = err;
          if (!isRetryableProviderError(err) || attempt === candidates.length - 1) {
            break;
          }
        }
      }
      yield {
        type: "finish",
        reason: "error",
        error: lastErr instanceof Error ? lastErr.message : String(lastErr),
        errorClass: classifyProviderError(lastErr),
        errorRetryable: isRetryableProviderError(lastErr),
      };
    },
  };
}
