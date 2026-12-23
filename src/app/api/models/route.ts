import { NextResponse } from "next/server";
import {
  DEFAULT_OPENROUTER_MODEL,
  OPENROUTER_FREE_MODELS,
} from "@/lib/models";
import { providerCapabilities, isOpenRouterFreeOnly } from "@/server/providers";

export const dynamic = "force-dynamic";

export function GET() {
  const providers = providerCapabilities();
  const active = providers.find((p) => p.configured);
  const freeOnly = isOpenRouterFreeOnly();
  return NextResponse.json(
    {
      activeProvider: active?.id ?? "none",
      freeOnly,
      defaultModel:
        active?.id === "openrouter"
          ? process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL
          : null,
      models: OPENROUTER_FREE_MODELS.filter((m) => !freeOnly || m.free),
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
