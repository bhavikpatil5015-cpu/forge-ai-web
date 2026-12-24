import { z } from "zod";
import { identity } from "@/server/auth";
import { database } from "@/server/database";
import { body, Problem, route } from "@/server/security";
import {
  CLOUD_RUNTIME_TOOL_NAMES,
  E2B_HOBBY_LIMITS,
  safeProjectIdSchema,
} from "@/lib/cloud-runtime/types";
import { defaultCloudRuntimeManager } from "@/server/cloud-runtime/cloud-runtime-manager";
import { executeCloudRuntimeTool } from "@/server/cloud-runtime/tools";
import { E2BAdapter, isE2BConfigured } from "@/server/cloud-runtime/e2b-adapter";
import { getCloudBudgetConfig } from "@/server/cloud-runtime/budget";

export const dynamic = "force-dynamic";

const toolInvokeSchema = z.object({
  tool: z.enum(CLOUD_RUNTIME_TOOL_NAMES),
  projectId: safeProjectIdSchema,
  input: z.record(z.string(), z.unknown()).default({}),
  idempotencyKey: z.string().min(1).max(160).optional(),
});

function tryAdminClient() {
  try {
    return database();
  } catch {
    return null;
  }
}

/**
 * GET /api/cloud-runtime
 * Returns authenticated E2B Cloud Linux runtime status, capabilities,
 * budget limits, and optional live auth check (`?verify=1`).
 * Never exposes `E2B_API_KEY` or `envdAccessToken`.
 */
export const GET = route(async (req) => {
  const { id, client } = await identity(req);
  const url = new URL(req.url);
  const projectIdRaw = url.searchParams.get("projectId");
  const verify = url.searchParams.get("verify") === "1";
  const configured = isE2BConfigured();
  const budgetConfig = getCloudBudgetConfig();

  let authCheck: { ok: boolean; runningCount: number; error?: unknown } | null = null;
  if (verify && configured) {
    const adapter = new E2BAdapter();
    authCheck = await adapter.verifyAuth();
  }

  let workspace = null;
  if (projectIdRaw) {
    const parsed = safeProjectIdSchema.safeParse(projectIdRaw);
    if (!parsed.success) throw new Problem(400, "Invalid projectId.");
    workspace = await defaultCloudRuntimeManager.getStatus(
      { userId: id, projectId: parsed.data, supabase: client, adminSupabase: tryAdminClient() },
      url.searchParams.get("capabilities") === "1",
    );
  }

  return {
    ok: true,
    provider: "e2b",
    configured,
    keyStatus: configured ? "configured-server" : "missing",
    limits: {
      observedPlan: "hobby",
      maxConcurrentGlobal: budgetConfig.maxConcurrentGlobal,
      maxConcurrentPerUser: budgetConfig.maxConcurrentPerUser,
      maxSessionSeconds: budgetConfig.maxSessionSeconds,
      idleShutdownSeconds: budgetConfig.idleShutdownSeconds,
      dailyComputeLimitSeconds: budgetConfig.dailyComputeLimitSeconds,
      monthlyComputeLimitSeconds: budgetConfig.monthlyComputeLimitSeconds,
      observedMaxVcpu: E2B_HOBBY_LIMITS.maxVcpu,
      observedMaxMemoryMb: E2B_HOBBY_LIMITS.maxMemoryMb,
      observedMaxDiskMb: E2B_HOBBY_LIMITS.maxDiskMb,
    },
    tools: CLOUD_RUNTIME_TOOL_NAMES,
    authCheck,
    workspace,
    timestamp: Date.now(),
  };
});

/**
 * POST /api/cloud-runtime
 * Executes a single validated Cloud Runtime tool strictly scoped to the
 * authenticated user's project.
 */
export const POST = route(async (req) => {
  const { id, client } = await identity(req);
  const input = await body(req, toolInvokeSchema, 2 * 1024 * 1024);

  const result = await executeCloudRuntimeTool(
    defaultCloudRuntimeManager,
    { userId: id, projectId: input.projectId, supabase: client, adminSupabase: tryAdminClient() },
    input.tool,
    { ...input.input, projectId: input.projectId },
    { idempotencyKey: input.idempotencyKey },
  );

  const status =
    result.ok ||
    result.error?.category === "command_failed" ||
    (input.tool === "start_dev_server" && result.error?.category === "timeout")
      ? 200
      : result.error?.category === "unconfigured"
      ? 503
      : result.error?.category === "auth_failed"
        ? 502
        : result.error?.category === "forbidden"
          ? 403
          : result.error?.category === "not_found"
            ? 404
            : result.error?.category === "validation"
              ? 400
              : result.error?.category === "rate_limited" ||
                  result.error?.category === "quota_exceeded" ||
                  result.error?.category === "capacity_exhausted"
                ? 429
                : result.error?.category === "conflict"
                  ? 409
                  : 500;

  return Response.json(result, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
