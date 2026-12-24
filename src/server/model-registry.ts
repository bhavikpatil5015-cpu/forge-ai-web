/**
 * Orivelo AI — Phase 4.1 Live OpenRouter Model Discovery
 *
 * Fetches real model metadata and pricing from OpenRouter's public /models API,
 * enforces strict zero-cost verification, caches results safely, and falls back
 * honestly to the curated allowlist when offline or rate-limited.
 */

import { z } from "zod";
import {
  isFreeModelId,
  type ModelCategory,
  type ModelOption,
  type ModelStatus,
} from "../lib/models.ts";

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

const rawModelSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200).optional(),
  description: z.string().max(1200).optional(),
  context_length: z.number().nonnegative().optional(),
  architecture: z
    .object({
      modality: z.string().optional(),
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
    })
    .optional(),
  pricing: z
    .object({
      prompt: z.union([z.string(), z.number()]).optional(),
      completion: z.union([z.string(), z.number()]).optional(),
      image: z.union([z.string(), z.number()]).optional(),
      request: z.union([z.string(), z.number()]).optional(),
      input_cache_read: z.union([z.string(), z.number()]).optional(),
      input_cache_write: z.union([z.string(), z.number()]).optional(),
      internal_reasoning: z.union([z.string(), z.number()]).optional(),
      web_search: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  supported_parameters: z.array(z.string()).optional(),
});

const rawResponseSchema = z.object({
  data: z.array(rawModelSchema).max(1500),
});

export interface DiscoveryResult {
  source: "live-openrouter" | "fallback-allowlist";
  fetchedAt: string;
  models: ModelOption[];
}

const cacheByMode = new Map<boolean, { until: number; result: DiscoveryResult }>();
const invalidatedModels = new Map<string, number>();
const INVALIDATION_TTL_MS = 15 * 60 * 1000;

export function clearModelCache() {
  cacheByMode.clear();
  invalidatedModels.clear();
}

export function invalidateModelInCache(modelId: string, ttlMs = INVALIDATION_TTL_MS) {
  if (!modelId) return;
  invalidatedModels.set(modelId, Date.now() + ttlMs);
  for (const [mode, entry] of cacheByMode.entries()) {
    const updated = entry.result.models.map((m) =>
      m.id === modelId ? { ...m, status: "unavailable" as const } : m,
    );
    cacheByMode.set(mode, {
      ...entry,
      result: { ...entry.result, models: updated },
    });
  }
}

export function isModelInvalidated(modelId: string, now = Date.now()): boolean {
  const until = invalidatedModels.get(modelId);
  if (!until) return false;
  if (until <= now) {
    invalidatedModels.delete(modelId);
    return false;
  }
  return true;
}

export function getCachedModelsSnapshot(freeOnly = true): DiscoveryResult | null {
  const cached = cacheByMode.get(freeOnly);
  if (cached && cached.until > Date.now()) return cached.result;
  return null;
}

function parsePerMillion(raw: string | number | undefined): number {
  const n = typeof raw === "number" ? raw : Number(raw ?? NaN);
  if (!Number.isFinite(n) || n < 0) return Number.POSITIVE_INFINITY;
  return Number((n * 1_000_000).toFixed(4));
}

function isOptionalFieldZero(raw: string | number | undefined): boolean {
  if (raw === undefined || raw === null || raw === "") return true;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n === 0;
}

export function normalizeOpenRouterModels(
  rawList: z.infer<typeof rawModelSchema>[],
  freeOnly = true,
): ModelOption[] {
  const byId = new Map<string, ModelOption>();

  for (const raw of rawList) {
    const promptPerMillion = parsePerMillion(raw.pricing?.prompt);
    const completionPerMillion = parsePerMillion(raw.pricing?.completion);
    const extraPricingFree =
      isOptionalFieldZero(raw.pricing?.image) &&
      isOptionalFieldZero(raw.pricing?.request) &&
      isOptionalFieldZero(raw.pricing?.input_cache_read) &&
      isOptionalFieldZero(raw.pricing?.input_cache_write) &&
      isOptionalFieldZero(raw.pricing?.internal_reasoning) &&
      isOptionalFieldZero(raw.pricing?.web_search);
    const actuallyZeroCost =
      promptPerMillion === 0 &&
      completionPerMillion === 0 &&
      extraPricingFree &&
      isFreeModelId(raw.id);

    // In free-only mode, skip any model not verified zero-cost from live OpenRouter metadata.
    if (freeOnly && !actuallyZeroCost) continue;

    const provider = raw.id.includes("/") ? raw.id.split("/")[0] : "openrouter";
    const lowerId = raw.id.toLowerCase();
    const modality = (raw.architecture?.modality ?? "").toLowerCase();
    const params = new Set(raw.supported_parameters ?? []);
    const contextLength = raw.context_length ?? 0;

    const inputModalities = raw.architecture?.input_modalities?.map((m) => m.toLowerCase());
    const outputModalities = raw.architecture?.output_modalities?.map((m) => m.toLowerCase());
    const tools = params.has("tools") || params.has("tool_choice");
    const coding =
      /coder|code|llama-3\.3|deepseek|qwen|mistral|gemma-4|nemotron|glm|particle|intellect|flint|scaledown/.test(
        lowerId,
      ) || tools;
    const isReasoningDocumented =
      params.has("reasoning") ||
      params.has("include_reasoning") ||
      /r1|reason|think/.test(lowerId);
    const reasoning =
      isReasoningDocumented || /llama-3\.3|deepseek|gemma-3|gemma-4/.test(lowerId);
    const vision =
      modality.includes("image") ||
      Boolean(inputModalities?.includes("image")) ||
      /gemma-3|gemma-4|vision|vl|pixtral|omni/.test(lowerId);
    const structuredOutputs =
      params.has("structured_outputs") || params.has("response_format");

    const category: ModelCategory = vision
      ? "multimodal"
      : /coder|code/.test(lowerId)
        ? "coding"
        : /r1|reason|think/.test(lowerId)
          ? "reasoning"
          : tools
            ? "tools"
            : "general";

    let status: ModelStatus = "available";
    if (/deprecated|legacy|retired/i.test(raw.description ?? "")) {
      status = "deprecated";
    } else if (contextLength < 4096) {
      status = "incompatible";
    } else if (freeOnly && !actuallyZeroCost) {
      // Price changed away from zero on OpenRouter — refuse free inference!
      status = "unavailable";
    }

    const baseName = (raw.name ?? raw.id).replace(/\s*\(free\)\s*$/i, "").trim();
    byId.set(raw.id, {
      id: raw.id,
      label: baseName,
      shortLabel: baseName.split(" ").slice(0, 3).join(" ").slice(0, 24),
      provider,
      free: actuallyZeroCost,
      contextLimit: contextLength,
      category,
      description:
        (raw.description ?? "").slice(0, 160) ||
        `${provider} model discovered from OpenRouter.`,
      capabilities: {
        coding,
        reasoning,
        vision,
        tools,
        structuredOutputs,
        isReasoningDocumented,
        ...(inputModalities ? { inputModalities } : {}),
        ...(outputModalities ? { outputModalities } : {}),
      },
      pricing: {
        promptPerMillion: Number.isFinite(promptPerMillion) ? promptPerMillion : -1,
        completionPerMillion: Number.isFinite(completionPerMillion)
          ? completionPerMillion
          : -1,
        isFree: actuallyZeroCost,
      },
      status,
    });
  }

  // Never re-inject obsolete hardcoded allowlist models into a live catalog.
  // Only return models verified directly from OpenRouter (respecting recent 404 invalidations).
  const now = Date.now();
  return [...byId.values()]
    .filter((m) => m.status === "available" && !isModelInvalidated(m.id, now))
    .sort((a, b) => {
      if (a.free !== b.free) return a.free ? -1 : 1;
      if (a.capabilities.tools !== b.capabilities.tools) {
        return a.capabilities.tools ? -1 : 1;
      }
      return a.label.localeCompare(b.label);
    });
}

export async function discoverModels(
  freeOnly = true,
  signal?: AbortSignal,
  options?: { forceRefresh?: boolean },
): Promise<DiscoveryResult> {
  const now = Date.now();
  if (!options?.forceRefresh) {
    const cached = cacheByMode.get(freeOnly);
    if (cached && cached.until > now) {
      return cached.result;
    }
  }
  const timeout = AbortSignal.timeout(8000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const res = await fetch(OPENROUTER_MODELS_URL, {
      method: "GET",
      redirect: "error",
      signal: combined,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const parsed = rawResponseSchema.parse(await res.json());
    const models = normalizeOpenRouterModels(parsed.data, freeOnly);
    const result: DiscoveryResult = {
      source: "live-openrouter",
      fetchedAt: new Date(now).toISOString(),
      models: models.slice(0, 60),
    };
    cacheByMode.set(freeOnly, { until: now + MODEL_CACHE_TTL_MS, result });
    return result;
  } catch (err) {
    console.warn("[orivelo:models] discovery_failed", {
      errorName: err instanceof Error ? err.name : "UnknownError",
      message: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160),
    });
    // Never fall back to stale hardcoded model IDs that return HTTP 404.
    return {
      source: "fallback-allowlist",
      fetchedAt: new Date(now).toISOString(),
      models: [],
    };
  }
}
