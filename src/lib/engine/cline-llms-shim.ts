/**
 * Orivelo AI — Lightweight `@cline/llms` Shim (Workers & Browser Safe)
 *
 * Replaces `@cline/llms@0.2.3` (14.56 MB unpacked with AWS/Vertex/SAP providers)
 * at bundle time via webpack alias in `next.config.ts`.
 *
 * Implements the exact 3 symbols imported by `@cline/agents@0.2.3/dist/index.js`:
 * - `classifyProviderError`
 * - `isRetryableProviderError`
 * - `createGateway`
 *
 * Attribution: Interface matches `@cline/llms@0.2.3` (https://github.com/cline/cline, Apache-2.0).
 */

export type ProviderErrorClass = "context_window_exceeded" | "auth" | "unknown";

export interface GatewayProviderConfig {
  providerId: string;
  apiKey?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  options?: Record<string, unknown>;
}

export interface GatewayProviderSettings {
  options?: Record<string, unknown>;
}

export interface CreateGatewayOptions {
  providerConfigs?: GatewayProviderConfig[];
  telemetry?: unknown;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err ?? "");
  }
}

export function classifyProviderError(error: unknown): ProviderErrorClass {
  const msg = errorText(error).toLowerCase();
  if (
    /context.?window|context.?length|maximum context|too many tokens|prompt is too long|413/.test(
      msg,
    )
  ) {
    return "context_window_exceeded";
  }
  if (
    /\b401\b|\b403\b|unauthorized|forbidden|invalid api key|authentication failed|could not authenticate/.test(
      msg,
    )
  ) {
    return "auth";
  }
  return "unknown";
}

export function isRetryableProviderError(error: unknown): boolean {
  const msg = errorText(error).toLowerCase();
  if (classifyProviderError(error) === "auth") return false;
  return /\b429\b|\b502\b|\b503\b|\b504\b|rate.?limit|timeout|timed out|overloaded|network|econnreset|temporarily unavailable/.test(
    msg,
  );
}

/**
 * Minimal gateway stub. Orivelo constructs its own OpenRouter `AgentModel`
 * directly and passes `{ model }` to `createAgentRuntime`, so this gateway
 * fails loudly instead of silently routing to any unintended provider.
 */
export function createGateway(options?: CreateGatewayOptions) {
  void options;
  return {
    createAgentModel(target: { providerId: string; modelId: string }) {
      return {
        async *stream() {
          yield {
            type: "finish" as const,
            reason: "error" as const,
            error: `Direct @cline/llms gateway for "${target.providerId}/${target.modelId}" is disabled in Orivelo. Use createOriveloOpenRouterModel() instead.`,
            errorClass: "unknown" as const,
            errorRetryable: false,
          };
        },
      };
    },
  };
}
