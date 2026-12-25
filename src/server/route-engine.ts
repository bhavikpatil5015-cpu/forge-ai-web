/**
 * Orivelo AI — Phase 5.3 Server-Authoritative Route Engine
 *
 * Centralizes server-side routing, cached free model discovery, adaptive
 * performance telemetry, bounded fallback/recovery, and sanitized diagnostics.
 */

import {
  decideExecutionRoute,
  rankEligibleModels,
  RoutePerformanceTracker,
  type PromptClassification,
  type RouteContextSignals,
  type RouteDecisionResult,
  type RouteOutcomeRecord,
  type RouteTaskCategory,
} from "../lib/route-engine.ts";
import { isFreeModelId, type ModelOption } from "../lib/models.ts";
import {
  discoverModels,
  getCachedModelsSnapshot,
  invalidateModelInCache,
  isModelInvalidated,
} from "./model-registry.ts";
import { isFreeOnlyMode } from "./providers.ts";
import { isDaytonaConfigured } from "./daytona.ts";
import { Problem } from "./security.ts";

export const globalRouteTelemetry = new RoutePerformanceTracker();

export interface ServerRoutePlan {
  decision: RouteDecisionResult;
  modelSource: "kado-provider" | "unconfigured" | "cached-kado";
  freeOnly: boolean;
}

export function classifyRouteError(err: unknown): {
  category: NonNullable<RouteOutcomeRecord["errorCategory"]>;
  retryAfterSeconds?: number;
  retryable: boolean;
} {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const status = err instanceof Problem ? err.status : 0;

  if (status === 429 || /rate\s*limit/i.test(msg)) {
    const match = msg.match(/retry\s+in\s+(\d+)/i);
    const retryAfterSeconds = match ? Number(match[1]) : undefined;
    return {
      category: "rate_limit",
      retryAfterSeconds:
        retryAfterSeconds && Number.isFinite(retryAfterSeconds)
          ? Math.min(180, retryAfterSeconds)
          : undefined,
      retryable: true,
    };
  }
  if (status === 413 || /context\s*(?:budget|length|limit|window)/i.test(msg)) {
    return { category: "context_limit", retryable: true };
  }
  if (
    status === 404 ||
    /not\s+found|deprecated|removed|unavailable|no\s+longer\s+available/i.test(msg)
  ) {
    return { category: "model_removed", retryable: true };
  }
  if (/tool.*(?:unsupported|not supported|invalid)|unsupported.*tool/i.test(msg)) {
    return { category: "unsupported_tools", retryable: true };
  }
  if (/malformed|unreadable|json|invalid.*output|schema/i.test(msg)) {
    return { category: "invalid_output", retryable: true };
  }
  if (/incomplete|stream\s+interrupted|aborted/i.test(msg)) {
    return { category: "stream_interrupted", retryable: true };
  }
  if (status === 502 || status === 503 || status === 504) {
    return { category: "provider_unavailable", retryable: true };
  }
  if (/unable\s+to\s+reach|fetch\s+failed|network|timeout/i.test(msg)) {
    return { category: "network", retryable: true };
  }
  return { category: "unknown", retryable: false };
}

/**
 * Resolves the active model catalog using bounded cache first so normal
 * requests incur zero discovery latency.
 */
export async function getActiveModelCatalog(
  freeOnly = isFreeOnlyMode(),
  signal?: AbortSignal,
  options?: { forceRefresh?: boolean },
): Promise<{
  models: ModelOption[];
  source: "kado-provider" | "unconfigured" | "cached-kado";
}> {
  if (!options?.forceRefresh) {
    const cached = getCachedModelsSnapshot(freeOnly);
    if (cached) {
      return {
        models: cached.models.filter(
          (m) => m.status === "available" && !isModelInvalidated(m.id),
        ),
        source: "cached-kado",
      };
    }
  }
  const discovered = await discoverModels(freeOnly, signal, {
    forceRefresh: options?.forceRefresh,
  });
  return {
    models: discovered.models.filter(
      (m) => m.status === "available" && !isModelInvalidated(m.id),
    ),
    source: discovered.source,
  };
}

/**
 * Computes a server-authoritative Route decision for an incoming request.
 */
export async function planServerRoute(
  signals: RouteContextSignals,
  options?: {
    catalog?: readonly ModelOption[];
    signal?: AbortSignal;
    excludeIds?: ReadonlySet<string>;
  },
): Promise<ServerRoutePlan> {
  const freeOnly = signals.freeOnly ?? isFreeOnlyMode();
  let catalog: readonly ModelOption[];
  let modelSource: ServerRoutePlan["modelSource"];

  if (options?.catalog) {
    catalog = options.catalog;
    modelSource = "cached-kado";
  } else {
    const active = await getActiveModelCatalog(freeOnly, options?.signal);
    catalog = active.models;
    modelSource = active.source;
  }

  const decision = decideExecutionRoute(
    { ...signals, freeOnly },
    catalog,
    {
      tracker: globalRouteTelemetry,
      excludeIds: options?.excludeIds,
    },
  );

  return { decision, modelSource, freeOnly };
}

/**
 * Picks the next highest-ranked compatible free model excluding any already-tried
 * model IDs. Never returns a paid model.
 */
export function selectNextCompatibleModel(
  catalog: readonly ModelOption[],
  classification: PromptClassification,
  excludeIds: ReadonlySet<string>,
  freeOnly = isFreeOnlyMode(),
): ModelOption | null {
  const { ranked } = rankEligibleModels(catalog, classification, {
    freeOnly,
    excludeIds,
    tracker: globalRouteTelemetry,
  });
  const candidate = ranked[0]?.model ?? null;
  if (candidate && freeOnly && !isFreeModelId(candidate.id)) return null;
  return candidate;
}

/**
 * Executes a model-backed operation with automatic fallback across eligible
 * free models, bounded retries, exponential backoff, Retry-After support,
 * cooldowns, and circuit breakers. Never falls back to paid models.
 */
export async function executeWithRouteFallback<T>(options: {
  initialModel: ModelOption;
  classification: PromptClassification;
  catalog: readonly ModelOption[];
  signal: AbortSignal;
  freeOnly?: boolean;
  maxFallbacks?: number;
  toolCallAttempted?: boolean;
  onAttempt?: (model: ModelOption, attempt: number) => void;
  onFallback?: (info: {
    fromModel: string;
    toModel: string;
    reason: string;
    category: NonNullable<RouteOutcomeRecord["errorCategory"]>;
  }) => void;
  run: (model: ModelOption, attempt: number) => Promise<T>;
}): Promise<{ result: T; modelUsed: ModelOption; fallbacksUsed: number }> {
  const freeOnly = options.freeOnly ?? isFreeOnlyMode();
  const maxFallbacks = Math.max(0, Math.min(3, options.maxFallbacks ?? 2));
  const tried = new Set<string>();
  let activeCatalog: readonly ModelOption[] = options.catalog;
  let refreshedOnce = false;
  // Revalidate initial model before first inference attempt.
  let current: ModelOption | null =
    options.initialModel.status === "available" &&
    !isModelInvalidated(options.initialModel.id)
      ? options.initialModel
      : selectNextCompatibleModel(
          activeCatalog,
          options.classification,
          tried,
          freeOnly,
        );
  let fallbacksUsed = 0;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxFallbacks && current; attempt++) {
    options.signal.throwIfAborted();
    if (freeOnly && !isFreeModelId(current.id)) {
      throw new Problem(
        403,
        "Free-only mode blocked a non-free model selection.",
      );
    }
    tried.add(current.id);
    options.onAttempt?.(current, attempt);
    const started = Date.now();
    try {
      const result = await options.run(current, attempt);
      globalRouteTelemetry.record({
        modelId: current.id,
        category: options.classification.category,
        success: true,
        latencyMs: Date.now() - started,
        toolCallAttempted: options.toolCallAttempted,
        toolCallSucceeded: options.toolCallAttempted ? true : undefined,
        validationPassed: true,
      });
      return { result, modelUsed: current, fallbacksUsed };
    } catch (err) {
      if (options.signal.aborted) throw err;
      lastError = err;
      const errInfo = classifyRouteError(err);
      globalRouteTelemetry.record({
        modelId: current.id,
        category: options.classification.category,
        success: false,
        latencyMs: Date.now() - started,
        toolCallAttempted: options.toolCallAttempted,
        toolCallSucceeded: options.toolCallAttempted ? false : undefined,
        errorCategory: errInfo.category,
        retryAfterSeconds: errInfo.retryAfterSeconds,
        fallbackTriggered: attempt < maxFallbacks && errInfo.retryable,
      });

      if (!errInfo.retryable || attempt >= maxFallbacks) {
        break;
      }

      if (errInfo.category === "model_removed") {
        invalidateModelInCache(current.id);
        if (!refreshedOnce) {
          refreshedOnce = true;
          const refreshed = await getActiveModelCatalog(
            freeOnly,
            options.signal,
            { forceRefresh: true },
          );
          if (refreshed.models.length > 0) {
            activeCatalog = refreshed.models;
          }
        }
      }

      const next = selectNextCompatibleModel(
        activeCatalog,
        options.classification,
        tried,
        freeOnly,
      );
      if (!next) break;

      const waitMs =
        errInfo.category === "rate_limit" &&
        errInfo.retryAfterSeconds &&
        errInfo.retryAfterSeconds <= 3
          ? errInfo.retryAfterSeconds * 1000
          : Math.min(2000, 200 * Math.pow(2, attempt));
      await new Promise((resolve) => setTimeout(resolve, waitMs));

      fallbacksUsed += 1;
      options.onFallback?.({
        fromModel: current.id,
        toModel: next.id,
        reason: errInfo.category,
        category: errInfo.category,
      });
      current = next;
    }
  }

  if (lastError instanceof Problem) throw lastError;
  throw new Problem(
    503,
    "No compatible free model could complete this request right now. Please retry shortly.",
  );
}

/**
 * Returns sanitized Route diagnostics (zero prompts, zero source code, zero secrets).
 */
export function getRouteDiagnostics() {
  const freeOnly = isFreeOnlyMode();
  const cached = getCachedModelsSnapshot(freeOnly);
  return {
    engine: "orivelo-route",
    version: "5.3",
    freeOnly,
    daytonaConfigured: isDaytonaConfigured(),
    cachedModels: cached ? cached.models.length : 0,
    cacheSource: cached?.source ?? "cold",
    trackedEntries: globalRouteTelemetry.snapshot().slice(0, 40),
  };
}

export function sanitizeRouteEventPayload(
  decision: RouteDecisionResult,
  category?: RouteTaskCategory,
) {
  return {
    routeId: decision.id,
    category: category ?? decision.classification.category,
    complexity: decision.classification.complexity,
    pipeline: decision.executionPipeline,
    engine: decision.executionEngine,
    selectedModel: decision.selectedModel?.id ?? null,
    selectedLabel: decision.selectedModel?.shortLabel ?? null,
    excludedCount: decision.excludedCount,
    requiresTools: decision.classification.requiresTools,
    requiresVision: decision.classification.requiresVision,
    requiredContextWindow: decision.classification.requiredContextWindow,
    workflowStages: decision.workflowStages.map((s) => ({
      stage: s.stage,
      model: s.model.id,
      switched: s.switchedFromPrevious,
    })),
    routingOverheadMs: decision.routingOverheadMs,
  };
}
