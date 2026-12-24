/**
 * Orivelo AI — Kado Model Registry
 *
 * Returns only verified models supported by the configured Kado provider.
 * No OpenRouter or third-party model discovery endpoints are called.
 */

import {
  KADO_MODELS,
  isVerifiedFreeModel,
  type ModelOption,
} from "../lib/models.ts";
import { runtime } from "./providers.ts";

export interface DiscoveryResult {
  source: "kado-provider" | "unconfigured";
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

export async function discoverModels(
  freeOnly = true,
  _signal?: AbortSignal,
  options?: { forceRefresh?: boolean },
): Promise<DiscoveryResult> {
  const now = Date.now();
  if (!options?.forceRefresh) {
    const cached = cacheByMode.get(freeOnly);
    if (cached && cached.until > now) return cached.result;
  }

  let kadoConfigured = false;
  try {
    kadoConfigured = runtime().kado;
  } catch {
    kadoConfigured = false;
  }

  const models = KADO_MODELS.filter(
    (m) =>
      m.status === "available" &&
      !isModelInvalidated(m.id, now) &&
      (!freeOnly || isVerifiedFreeModel(m)),
  ).map((m) => ({
    ...m,
    status: kadoConfigured ? ("available" as const) : ("unavailable" as const),
  }));

  const result: DiscoveryResult = {
    source: kadoConfigured ? "kado-provider" : "unconfigured",
    fetchedAt: new Date(now).toISOString(),
    models,
  };
  cacheByMode.set(freeOnly, { until: now + 60_000, result });
  return result;
}
