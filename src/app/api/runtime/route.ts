import { z } from "zod";
import { identity } from "@/server/auth";
import { database } from "@/server/database";
import { finish, reserve } from "@/server/usage";
import { body, Problem, route } from "@/server/security";
import {
  globalRuntimeSessions,
} from "@/lib/engine/session-manager";
import {
  appendDurableEvent,
  replayDurableEvents,
  saveDurableCheckpoint,
} from "@/server/runtime-store";
import {
  executeWithRouteFallback,
  getActiveModelCatalog,
  getRouteDiagnostics,
  planServerRoute,
} from "@/server/route-engine";
import { globalToolBridge } from "@/server/tool-bridge";
import {
  complete,
  type ToolDefinition,
  type Turn,
} from "@/server/intelligence";
import { isFreeOnlyMode } from "@/server/providers";
import { isDaytonaConfigured } from "@/server/daytona";
import { parseStructuredActions } from "@/lib/sandbox/structured-actions";
import {
  DAYTONA_ACTION_INSTRUCTIONS,
  parseDaytonaStructuredActions,
} from "@/lib/daytona-actions";
import { buildOriveloSystemPrompt } from "@/lib/system-context";

const turnMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string().max(120_000),
  tool_call_id: z.string().max(160).optional(),
  tool_calls: z
    .array(
      z.object({
        id: z.string().max(160),
        type: z.literal("function"),
        function: z.object({
          name: z.string().max(100),
          arguments: z.string().max(262_144),
        }),
      }),
    )
    .max(20)
    .optional(),
});

const toolDefSchema = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z.string().max(100),
    description: z.string().max(800),
    parameters: z.record(z.string(), z.unknown()),
  }),
});

const actionSchema = z.object({
  action: z.enum(["cancel", "checkpoint", "resume", "tool_result", "sandbox_model_turn"]),
  runtimeTarget: z.enum(["cloud", "daytona", "browser"]).optional(),
  sessionId: z.uuid(),
  label: z.string().trim().min(1).max(200).optional(),
  reason: z.string().trim().min(1).max(300).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  toolResult: z.unknown().optional(),
  messages: z.array(turnMessageSchema).max(40).optional(),
  tools: z.array(toolDefSchema).max(20).optional(),
  model: z.string().trim().min(3).max(160).optional(),
  prompt: z.string().max(12_000).optional(),
  timezone: z.string().max(80).optional(),
  lastSeq: z.number().int().nonnegative().optional(),
});

/**
 * GET /api/runtime
 * - Without query params: returns authenticated runtime health snapshot.
 * - With `?sessionId=<uuid>&lastSeq=<n>`: replays missed monotonic events for
 *   SSE reconnection and Worker isolate recovery.
 */
export const GET = route(async (req) => {
  const { id, client } = await identity(req);
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId");
  if (!sessionId) {
    return {
      ok: true,
      health: globalRuntimeSessions.health(),
      daytona: {
        provider: "daytona",
        configured: isDaytonaConfigured(),
      },
      route: getRouteDiagnostics(),
      toolBridge: globalToolBridge.stats(),
      timestamp: Date.now(),
    };
  }
  const parsed = z.uuid().safeParse(sessionId);
  if (!parsed.success) throw new Problem(400, "Invalid sessionId.");
  const lastSeqRaw = Number(url.searchParams.get("lastSeq") ?? "0");
  const lastSeq = Number.isFinite(lastSeqRaw) && lastSeqRaw >= 0 ? Math.floor(lastSeqRaw) : 0;
  const replay = await replayDurableEvents(client, id, parsed.data, lastSeq);
  return {
    ok: true,
    sessionId: parsed.data,
    lastSeq,
    ...replay,
  };
});

/**
 * POST /api/runtime
 * Explicit session control: cancel, save checkpoint, or resume/replay.
 */
export const POST = route(async (req) => {
  const { id, client } = await identity(req);
  const input = await body(req, actionSchema);

  if (input.action === "cancel") {
    const local = globalRuntimeSessions.getSession(input.sessionId);
    if (local && local.userId !== id) {
      throw new Problem(403, "Session access denied.");
    }
    const cancelled = globalRuntimeSessions.cancelSession(
      input.sessionId,
      input.reason ?? "Cancelled by user",
    );
    globalToolBridge.cancelSession(
      input.sessionId,
      input.reason ?? "Cancelled by user",
    );
    const appended = await appendDurableEvent(
      client,
      input.sessionId,
      "task_cancelled",
      {
        message: input.reason ?? "Cancelled by user",
        idempotencyKey: `cancel:${input.sessionId}`,
      },
    );
    return { ok: true, cancelled, ...appended };
  }

  if (input.action === "tool_result") {
    const resolved = globalToolBridge.resolveResult(id, input.toolResult);
    if (!resolved.ok) {
      throw new Problem(resolved.status, resolved.message);
    }
    return { ok: true, message: resolved.message, sessionId: input.sessionId };
  }

  if (input.action === "sandbox_model_turn") {
    if (!input.messages?.length) {
      throw new Problem(400, "messages are required for sandbox_model_turn.");
    }
    const freeOnly = isFreeOnlyMode();
    const activeCatalog = await getActiveModelCatalog(freeOnly, req.signal);
    const routePlan = await planServerRoute(
      {
        prompt: input.prompt ?? input.messages.at(-1)?.content ?? "Build web app",
        freeOnly,
        clineAvailable: true,
      },
      { catalog: activeCatalog.models, signal: req.signal },
    );
    const requested = input.model
      ? activeCatalog.models.find(
          (m) => m.id === input.model && m.status === "available",
        )
      : undefined;
    const initialModel =
      requested ?? routePlan.decision.selectedModel ?? activeCatalog.models[0];
    if (!initialModel) {
      throw new Problem(
        503,
        "No authorized Kado model is currently available. Verify KADO_API_KEY is configured.",
      );
    }
    const tools = (input.tools ?? []) as ToolDefinition[];
    const baseMessages = input.messages as Turn[];
    const awarenessPrompt = buildOriveloSystemPrompt({
      mode: "cloud-agent",
      prompt: input.prompt ?? baseMessages.at(-1)?.content ?? "",
      timezone: input.timezone,
      tools: {
        tavilyConfigured: Boolean(process.env.TAVILY_API_KEY?.trim()),
        browserEnabled: process.env.ORIVELO_BROWSER_FREE === "1",
        daytonaConfigured: isDaytonaConfigured(),
        supabaseConfigured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()),
        codeGraphAvailable: true,
        selfHealAvailable: true,
        ideAvailable: true,
      },
      textOnlyTurn: false,
    });
    const useDaytona =
      input.runtimeTarget === "daytona" ||
      input.runtimeTarget === "cloud" ||
      (input.runtimeTarget !== "browser" && isDaytonaConfigured());
    const hasAwareness = baseMessages.some(
      (m) => m.role === "system" && m.content.includes("Verified platform status:"),
    );
    const messages: Turn[] = hasAwareness
      ? baseMessages
      : [
          {
            role: "system",
            content: useDaytona
              ? `${awarenessPrompt}\n\n${DAYTONA_ACTION_INSTRUCTIONS}`
              : awarenessPrompt,
          },
          ...baseMessages,
        ];
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(90_000)]);
    const turnRequestId = crypto.randomUUID();
    await reserve(id, turnRequestId, "agent");
    let turnOutcome: {
      result: Awaited<ReturnType<typeof complete>>;
      modelUsed: { id: string };
      fallbacksUsed: number;
    };
    try {
      turnOutcome = await executeWithRouteFallback({
        initialModel,
        classification: {
          ...routePlan.decision.classification,
          requiresTools: false,
        },
        catalog: activeCatalog.models,
        signal,
        freeOnly,
        maxFallbacks: 2,
        toolCallAttempted: false,
        run: (model) => complete(messages, signal, () => {}, false, id, model.id),
      });
    } catch (err) {
      await finish(id, turnRequestId, signal.aborted ? "cancelled" : "failed").catch(
        () => undefined,
      );
      throw err;
    }
    const { result, modelUsed, fallbacksUsed } = turnOutcome;
    await finish(id, turnRequestId, "done").catch(() => undefined);
    try {
      await database().from("usage_records").insert({
        user_id: id,
        task_id: turnRequestId,
        step: 0,
        input_tokens: typeof result.input === "number" ? result.input : null,
        output_tokens: typeof result.output === "number" ? result.output : null,
      });
    } catch {
      console.warn("[orivelo:runtime] usage_record_insert_failed");
    }
    const parsed = useDaytona
      ? parseDaytonaStructuredActions(result.text ?? "", messages.length)
      : parseStructuredActions(result.text ?? "", messages.length);
    const structuredToolCalls = parsed.actions.map((a) => ({
      id: a.id,
      type: "function" as const,
      function: {
        name: a.tool,
        arguments: JSON.stringify(a.input),
      },
    }));
    const finalToolCalls =
      result.toolCalls && result.toolCalls.length > 0
        ? result.toolCalls
        : structuredToolCalls;
    console.info("[orivelo:runtime] sandbox_model_turn", {
      sessionId: input.sessionId,
      provider: "kado",
      runtimeTarget: useDaytona ? "daytona" : "browser",
      modelUsed: modelUsed.id,
      catalogSource: activeCatalog.source,
      toolCount: tools.length,
      toolCallsReturned: finalToolCalls.length,
      actionParseErrors: parsed.errors.length,
      fallbacksUsed,
      kadoKeyConfigured: Boolean(process.env.KADO_API_KEY?.trim()),
    });
    return {
      ok: true,
      sessionId: input.sessionId,
      modelUsed: modelUsed.id,
      catalogSource: activeCatalog.source,
      fallbacksUsed,
      text: parsed.cleanText || result.text || "",
      toolCalls: finalToolCalls,
      actionErrors: parsed.errors,
      usage: { input: result.input, output: result.output },
    };
  }

  if (input.action === "checkpoint") {
    const local = globalRuntimeSessions.getSession(input.sessionId);
    if (local && local.userId !== id) {
      throw new Problem(403, "Session access denied.");
    }
    const saved = await saveDurableCheckpoint(
      client,
      input.sessionId,
      input.label ?? "Manual checkpoint",
      input.payload ?? {},
    );
    return { ...saved, sessionId: input.sessionId };
  }

  const replay = await replayDurableEvents(
    client,
    id,
    input.sessionId,
    input.lastSeq ?? 0,
  );
  return { ok: true, sessionId: input.sessionId, ...replay };
});
