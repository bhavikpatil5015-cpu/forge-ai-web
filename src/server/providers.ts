import { Problem } from "./security.ts";
import {
  DEFAULT_KADO_MODEL,
  validateModelSelection,
  type ModelOption,
} from "../lib/models.ts";

const KADO_ENDPOINT = "https://api.kado.so/v1/chat/completions";

export function isFreeOnlyMode(): boolean {
  return true;
}

function managedKado(token: string) {
  if (!token.startsWith("kado_live_") || token.startsWith("kado_live_byok_"))
    throw new Problem(503, "A Kado Managed Free key is required.");
  return {
    url: KADO_ENDPOINT,
    model: DEFAULT_KADO_MODEL,
    token,
    kado: true,
    freeOnly: true,
  };
}

export function runtime() {
  // Sole primary inference provider: Kado Managed Free.
  const kadoKey = process.env.KADO_API_KEY?.trim();
  if (kadoKey) return managedKado(kadoKey);

  // Explicit legacy runtime configuration (used for local test fixtures).
  // Never send a Kado key to an alternate endpoint.
  const url = process.env.ORIVELO_AI_URL ?? process.env.FORGE_AI_URL;
  const model = process.env.ORIVELO_AI_MODEL ?? process.env.FORGE_AI_MODEL;
  const token = process.env.ORIVELO_AI_TOKEN ?? process.env.FORGE_AI_TOKEN;
  if (url === KADO_ENDPOINT && token) return managedKado(token.trim());
  if (token?.trim().startsWith("kado_live_"))
    throw new Problem(
      503,
      "Kado credentials require the official Kado endpoint.",
    );
  if (!url || !model || !token || !url.startsWith("https://"))
    throw new Problem(
      503,
      "No authorized Kado runtime is configured. Set KADO_API_KEY to enable inference.",
    );
  return { url, model, token, kado: false, freeOnly: false };
}

export function resolveModel(
  requestedModel?: string | null,
  catalog?: readonly ModelOption[],
): string {
  const active = runtime();
  if (!active.kado) return active.model;
  if (!requestedModel || !requestedModel.trim()) return active.model;
  const check = validateModelSelection(requestedModel, active.freeOnly, catalog);
  if (!check.ok) return active.model;
  return check.model;
}

export type ProviderId = "kado" | "legacy" | "coding-runtime";

export interface ProviderDescriptor {
  contextLimit?: number;
  retryAfter?: number;
  id: ProviderId;
  label: string;
  configured: boolean;
  supportsStreaming: boolean;
  supportsAutonomousCoding: boolean;
  supportsToolExecution: boolean;
  requiresSafetyIdentifier: boolean;
  note: string;
}

/**
 * Provider registry preserving Kado Managed Free as the sole active provider.
 */
export function providerCapabilities(): ProviderDescriptor[] {
  let activeKado = false;
  let activeLegacy = false;
  try {
    const active = runtime();
    activeKado = active.kado;
    activeLegacy = !active.kado;
  } catch {
    // No runtime configured; report honestly.
  }

  return [
    {
      id: "kado",
      label: "Kado Managed Free",
      contextLimit: 16384, // local policy ceiling
      configured: activeKado,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: false, // native tool calling not assumed; uses validated structured-action protocol
      requiresSafetyIdentifier: true,
      note: "Sole active inference provider. Supports streaming responses and structured-action Sandbox execution with strict Zod validation. Web search remains disabled.",
    },
    {
      id: "legacy",
      label: "Configured Server Runtime",
      contextLimit: 16384,
      configured: activeLegacy,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: false,
      note: "Explicitly configured via ORIVELO_AI_URL / ORIVELO_AI_MODEL / ORIVELO_AI_TOKEN (used for local fixtures).",
    },
    {
      id: "coding-runtime",
      label: "Coding-Specialized Provider Slot",
      configured: false,
      supportsStreaming: false,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: false,
      note: "Reserved slot. No additional providers are enabled.",
    },
  ];
}

export function codingRoute(
  contextTokens: number,
  providers = providerCapabilities(),
) {
  return (
    providers.find(
      (p) =>
        p.id === "coding-runtime" &&
        p.configured &&
        p.supportsAutonomousCoding &&
        p.supportsToolExecution &&
        Number.isSafeInteger(contextTokens) &&
        contextTokens > 0 &&
        contextTokens <= (p.contextLimit ?? 0) &&
        Date.now() >= (p.retryAfter ?? 0),
    ) ?? null
  );
}
