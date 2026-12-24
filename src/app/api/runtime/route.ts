import { z } from "zod";
import { identity } from "@/server/auth";
import { body, Problem, route } from "@/server/security";
import {
  globalRuntimeSessions,
} from "@/lib/engine/session-manager";
import {
  appendDurableEvent,
  replayDurableEvents,
  saveDurableCheckpoint,
} from "@/server/runtime-store";
import { getRouteDiagnostics } from "@/server/route-engine";
import { globalToolBridge } from "@/server/tool-bridge";

const actionSchema = z.object({
  action: z.enum(["cancel", "checkpoint", "resume", "tool_result"]),
  sessionId: z.uuid(),
  label: z.string().trim().min(1).max(200).optional(),
  reason: z.string().trim().min(1).max(300).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  toolResult: z.unknown().optional(),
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
