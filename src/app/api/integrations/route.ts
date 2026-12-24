import { NextResponse } from "next/server";
import {
  CLINE_BUNDLE_AUDIT,
  CLINE_LICENSE,
  CLINE_TARGET_SDK_VERSION,
  createOriveloToolRegistry,
} from "@/lib/engine/cline-adapter";
import { globalRuntimeSessions } from "@/lib/engine/session-manager";
import { discoverModels } from "@/server/model-registry";
import { isFreeOnlyMode, providerCapabilities } from "@/server/providers";
import { DEFAULT_KADO_MODEL } from "@/lib/models";
import { isE2BConfigured } from "@/server/cloud-runtime/e2b-adapter";
import { getCloudBudgetConfig } from "@/server/cloud-runtime/budget";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const check = new URL(req.url).searchParams.get("check") === "1";
  const providers = providerCapabilities();
  const active = providers.find((p) => p.configured);
  const kadoConfigured = Boolean(process.env.KADO_API_KEY?.trim());
  const freeOnly = isFreeOnlyMode();

  let discoverySource: string | null = null;
  let availableModelCount = 0;

  if (check) {
    const result = await discoverModels(freeOnly, req.signal);
    discoverySource = result.source;
    availableModelCount = result.models.filter(
      (m) => m.status === "available",
    ).length;
  }

  return NextResponse.json(
    {
      cline: {
        sdkTargetVersion: CLINE_TARGET_SDK_VERSION,
        license: CLINE_LICENSE,
        installedInWorkerBundle: true,
        llmsAliasedToShim: true,
        supportedNodeEngine: ">=22",
        fallbackEngine: "orivelo",
        sessions: globalRuntimeSessions.health(),
        audit: CLINE_BUNDLE_AUDIT,
        reason:
          "@cline/agents@0.2.3 is integrated with Orivelo's lightweight Kado bridge and validated structured-action Sandbox protocol.",
        tools: createOriveloToolRegistry().map((t) => ({
          name: t.name,
          requiresApproval: t.requiresApproval,
        })),
      },
      kado: {
        configured: kadoConfigured,
        keyStatus: kadoConfigured ? "configured-server" : "missing",
        activeProvider: active?.id ?? "none",
        freeOnly,
        defaultModel: kadoConfigured ? DEFAULT_KADO_MODEL : null,
        source: discoverySource,
        availableModelCount: check ? availableModelCount : null,
        checks: {
          apiKey: kadoConfigured ? "configured" : "missing",
          catalog: check ? discoverySource ?? "unconfigured" : "not-run",
          nativeToolCalling: "structured-action-protocol",
          authenticatedInference: kadoConfigured
            ? "ready-not-run"
            : "unverified-no-key",
          streaming: kadoConfigured
            ? "supported-not-run"
            : "unverified-no-key",
          sandboxExecution: "ready",
        },
      },
      e2b: {
        configured: isE2BConfigured(),
        keyStatus: isE2BConfigured() ? "configured-server" : "missing",
        provider: "e2b",
        plan: "hobby-optimized",
        limits: {
          maxConcurrentGlobal: getCloudBudgetConfig().maxConcurrentGlobal,
          maxConcurrentPerUser: getCloudBudgetConfig().maxConcurrentPerUser,
          maxSessionSeconds: getCloudBudgetConfig().maxSessionSeconds,
          idleShutdownSeconds: getCloudBudgetConfig().idleShutdownSeconds,
        },
      },
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      },
    },
  );
}
