/**
 * Orivelo AI — Phase 5.2.2 Durable Server Runtime Persistence Adapter
 *
 * Bridges the AntiGem-inspired `RuntimeSessionManager` with Supabase durable
 * persistence (`runtime_sessions`, `runtime_events`). Falls back honestly to
 * in-isolate memory if the additive Phase 5.2.2 migration has not yet been
 * applied to the connected database, always exposing `persistenceMode`.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  globalRuntimeSessions,
  type RuntimeSessionEvent,
  type RuntimeSessionState,
} from "../lib/engine/session-manager.ts";
import { redactRuntimeSecrets } from "../lib/engine/unified-runtime.ts";

export type RuntimePersistenceMode = "supabase" | "isolate-memory";

export interface PersistedSessionSummary {
  id: string;
  engine: "orivelo" | "cline";
  state: RuntimeSessionState;
  lastSeq: number;
  checkpointLabel: string | null;
  persistenceMode: RuntimePersistenceMode;
}

export async function ensureDurableSession(
  client: SupabaseClient,
  userId: string,
  sessionId: string,
  engine: "orivelo" | "cline",
  projectId?: string,
  idempotencyKey?: string,
): Promise<PersistedSessionSummary> {
  if (!globalRuntimeSessions.getSession(sessionId)) {
    globalRuntimeSessions.createSession(userId, engine, sessionId);
  }
  try {
    const { data, error } = await client.rpc("runtime_session_upsert", {
      p_session_id: sessionId,
      p_engine: engine,
      p_project_id: projectId ?? null,
      p_idempotency_key: idempotencyKey ?? null,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (row && typeof row.id === "string") {
      return {
        id: row.id,
        engine,
        state: (row.state as RuntimeSessionState) ?? "idle",
        lastSeq: Number(row.last_seq ?? 0),
        checkpointLabel:
          typeof row.checkpoint_label === "string" ? row.checkpoint_label : null,
        persistenceMode: "supabase",
      };
    }
  } catch {
    // Migration not yet applied or transient DB error — use isolate memory honestly.
  }
  const local = globalRuntimeSessions.getSession(sessionId)!;
  return {
    id: local.id,
    engine: local.engine,
    state: local.state,
    lastSeq: local.lastSeq,
    checkpointLabel: local.checkpoints.at(-1)?.label ?? null,
    persistenceMode: "isolate-memory",
  };
}

export async function appendDurableEvent(
  client: SupabaseClient,
  sessionId: string,
  type: RuntimeSessionEvent["type"],
  details?: {
    message?: string;
    data?: Record<string, unknown>;
    idempotencyKey?: string;
  },
): Promise<{ seq: number; deduplicated: boolean; persistenceMode: RuntimePersistenceMode }> {
  const safeMessage = details?.message
    ? redactRuntimeSecrets(details.message).slice(0, 4000)
    : undefined;
  const localEvent = globalRuntimeSessions.emit(sessionId, type, {
    message: safeMessage,
    data: details?.data,
  });

  try {
    const { data, error } = await client.rpc("runtime_event_append", {
      p_session_id: sessionId,
      p_event_type: type,
      p_message: safeMessage ?? null,
      p_payload: details?.data ?? {},
      p_idempotency_key: details?.idempotencyKey ?? null,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (row) {
      return {
        seq: Number(row.seq ?? localEvent?.seq ?? 0),
        deduplicated: Boolean(row.deduplicated),
        persistenceMode: "supabase",
      };
    }
  } catch {
    // Graceful degradation when migration is pending.
  }
  return {
    seq: localEvent?.seq ?? 0,
    deduplicated: false,
    persistenceMode: "isolate-memory",
  };
}

export async function replayDurableEvents(
  client: SupabaseClient,
  userId: string,
  sessionId: string,
  lastSeq: number,
): Promise<{
  events: RuntimeSessionEvent[];
  persistenceMode: RuntimePersistenceMode;
  state: RuntimeSessionState | null;
}> {
  const cursor = Number.isFinite(lastSeq) && lastSeq >= 0 ? Math.floor(lastSeq) : 0;
  try {
    const [sessionRes, eventsRes] = await Promise.all([
      client
        .from("runtime_sessions")
        .select("state,last_seq")
        .eq("id", sessionId)
        .eq("user_id", userId)
        .maybeSingle(),
      client
        .from("runtime_events")
        .select("seq,session_id,event_type,message,payload,created_at")
        .eq("session_id", sessionId)
        .eq("user_id", userId)
        .gt("seq", cursor)
        .order("seq", { ascending: true })
        .limit(200),
    ]);
    if (sessionRes.error || eventsRes.error) {
      throw sessionRes.error ?? eventsRes.error;
    }
    if (sessionRes.data) {
      const events: RuntimeSessionEvent[] = (eventsRes.data ?? []).map((row) => ({
        seq: Number(row.seq),
        sessionId: String(row.session_id),
        timestamp: row.created_at ? Date.parse(String(row.created_at)) : Date.now(),
        type: String(row.event_type) as RuntimeSessionEvent["type"],
        ...(row.message ? { message: String(row.message) } : {}),
        ...(row.payload && typeof row.payload === "object"
          ? { data: row.payload as Record<string, unknown> }
          : {}),
      }));
      return {
        events,
        persistenceMode: "supabase",
        state: sessionRes.data.state as RuntimeSessionState,
      };
    }
  } catch {
    // Fall back to isolate ring buffer.
  }
  const local = globalRuntimeSessions.getSession(sessionId);
  if (!local || local.userId !== userId) {
    return { events: [], persistenceMode: "isolate-memory", state: null };
  }
  return {
    events: globalRuntimeSessions.replaySince(sessionId, cursor),
    persistenceMode: "isolate-memory",
    state: local.state,
  };
}

export async function saveDurableCheckpoint(
  client: SupabaseClient,
  sessionId: string,
  label: string,
  payload: unknown,
): Promise<{ ok: boolean; persistenceMode: RuntimePersistenceMode }> {
  globalRuntimeSessions.saveCheckpoint(sessionId, label, payload);
  try {
    const { data, error } = await client.rpc("runtime_session_checkpoint", {
      p_session_id: sessionId,
      p_label: label,
      p_payload: payload ?? {},
    });
    if (error) throw error;
    return { ok: Boolean(data), persistenceMode: "supabase" };
  } catch {
    return { ok: true, persistenceMode: "isolate-memory" };
  }
}
