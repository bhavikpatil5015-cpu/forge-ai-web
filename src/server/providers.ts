import { Problem } from "./security.ts";
const KADO_ENDPOINT = "https://api.kado.so/v1/chat/completions";
function managedKado(token: string) {
  if (!token.startsWith("kado_live_") || token.startsWith("kado_live_byok_"))
    throw new Problem(503, "A Kado Managed Free key is required.");
  return { url: KADO_ENDPOINT, model: "kado", token, kado: true };
}

export function runtime() {
  // A single configured server-side runtime; no browser keys or automatic fallback.
  const kadoKey = process.env.KADO_API_KEY?.trim();
  if (kadoKey) return managedKado(kadoKey);

  // Preserve explicit legacy runtime configuration (including local fixtures).
  // Never send a Kado key to an alternate endpoint.
  // Supports ORIVELO_AI_* with backward-compatible FORGE_AI_* aliases.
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
      "No authorized AI runtime is configured. Your work can still be saved.",
    );
  return { url, model, token, kado: false };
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
 * Modular provider registry. Preserves existing Kado Managed Free usage
 * restrictions and never routes prohibited autonomous coding workloads
 * through Kado or silently falls back to unapproved providers.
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
      contextLimit: 16384, // local policy ceiling, not advertised provider capacity
      configured: activeKado,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: true,
      note: "Permitted for interactive Assistant and bounded text planning only. Web search and autonomous coding loops remain disabled.",
    },
    {
      id: "legacy",
      label: "Configured Server Runtime",
      contextLimit: 16384, // local policy ceiling, not advertised provider capacity
      configured: activeLegacy,
      supportsStreaming: true,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: false,
      note: "Explicitly configured via ORIVELO_AI_URL / ORIVELO_AI_MODEL / ORIVELO_AI_TOKEN (legacy FORGE_AI_* aliases supported).",
    },
    {
      id: "coding-runtime",
      label: "Coding-Specialized Provider Slot",
      configured: false,
      supportsStreaming: false,
      supportsAutonomousCoding: false,
      supportsToolExecution: false,
      requiresSafetyIdentifier: false,
      note: "Reserved for a future authorized coding model provider. No paid provider is enabled.",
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
