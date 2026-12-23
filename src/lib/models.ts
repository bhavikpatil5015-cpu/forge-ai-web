/**
 * Orivelo AI — Phase 4 Model Catalog & Free-Only Policy
 *
 * Shared, browser-safe OpenRouter model allowlist.
 * Free-only mode is enabled by default (ORIVELO_OPENROUTER_FREE_ONLY !== "0").
 * Never hardcode API keys or expose secrets in this module.
 */

export type ModelCategory = "general" | "reasoning" | "coding";

export interface ModelOption {
  id: string;
  label: string;
  shortLabel: string;
  provider: "openrouter";
  free: boolean;
  contextLimit: number;
  category: ModelCategory;
  description: string;
}

export const OPENROUTER_FREE_MODELS: readonly ModelOption[] = [
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    label: "Llama 3.3 70B Instruct",
    shortLabel: "Llama 3.3 70B",
    provider: "openrouter",
    free: true,
    contextLimit: 32768,
    category: "general",
    description: "Balanced free model for Assistant, planning, and structured reasoning.",
  },
  {
    id: "qwen/qwen-2.5-coder-32b-instruct:free",
    label: "Qwen 2.5 Coder 32B",
    shortLabel: "Qwen Coder 32B",
    provider: "openrouter",
    free: true,
    contextLimit: 32768,
    category: "coding",
    description: "Code-focused free model for architecture, debugging, and reviews.",
  },
  {
    id: "deepseek/deepseek-r1:free",
    label: "DeepSeek R1",
    shortLabel: "DeepSeek R1",
    provider: "openrouter",
    free: true,
    contextLimit: 32768,
    category: "reasoning",
    description: "Reasoning-focused free model for complex multi-step analysis.",
  },
  {
    id: "google/gemma-3-27b-it:free",
    label: "Gemma 3 27B IT",
    shortLabel: "Gemma 3 27B",
    provider: "openrouter",
    free: true,
    contextLimit: 32768,
    category: "general",
    description: "Fast, concise free model for everyday questions and summaries.",
  },
  {
    id: "mistralai/mistral-small-3.1-24b-instruct:free",
    label: "Mistral Small 3.1 24B",
    shortLabel: "Mistral 24B",
    provider: "openrouter",
    free: true,
    contextLimit: 32768,
    category: "general",
    description: "Lightweight free model with strong multilingual quality.",
  },
] as const;

export const DEFAULT_OPENROUTER_MODEL = OPENROUTER_FREE_MODELS[0].id;

export function isFreeModelId(modelId: string): boolean {
  return typeof modelId === "string" && modelId.trim().endsWith(":free");
}

export function findAllowedModel(
  modelId: string | undefined | null,
  freeOnly = true,
): ModelOption | null {
  if (!modelId) return null;
  const clean = modelId.trim();
  const match = OPENROUTER_FREE_MODELS.find((m) => m.id === clean);
  if (!match) return null;
  if (freeOnly && !match.free) return null;
  return match;
}

export function validateModelSelection(
  modelId: string | undefined | null,
  freeOnly = true,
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
  const allowed = findAllowedModel(clean, freeOnly);
  if (!allowed) {
    return {
      ok: false,
      error: `Model "${clean}" is not in the approved Orivelo model allowlist.`,
    };
  }
  return { ok: true, model: allowed.id };
}
