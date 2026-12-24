/**
 * Orivelo AI — Phase 6.1 E2B Hobby Plan Optimization & Usage Protection
 *
 * Strictly enforces observed Hobby plan limits and configurable daily/monthly
 * compute budgets. Never auto-upgrades, never adds payment methods, and clearly
 * labels estimated compute usage.
 */

import {
  E2B_HOBBY_LIMITS,
  type CloudBudgetConfig,
  type CloudBudgetStatus,
} from "../../lib/cloud-runtime/types.ts";

function positiveInt(raw: string | undefined, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

/**
 * Loads conservative E2B budget configuration from server environment variables.
 */
export function getCloudBudgetConfig(
  env: Record<string, string | undefined> = process.env,
): CloudBudgetConfig {
  return {
    maxConcurrentGlobal: positiveInt(
      env.E2B_MAX_CONCURRENT,
      E2B_HOBBY_LIMITS.maxConcurrentSandboxes,
      E2B_HOBBY_LIMITS.maxConcurrentSandboxes,
    ),
    maxConcurrentPerUser: positiveInt(
      env.E2B_MAX_PER_USER,
      E2B_HOBBY_LIMITS.defaultMaxSandboxesPerUser,
      E2B_HOBBY_LIMITS.maxConcurrentSandboxes,
    ),
    maxSessionSeconds: positiveInt(
      env.E2B_MAX_SESSION_SECONDS,
      1800, // 30m default session (under 1h Hobby hard limit)
      E2B_HOBBY_LIMITS.maxSessionSeconds,
    ),
    idleShutdownSeconds: positiveInt(
      env.E2B_IDLE_SHUTDOWN_SECONDS,
      E2B_HOBBY_LIMITS.defaultIdleShutdownSeconds,
      E2B_HOBBY_LIMITS.maxSessionSeconds,
    ),
    dailyComputeLimitSeconds: positiveInt(
      env.E2B_DAILY_COMPUTE_LIMIT_SECONDS,
      3600, // 1 hour/day default per user
      86_400,
    ),
    monthlyComputeLimitSeconds: positiveInt(
      env.E2B_MONTHLY_COMPUTE_LIMIT_SECONDS,
      18_000, // 5 hours/month default per user
      360_000,
    ),
    defaultTemplate: env.E2B_DEFAULT_TEMPLATE?.trim() || "base",
  };
}

export function evaluateBudgetStatus(params: {
  config: CloudBudgetConfig;
  dailyUsedSeconds: number;
  monthlyUsedSeconds: number;
  activeGlobalCount: number;
  activeUserCount: number;
}): CloudBudgetStatus {
  const {
    config,
    dailyUsedSeconds,
    monthlyUsedSeconds,
    activeGlobalCount,
    activeUserCount,
  } = params;

  const dailyExceeded = dailyUsedSeconds >= config.dailyComputeLimitSeconds;
  const monthlyExceeded = monthlyUsedSeconds >= config.monthlyComputeLimitSeconds;
  const budgetExceeded = dailyExceeded || monthlyExceeded;
  const globalFull = activeGlobalCount >= config.maxConcurrentGlobal;
  const userFull = activeUserCount >= config.maxConcurrentPerUser;
  const capacityExhausted = globalFull || userFull;

  let reason: string | undefined;
  if (dailyExceeded) {
    reason = "Daily estimated compute budget reached.";
  } else if (monthlyExceeded) {
    reason = "Monthly estimated compute budget reached.";
  } else if (globalFull) {
    reason = `Global sandbox capacity reached (${config.maxConcurrentGlobal} concurrent).`;
  } else if (userFull) {
    reason = `Per-user sandbox limit reached (${config.maxConcurrentPerUser} active).`;
  }

  return {
    dailyUsedSeconds,
    dailyLimitSeconds: config.dailyComputeLimitSeconds,
    monthlyUsedSeconds,
    monthlyLimitSeconds: config.monthlyComputeLimitSeconds,
    activeGlobalCount,
    maxConcurrentGlobal: config.maxConcurrentGlobal,
    activeUserCount,
    maxConcurrentPerUser: config.maxConcurrentPerUser,
    measurementSource: "estimated",
    budgetExceeded,
    capacityExhausted,
    reason,
  };
}

/**
 * Returns true if the sandbox should be checkpointed before hard expiry.
 */
export function isApproachingExpiry(
  expiresAtMs: number | null,
  nowMs = Date.now(),
): boolean {
  if (!expiresAtMs) return false;
  return expiresAtMs - nowMs <= E2B_HOBBY_LIMITS.expiryCheckpointBufferSeconds * 1000;
}

/**
 * Returns true if the sandbox has been idle past the configured shutdown threshold.
 */
export function isIdlePastThreshold(
  lastActivityAtMs: number,
  idleShutdownSeconds: number,
  nowMs = Date.now(),
): boolean {
  return nowMs - lastActivityAtMs >= idleShutdownSeconds * 1000;
}

/**
 * Estimates compute seconds consumed by an operation or session window.
 */
export function estimateComputeSeconds(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.max(1, Math.ceil(durationMs / 1000));
}
