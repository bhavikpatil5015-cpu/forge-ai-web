/**
 * Orivelo AI — Phase 4.1 Intelligent Model Catalog & Policy
 *
 * Shared, browser-safe OpenRouter model descriptors, capability-aware routing,
 * and strict zero-cost pricing enforcement.
 * Free-only mode is enabled by default (ORIVELO_OPENROUTER_FREE_ONLY !== "0").
 */

export type ModelCategory = "general" | "reasoning" | "coding" | "multimodal" | "tools";
export type ModelSelectionMode = "auto" | "free" | "manual";
export type ModelStatus = "available" | "deprecated" | "incompatible" | "unavailable";

export interface ModelCapabilities {
  coding: boolean;
  reasoning: boolean;
  vision: boolean;
  tools: boolean;
  structuredOutputs?: boolean;
  isReasoningDocumented?: boolean;
  inputModalities?: string[];
  outputModalities?: string[];
}

export interface ModelPricing {
  promptPerMillion: number;
  completionPerMillion: number;
  isFree: boolean;
}

export interface ModelOption {
  id: string;
  label: string;
  shortLabel: string;
  provider: string;
  free: boolean;
  contextLimit: number;
  category: ModelCategory;
  description: string;
  capabilities: ModelCapabilities;
  pricing: ModelPricing;
  status: ModelStatus;
}

export interface ModelPreference {
  mode: ModelSelectionMode;
  modelId: string;
}

export const OPENROUTER_FREE_MODELS: readonly ModelOption[] = [
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    label: "Llama 3.3 70B Instruct",
    shortLabel: "Llama 3.3 70B",
    provider: "meta-llama",
    free: true,
    contextLimit: 32768,
    category: "general",
    description: "Balanced free model for Assistant, planning, and structured reasoning.",
    capabilities: { coding: true, reasoning: true, vision: false, tools: true },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
  {
    id: "qwen/qwen-2.5-coder-32b-instruct:free",
    label: "Qwen 2.5 Coder 32B",
    shortLabel: "Qwen Coder 32B",
    provider: "qwen",
    free: true,
    contextLimit: 32768,
    category: "coding",
    description: "Code-focused free model for architecture, debugging, and reviews.",
    capabilities: { coding: true, reasoning: true, vision: false, tools: true },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
  {
    id: "deepseek/deepseek-r1:free",
    label: "DeepSeek R1",
    shortLabel: "DeepSeek R1",
    provider: "deepseek",
    free: true,
    contextLimit: 32768,
    category: "reasoning",
    description: "Reasoning-focused free model for complex multi-step analysis.",
    capabilities: { coding: true, reasoning: true, vision: false, tools: false },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
  {
    id: "google/gemma-3-27b-it:free",
    label: "Gemma 3 27B IT",
    shortLabel: "Gemma 3 27B",
    provider: "google",
    free: true,
    contextLimit: 32768,
    category: "multimodal",
    description: "Fast, concise free model for everyday questions and vision input.",
    capabilities: { coding: false, reasoning: true, vision: true, tools: false },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
  {
    id: "mistralai/mistral-small-3.1-24b-instruct:free",
    label: "Mistral Small 3.1 24B",
    shortLabel: "Mistral 24B",
    provider: "mistralai",
    free: true,
    contextLimit: 32768,
    category: "general",
    description: "Lightweight free model with strong multilingual quality.",
    capabilities: { coding: true, reasoning: false, vision: true, tools: true },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
] as const;

export const DEFAULT_OPENROUTER_MODEL = OPENROUTER_FREE_MODELS[0].id;

export function isFreeModelId(modelId: string): boolean {
  return typeof modelId === "string" && modelId.trim().endsWith(":free");
}

export function isVerifiedFreeModel(model: ModelOption): boolean {
  return (
    model.free === true &&
    model.pricing.isFree === true &&
    Number.isFinite(model.pricing.promptPerMillion) &&
    model.pricing.promptPerMillion === 0 &&
    Number.isFinite(model.pricing.completionPerMillion) &&
    model.pricing.completionPerMillion === 0 &&
    isFreeModelId(model.id)
  );
}

export function formatContextWindow(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "—";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  return `${Math.round(tokens / 1024)}K`;
}

export function findAllowedModel(
  modelId: string | undefined | null,
  freeOnly = true,
  catalog: readonly ModelOption[] = OPENROUTER_FREE_MODELS,
): ModelOption | null {
  if (!modelId) return null;
  const clean = modelId.trim();
  const match = catalog.find((m) => m.id === clean);
  if (!match) return null;
  if (freeOnly && !isVerifiedFreeModel(match)) return null;
  return match;
}

export function validateModelSelection(
  modelId: string | undefined | null,
  freeOnly = true,
  catalog: readonly ModelOption[] = OPENROUTER_FREE_MODELS,
): { ok: true; model: string } | { ok: false; error: string } {
  if (!modelId || !modelId.trim()) {
    return { ok: true, model: DEFAULT_OPENROUTER_MODEL };
  }
  const clean = modelId.trim();
  if (freeOnly && !isFreeModelId(clean)) {
    return {
      ok: false,
      error: "Free-only mode is enabled. Select an approved :free OpenRouter model.",
    };
  }
  const allowed = findAllowedModel(clean, freeOnly, catalog);
  if (!allowed) {
    return {
      ok: false,
      error: `Model "${clean}" is not in the approved Orivelo model allowlist.`,
    };
  }
  if (allowed.status !== "available") {
    return {
      ok: false,
      error: `Model "${clean}" is currently ${allowed.status}.`,
    };
  }
  return { ok: true, model: allowed.id };
}

/**
 * Capability-aware model router. Never silently falls back to paid models.
 */
export function selectBestModel(
  catalog: readonly ModelOption[],
  options: {
    task: "coding" | "reasoning" | "general" | "multimodal" | "tools";
    mode: ModelSelectionMode;
    requestedModel?: string | null;
    freeOnly?: boolean;
  },
): ModelOption | null {
  const freeOnly = options.freeOnly ?? true;
  const enforceFree = freeOnly || options.mode === "free";

  const eligible = catalog.filter(
    (m) => m.status === "available" && (!enforceFree || isVerifiedFreeModel(m)),
  );
  if (eligible.length === 0) return null;

  if (options.mode === "manual" && options.requestedModel) {
    const picked = eligible.find((m) => m.id === options.requestedModel!.trim());
    if (picked) return picked;
    // If manual model is unavailable/incompatible, never fall back to a paid model
    if (freeOnly) {
      return eligible[0];
    }
    return null;
  }

  const score = (m: ModelOption): number => {
    let s = 0;
    if (options.task === "coding" && m.capabilities.coding) s += 10;
    if (options.task === "coding" && m.category === "coding") s += 5;
    if (options.task === "reasoning" && m.capabilities.reasoning) s += 10;
    if (options.task === "reasoning" && m.category === "reasoning") s += 5;
    if (options.task === "multimodal" && m.capabilities.vision) s += 12;
    if (options.task === "tools" && m.capabilities.tools) s += 10;
    if (options.task === "general" && m.category === "general") s += 6;
    if (m.pricing.isFree) s += 2;
    s += Math.min(4, m.contextLimit / 32768);
    return s;
  };

  return [...eligible].sort((a, b) => score(b) - score(a))[0] ?? null;
}
