/**
 * Orivelo AI — AntiGem-Inspired Unified Runtime Session Manager
 *
 * Provides lightweight, zero-dependency session lifecycle management for
 * active Agent and Code Studio executions:
 * - Monotonic sequence-numbered event ring buffer
 * - Replay/reconnection via `replaySince(sessionId, lastSeq)`
 * - Explicit cancellation via AbortController
 * - Health diagnostics snapshot
 * - Checkpoint save & recovery hooks
 */

export type RuntimeSessionState =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "cancelled"
  | "failed";

export interface RuntimeSessionEvent {
  seq: number;
  sessionId: string;
  timestamp: number;
  type:
    | "task_started"
    | "routing_started"
    | "intent_classified"
    | "model_selected"
    | "pipeline_selected"
    | "model_fallback"
    | "runtime_initialized"
    | "context_retrieved"
    | "planning_completed"
    | "text_delta"
    | "tool_requested"
    | "approval_required"
    | "tool_executed"
    | "file_changed"
    | "validation_started"
    | "error_detected"
    | "repair_applied"
    | "checkpoint_saved"
    | "task_completed"
    | "task_failed"
    | "task_cancelled";
  message?: string;
  data?: Record<string, unknown>;
}

export interface RuntimeCheckpoint {
  id: string;
  sessionId: string;
  seq: number;
  timestamp: number;
  label: string;
  payload: unknown;
}

export interface RuntimeSessionRecord {
  id: string;
  userId: string;
  engine: "orivelo" | "cline";
  state: RuntimeSessionState;
  createdAt: number;
  updatedAt: number;
  lastSeq: number;
  events: RuntimeSessionEvent[];
  checkpoints: RuntimeCheckpoint[];
  error?: string;
  controller: AbortController;
}

const DEFAULT_MAX_EVENTS = 200;
const DEFAULT_MAX_CHECKPOINTS = 12;
const DEFAULT_MAX_SESSIONS = 32;

export class RuntimeSessionManager {
  private sessions = new Map<string, RuntimeSessionRecord>();
  private readonly maxEvents: number;
  private readonly maxCheckpoints: number;
  private readonly maxSessions: number;

  constructor(options?: {
    maxEvents?: number;
    maxCheckpoints?: number;
    maxSessions?: number;
  }) {
    this.maxEvents = options?.maxEvents ?? DEFAULT_MAX_EVENTS;
    this.maxCheckpoints = options?.maxCheckpoints ?? DEFAULT_MAX_CHECKPOINTS;
    this.maxSessions = options?.maxSessions ?? DEFAULT_MAX_SESSIONS;
  }

  createSession(
    userId: string,
    engine: "orivelo" | "cline",
    sessionId = crypto.randomUUID(),
  ): RuntimeSessionRecord {
    const now = Date.now();
    const record: RuntimeSessionRecord = {
      id: sessionId,
      userId,
      engine,
      state: "idle",
      createdAt: now,
      updatedAt: now,
      lastSeq: 0,
      events: [],
      checkpoints: [],
      controller: new AbortController(),
    };
    this.sessions.set(sessionId, record);
    if (this.sessions.size > this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    return record;
  }

  getSession(sessionId: string): RuntimeSessionRecord | null {
    return this.sessions.get(sessionId) ?? null;
  }

  listSessions(userId?: string): RuntimeSessionRecord[] {
    const all = [...this.sessions.values()];
    return userId ? all.filter((s) => s.userId === userId) : all;
  }

  emit(
    sessionId: string,
    type: RuntimeSessionEvent["type"],
    details?: { message?: string; data?: Record<string, unknown> },
  ): RuntimeSessionEvent | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.lastSeq += 1;
    session.updatedAt = Date.now();
    const event: RuntimeSessionEvent = {
      seq: session.lastSeq,
      sessionId,
      timestamp: session.updatedAt,
      type,
      ...(details?.message ? { message: details.message } : {}),
      ...(details?.data ? { data: details.data } : {}),
    };
    session.events.push(event);
    if (session.events.length > this.maxEvents) {
      session.events.splice(0, session.events.length - this.maxEvents);
    }
    if (type === "task_started") session.state = "running";
    else if (type === "approval_required") session.state = "awaiting_approval";
    else if (type === "task_completed") session.state = "completed";
    else if (type === "task_cancelled") session.state = "cancelled";
    else if (type === "task_failed") {
      session.state = "failed";
      session.error = details?.message;
    }
    return event;
  }

  replaySince(sessionId: string, lastSeq: number): RuntimeSessionEvent[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    const cursor = Number.isFinite(lastSeq) && lastSeq >= 0 ? lastSeq : 0;
    return session.events.filter((e) => e.seq > cursor);
  }

  saveCheckpoint(
    sessionId: string,
    label: string,
    payload: unknown,
  ): RuntimeCheckpoint | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const cp: RuntimeCheckpoint = {
      id: crypto.randomUUID(),
      sessionId,
      seq: session.lastSeq,
      timestamp: Date.now(),
      label,
      payload,
    };
    session.checkpoints.push(cp);
    if (session.checkpoints.length > this.maxCheckpoints) {
      session.checkpoints.splice(
        0,
        session.checkpoints.length - this.maxCheckpoints,
      );
    }
    this.emit(sessionId, "checkpoint_saved", {
      message: label,
      data: { checkpointId: cp.id },
    });
    return cp;
  }

  recoverSession(
    sessionId: string,
    checkpointId?: string,
  ): { checkpoint: RuntimeCheckpoint; events: RuntimeSessionEvent[] } | null {
    const session = this.sessions.get(sessionId);
    if (!session || session.checkpoints.length === 0) return null;
    const cp = checkpointId
      ? session.checkpoints.find((c) => c.id === checkpointId)
      : session.checkpoints.at(-1);
    if (!cp) return null;
    return {
      checkpoint: cp,
      events: session.events.filter((e) => e.seq > cp.seq),
    };
  }

  cancelSession(sessionId: string, reason = "Cancelled by user"): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    if (!session.controller.signal.aborted) {
      session.controller.abort(reason);
    }
    if (session.state === "running" || session.state === "awaiting_approval" || session.state === "idle") {
      this.emit(sessionId, "task_cancelled", { message: reason });
    }
    return true;
  }

  health() {
    let running = 0;
    let failed = 0;
    for (const s of this.sessions.values()) {
      if (s.state === "running" || s.state === "awaiting_approval") running += 1;
      if (s.state === "failed") failed += 1;
    }
    return {
      totalSessions: this.sessions.size,
      runningSessions: running,
      failedSessions: failed,
      maxEventsPerSession: this.maxEvents,
      maxCheckpointsPerSession: this.maxCheckpoints,
    };
  }
}

export const globalRuntimeSessions = new RuntimeSessionManager();
