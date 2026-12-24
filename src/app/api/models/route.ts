import { NextResponse } from "next/server";
import { DEFAULT_KADO_MODEL } from "@/lib/models";
import { discoverModels } from "@/server/model-registry";
import { isFreeOnlyMode, providerCapabilities } from "@/server/providers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const providers = providerCapabilities();
  const active = providers.find((p) => p.configured);
  const freeOnly = isFreeOnlyMode();
  const discovery = await discoverModels(freeOnly, req.signal);
  return NextResponse.json(
    {
      activeProvider: active?.id ?? "none",
      freeOnly,
      source: discovery.source,
      fetchedAt: discovery.fetchedAt,
      defaultModel: active?.id === "kado" ? DEFAULT_KADO_MODEL : null,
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
