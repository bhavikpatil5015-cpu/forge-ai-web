/**
 * Orivelo AI — Server-Side OpenRouter ↔ `@cline/agents@0.2.3` Bridge
 *
 * Converts `@cline/agents` `AgentModelRequest` messages & tools directly into
 * Orivelo's existing `complete()` OpenRouter SSE pipeline (enforcing free-only
 * pricing, server-side keys, bounded context, AbortSignal, and 429 backoff).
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
  complete,
  type ToolDefinition,
  type Turn,
} from "./intelligence.ts";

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
 * Build a live server-side `AgentModel` backed by Orivelo's authorized
 * OpenRouter `complete()` pipeline (zero `@cline/llms` bloat).
 */
export function buildOpenRouterClineModel(options: {
  userId?: string;
  requestedModel?: string;
}): AgentModel {
  return {
    async *stream(request: AgentModelRequest): AsyncIterable<AgentModelEvent> {
      const signal = request.signal ?? new AbortController().signal;
      const chunks: string[] = [];
      try {
        const res = await complete(
          toOpenRouterTurns(request),
          signal,
          (text) => chunks.push(text),
          false,
          options.userId,
          options.requestedModel,
          { tools: toOpenRouterTools(request), toolChoice: "auto" },
        );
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
          for (let i = 0; i < res.toolCalls.length; i++) {
            const call = res.toolCalls[i];
            let parsedInput: unknown = {};
            try {
              parsedInput = JSON.parse(call.function.arguments || "{}");
            } catch {
              parsedInput = {};
            }
            yield {
              type: "tool-call-delta",
              index: i,
              toolCallId: call.id,
              toolName: call.function.name,
              input: parsedInput,
            };
          }
          yield { type: "finish", reason: "tool-calls" };
          return;
        }
        yield { type: "finish", reason: "stop" };
      } catch (err) {
        if (signal.aborted) {
          yield { type: "finish", reason: "aborted" };
          return;
        }
        yield {
          type: "finish",
          reason: "error",
          error: err instanceof Error ? err.message : String(err),
          errorClass: classifyProviderError(err),
          errorRetryable: isRetryableProviderError(err),
        };
      }
    },
  };
}
