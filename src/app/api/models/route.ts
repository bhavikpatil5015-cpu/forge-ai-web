import { NextResponse } from "next/server";
import { DEFAULT_OPENROUTER_MODEL } from "@/lib/models";
import { discoverModels } from "@/server/model-registry";
import { providerCapabilities, isOpenRouterFreeOnly } from "@/server/providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const providers = providerCapabilities();
  const active = providers.find((p) => p.configured);
  const freeOnly = isOpenRouterFreeOnly();
  const discovery = await discoverModels(freeOnly, req.signal);
  return NextResponse.json(
    {
      activeProvider: active?.id ?? "none",
      freeOnly,
      source: discovery.source,
      fetchedAt: discovery.fetchedAt,
      defaultModel:
        active?.id === "openrouter"
          ? process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL
          : null,
      models: discovery.models,
      providers: providers.map(({ id, label, configured, contextLimit }) => ({
        id,
        label,
        configured,
        contextLimit,
      })),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      },
    },
  );
}
