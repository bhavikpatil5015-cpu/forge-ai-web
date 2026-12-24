/**
 * Orivelo AI — Model Catalog & Policy (Kado Only)
 *
 * Shared, browser-safe model descriptors and capability-aware selection
 * backed exclusively by the configured Kado Managed Free provider.
 * No OpenRouter or external third-party model catalogs are used.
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

export const KADO_MODELS: readonly ModelOption[] = [
  {
    id: "kado",
    label: "Kado Managed Free",
    shortLabel: "Kado",
    provider: "kado",
    free: true,
    contextLimit: 16384,
    category: "general",
    description:
      "Default Kado Managed Free model for Assistant, Agent planning, and structured-action Sandbox execution.",
    capabilities: {
      coding: true,
      reasoning: true,
      vision: false,
      tools: false,
      structuredOutputs: false,
    },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
] as const;

export const DEFAULT_KADO_MODEL = KADO_MODELS[0].id;

export function formatContextWindow(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "—";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K`;
  return String(tokens);
}

/**
 * Checks whether a model ID is a valid Kado model identifier.
 * Does NOT require any OpenRouter `:free` suffix.
 */
export function isFreeModelId(modelId: string): boolean {
  return typeof modelId === "string" && modelId.trim().length > 0;
}

export function isVerifiedFreeModel(model: ModelOption): boolean {
  return (
    model.free === true &&
    model.pricing.isFree === true &&
    Number.isFinite(model.pricing.promptPerMillion) &&
    model.pricing.promptPerMillion === 0 &&
    Number.isFinite(model.pricing.completionPerMillion) &&
    model.pricing.completionPerMillion === 0
  );
}

export function findAllowedModel(
  modelId: string,
  freeOnly = true,
  catalog: readonly ModelOption[] = KADO_MODELS,
): ModelOption | null {
  const clean = modelId.trim();
  const match = catalog.find((m) => m.id === clean);
  if (!match) return null;
  if (freeOnly && !isVerifiedFreeModel(match)) return null;
  return match;
}

export function validateModelSelection(
  modelId: string | undefined | null,
  freeOnly = true,
  catalog: readonly ModelOption[] = KADO_MODELS,
): { ok: true; model: string } | { ok: false; error: string } {
  if (!modelId || !modelId.trim()) {
    const first = catalog.find(
      (m) => m.status === "available" && (!freeOnly || isVerifiedFreeModel(m)),
    );
    return { ok: true, model: first?.id ?? DEFAULT_KADO_MODEL };
  }
  const clean = modelId.trim();
  const allowed = findAllowedModel(clean, freeOnly, catalog);
  if (!allowed) {
    return {
      ok: false,
      error: `Model "${clean}" is not an available verified Kado model.`,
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
