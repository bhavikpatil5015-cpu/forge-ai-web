import { Problem } from "./security.ts";
import {
  DEFAULT_OPENROUTER_MODEL,
  isFreeModelId,
  validateModelSelection,
  type ModelOption,
} from "../lib/models.ts";

const KADO_ENDPOINT = "https://api.kado.so/v1/chat/completions";
const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

export function isOpenRouterFreeOnly(): boolean {
  return process.env.ORIVELO_OPENROUTER_FREE_ONLY !== "0";
}

function managedOpenRouter(token: string) {
  const clean = token.trim();
  if (!clean.startsWith("sk-or-") && clean.length < 16) {
    throw new Problem(503, "A valid OpenRouter API key is required.");
  }
  const freeOnly = isOpenRouterFreeOnly();
  const configuredModel = process.env.OPENROUTER_MODEL?.trim();
  const model = configuredModel || DEFAULT_OPENROUTER_MODEL;
  if (freeOnly && !isFreeModelId(model)) {
    throw new Problem(
      503,
      "OpenRouter free-only mode requires a :free model identifier.",
    );
  }
  return {
    url: OPENROUTER_ENDPOINT,
    model,
    token: clean,
    kado: false,
    openrouter: true,
    freeOnly,
  };
}

function managedKado(token: string) {
  if (!token.startsWith("kado_live_") || token.startsWith("kado_live_byok_"))
    throw new Problem(503, "A Kado Managed Free key is required.");
  return {
    url: KADO_ENDPOINT,
    model: "kado",
    token,
    kado: true,
    openrouter: false,
    freeOnly: true,
  };
}

export function runtime() {
  // Priority 1: OpenRouter (Phase 4 primary inference provider, free-only by default).
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) return managedOpenRouter(openRouterKey);

  // Priority 2: Kado Managed Free (preserved for backward compatibility).
  const kadoKey = process.env.KADO_API_KEY?.trim();
  if (kadoKey) return managedKado(kadoKey);

  // Priority 3: Explicit legacy runtime configuration (including local fixtures).
  // Never send a Kado or OpenRouter key to an alternate endpoint.
  const url = process.env.ORIVELO_AI_URL ?? process.env.FORGE_AI_URL;
  const model = process.env.ORIVELO_AI_MODEL ?? process.env.FORGE_AI_MODEL;
  const token = process.env.ORIVELO_AI_TOKEN ?? process.env.FORGE_AI_TOKEN;
  if (url === OPENROUTER_ENDPOINT && token) return managedOpenRouter(token);
  if (url === KADO_ENDPOINT && token) return managedKado(token.trim());
  if (token?.trim().startsWith("kado_live_"))
    throw new Problem(
      503,
      "Kado credentials require the official Kado endpoint.",
    );
  if (token?.trim().startsWith("sk-or-"))
    throw new Problem(
      503,
      "OpenRouter credentials require the official OpenRouter endpoint.",
    );
  if (!url || !model || !token || !url.startsWith("https://"))
    throw new Problem(
      503,
      "No authorized AI runtime is configured. Your work can still be saved.",
    );
  return { url, model, token, kado: false, openrouter: false, freeOnly: false };
}

export function resolveModel(
  requestedModel?: string | null,
  catalog?: readonly ModelOption[],
): string {
  const active = runtime();
  if (!active.openrouter) return active.model;
  if (!requestedModel || !requestedModel.trim()) return active.model;
  const check = validateModelSelection(requestedModel, active.freeOnly, catalog);
  if (!check.ok) throw new Problem(403, check.error);
  return check.model;
}

export type ProviderId = "openrouter" | "kado" | "legacy" | "coding-runtime";

export interface ProviderDescriptor {
  contextLimit?: number;
  retryAfter?: number;
  id: ProviderId;
  label: string;
  configured: boolean;
  supportsStreaming: boolean;
  supportsAutonomousCoding: boolean;
  supportsToolExecution: boolean;
  requiresSafetyIdentifier: boolean;
  note: string;
}

/**
 * Modular provider registry. Preserves existing Kado Managed Free usage
 * restrictions and never routes prohibited autonomous coding workloads
 * through Kado or silently falls back to unapproved providers.
 */
export function providerCapabilities(): ProviderDescriptor[] {
  let activeOpenRouter = false;
  let activeKado = false;
  let activeLegacy = false;
  try {
    const active = runtime();
    activeOpenRouter = active.openrouter;
    activeKado = active.kado;
    activeLegacy = !active.kado && !active.openrouter;
  } catch {
    // No runtime configured; report honestly.
  }

  return [
    {
      id: "openrouter",
      label: "OpenRouter (Free-Only Default)",
      contextLimit: 32768,
      configured: activeOpenRouter,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: true,
      requiresSafetyIdentifier: false,
      note: "Primary Phase 5.2 inference provider. Enforces verified zero-cost :free models by default unless ORIVELO_OPENROUTER_FREE_ONLY=0. Supports streaming and model-generated tool calls when a tool-capable free model is selected.",
    },
    {
      id: "kado",
      label: "Kado Managed Free",
      contextLimit: 16384, // local policy ceiling, not advertised provider capacity
      configured: activeKado,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: true,
      note: "Permitted for interactive Assistant and bounded text planning only. Web search and autonomous coding loops remain disabled.",
    },
    {
      id: "legacy",
      label: "Configured Server Runtime",
      contextLimit: 16384, // local policy ceiling, not advertised provider capacity
      configured: activeLegacy,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: false,
      note: "Explicitly configured via ORIVELO_AI_URL / ORIVELO_AI_MODEL / ORIVELO_AI_TOKEN (legacy FORGE_AI_* aliases supported).",
    },
    {
      id: "coding-runtime",
      label: "Coding-Specialized Provider Slot",
      configured: false,
      supportsStreaming: false,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: false,
      note: "Reserved for a future authorized coding model provider. No paid provider is enabled.",
    },
  ];
}

export function codingRoute(
  contextTokens: number,
  providers = providerCapabilities(),
) {
  return (
    providers.find(
      (p) =>
        p.id === "coding-runtime" &&
        p.configured &&
        p.supportsAutonomousCoding &&
        p.supportsToolExecution &&
        Number.isSafeInteger(contextTokens) &&
        contextTokens > 0 &&
        contextTokens <= (p.contextLimit ?? 0) &&
        Date.now() >= (p.retryAfter ?? 0),
    ) ?? null
  );
}
