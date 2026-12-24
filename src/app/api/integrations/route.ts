import { NextResponse } from "next/server";
import {
  CLINE_LICENSE,
  CLINE_TARGET_SDK_VERSION,
  createOriveloToolRegistry,
} from "@/lib/engine/cline-adapter";
import { discoverModels } from "@/server/model-registry";
import { isOpenRouterFreeOnly, providerCapabilities } from "@/server/providers";
import { DEFAULT_OPENROUTER_MODEL } from "@/lib/models";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const check = new URL(req.url).searchParams.get("check") === "1";
  const providers = providerCapabilities();
  const active = providers.find((p) => p.configured);
  const openRouterConfigured = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const freeOnly = isOpenRouterFreeOnly();

  let openRouterReachable: boolean | null = null;
  let openRouterLatencyMs: number | null = null;
  let discoverySource: string | null = null;
  let freeModelCount = 0;
  let toolCapableFreeCount = 0;

  if (check) {
    const start = performance.now();
    const result = await discoverModels(freeOnly, req.signal);
    openRouterLatencyMs = Math.round(performance.now() - start);
    discoverySource = result.source;
    openRouterReachable = result.source === "live-openrouter";
    freeModelCount = result.models.filter((m) => m.free).length;
    toolCapableFreeCount = result.models.filter(
      (m) => m.free && m.capabilities.tools && m.status === "available",
    ).length;
  }

  return NextResponse.json(
    {
      cline: {
        sdkTargetVersion: CLINE_TARGET_SDK_VERSION,
        license: CLINE_LICENSE,
        installedInWorkerBundle: false,
        supportedNodeEngine: ">=22",
        fallbackEngine: "orivelo",
        reason:
          "@cline/agents depends on @cline/llms (14.56 MB unpacked with AWS/Vertex/SAP providers), which exceeds Cloudflare Workers Free bundle limits. Orivelo native Agent engine serves as the active runtime fallback until an isolated Node 22+ host is attached.",
        tools: createOriveloToolRegistry().map((t) => ({
          name: t.name,
          requiresApproval: t.requiresApproval,
        })),
      },
      openrouter: {
        configured: openRouterConfigured,
        keyStatus: openRouterConfigured ? "configured-server" : "missing",
        activeProvider: active?.id ?? "none",
        freeOnly,
        defaultModel: openRouterConfigured
          ? process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL
          : null,
        reachable: openRouterReachable,
        latencyMs: openRouterLatencyMs,
        source: discoverySource,
        freeModelCount: check ? freeModelCount : null,
        toolCapableFreeCount: check ? toolCapableFreeCount : null,
        // Never conflate public catalog reachability with authenticated inference.
        checks: {
          network: check ? (openRouterReachable ? "ok" : "fallback") : "not-run",
          apiKey: openRouterConfigured ? "configured" : "missing",
          freeModels: check ? (freeModelCount > 0 ? "available" : "none") : "not-run",
          toolCalling: check
            ? toolCapableFreeCount > 0
              ? "available"
              : "none"
            : "not-run",
          authenticatedInference: openRouterConfigured
            ? "ready-not-run"
            : "unverified-no-key",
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
