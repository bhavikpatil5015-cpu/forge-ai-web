/**
 * Orivelo AI — Phase 5.2.2 AntiGem-Inspired Unified Runtime Controller
 *
 * Single client/server-safe orchestration layer unifying:
 * - Persistent session identifiers (localStorage / pluggable persistence)
 * - Monotonic sequence-based event streaming & duplicate suppression
 * - Duplicate tool/execution idempotency guards
 * - Heartbeat & stale-session health monitoring
 * - Exponential backoff reconnection planning
 * - Checkpoint-based crash recovery & task resumption
 * - Cross-tab session consistency (BroadcastChannel + storage event fallback)
 * - Mobile background suspension recovery (`visibilitychange` / `pagehide`)
 * - Safe Code Studio synchronization (prevents overwriting unsaved user edits)
 */

import {
  RuntimeSessionManager,
  type RuntimeCheckpoint,
  type RuntimeSessionEvent,
  type RuntimeSessionRecord,
  type RuntimeSessionState,
} from "./session-manager.ts";
import { nextReconnectDelayMs } from "../sse.ts";

export type RuntimeEngineKind = "orivelo" | "cline";

export interface UnifiedRuntimeSnapshot {
  sessionId: string;
  userId: string;
  engine: RuntimeEngineKind;
  state: RuntimeSessionState;
  lastSeq: number;
  lastHeartbeatAt: number;
  updatedAt: number;
  checkpointId?: string;
  error?: string;
}

export interface StudioFileConflictCheck {
  path: string;
  unsavedPaths: ReadonlySet<string>;
  expectedRevision?: string;
  currentRevision?: string;
}

export interface StudioFileConflictResult {
  allowed: boolean;
  reason?: "unsaved_user_edits" | "revision_conflict";
  message?: string;
}

export interface UnifiedRuntimeOptions {
  userId: string;
  engine?: RuntimeEngineKind;
  storageKeyPrefix?: string;
  staleAfterMs?: number;
  maxReconnectAttempts?: number;
  sessions?: RuntimeSessionManager;
  onSyncMessage?: (snapshot: UnifiedRuntimeSnapshot) => void;
  onSuspend?: (snapshot: UnifiedRuntimeSnapshot | null) => void;
  onResume?: (snapshot: UnifiedRuntimeSnapshot | null) => void;
}

const DEFAULT_STALE_MS = 45_000;
const DEFAULT_MAX_RECONNECTS = 6;
const CHANNEL_NAME = "orivelo:runtime:sync:v1";

/**
 * Prevents Agent file modifications from silently overwriting unsaved user
 * edits or stale file revisions inside Code Studio.
 */
export function checkStudioWriteConflict(
  check: StudioFileConflictCheck,
): StudioFileConflictResult {
  if (check.unsavedPaths.has(check.path)) {
    return {
      allowed: false,
      reason: "unsaved_user_edits",
      message: `Skipped automatic edit to ${check.path}: unsaved user changes are open in the editor.`,
    };
  }
  if (
    check.expectedRevision !== undefined &&
    check.currentRevision !== undefined &&
    check.expectedRevision !== check.currentRevision
  ) {
    return {
      allowed: false,
      reason: "revision_conflict",
      message: `Skipped automatic edit to ${check.path}: file changed since planning started.`,
    };
  }
  return { allowed: true };
}

/**
 * Redacts common secret patterns before sending tool output or runtime logs
 * back to the model, browser UI, or persistent storage.
 */
export function redactRuntimeSecrets(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/sk-or-[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/kado_live_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/e2b_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi, "[REDACTED_KEY]")
    .replace(/ghp_[A-Za-z0-9]{20,}/g, "[REDACTED_TOKEN]");
}

/**
 * Wraps untrusted project files or tool outputs in explicit data-only
 * boundaries to reduce prompt-injection risk.
 */
export function frameUntrustedData(label: string, content: string): string {
  const safeLabel = label.replace(/[\r\n\[\]]/g, "_").slice(0, 80);
  const redacted = redactRuntimeSecrets(content);
  return `[UNTRUSTED_DATA:${safeLabel}]\n${redacted}\n[/UNTRUSTED_DATA:${safeLabel}]`;
}

export class UnifiedRuntimeController {
  readonly userId: string;
  readonly engine: RuntimeEngineKind;
  readonly sessions: RuntimeSessionManager;
  private readonly storageKey: string;
  private readonly staleAfterMs: number;
  private readonly maxReconnectAttempts: number;
  private readonly onSyncMessage?: (snapshot: UnifiedRuntimeSnapshot) => void;
  private readonly onSuspend?: (snapshot: UnifiedRuntimeSnapshot | null) => void;
  private readonly onResume?: (snapshot: UnifiedRuntimeSnapshot | null) => void;

  private activeSessionId: string | null = null;
  private lastHeartbeatAt = 0;
  private reconnectAttempts = 0;
  private executedKeys = new Set<string>();
  private seenEventSeq = new Map<string, number>();
  private channel: BroadcastChannel | null = null;
  private cleanupListeners: Array<() => void> = [];
  private disposed = false;

  constructor(options: UnifiedRuntimeOptions) {
    this.userId = options.userId;
    this.engine = options.engine ?? "orivelo";
    this.sessions = options.sessions ?? new RuntimeSessionManager();
    this.storageKey = `${options.storageKeyPrefix ?? "orivelo:runtime"}:${options.userId}`;
    this.staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_MS;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECTS;
    this.onSyncMessage = options.onSyncMessage;
    this.onSuspend = options.onSuspend;
    this.onResume = options.onResume;
  }

  /**
   * Initialize browser cross-tab sync and mobile suspension listeners.
   * Safe to call in SSR/Worker environments (no-ops when DOM globals are absent).
   */
  initialize(): UnifiedRuntimeSnapshot {
    const persisted = this.loadPersistedSnapshot();
    const session = persisted
      ? this.ensureSession(persisted.sessionId, persisted.engine)
      : this.startSession();
    this.activeSessionId = session.id;
    this.lastHeartbeatAt = persisted?.lastHeartbeatAt ?? Date.now();
    if (persisted?.lastSeq) {
      this.seenEventSeq.set(session.id, persisted.lastSeq);
    }
    this.attachBrowserHooks();
    const snapshot = this.getSnapshot(session.id)!;
    this.persistSnapshot(snapshot);
    return snapshot;
  }

  ensureSession(
    sessionId: string,
    engine: RuntimeEngineKind = this.engine,
  ): RuntimeSessionRecord {
    const existing = this.sessions.getSession(sessionId);
    if (existing) return existing;
    return this.sessions.createSession(this.userId, engine, sessionId);
  }

  startSession(
    engine: RuntimeEngineKind = this.engine,
    sessionId = crypto.randomUUID(),
  ): RuntimeSessionRecord {
    const session = this.sessions.createSession(this.userId, engine, sessionId);
    this.activeSessionId = session.id;
    this.lastHeartbeatAt = Date.now();
    this.reconnectAttempts = 0;
    this.seenEventSeq.set(session.id, 0);
    const snapshot = this.getSnapshot(session.id)!;
    this.persistAndBroadcast(snapshot);
    return session;
  }

  getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  /**
   * Prevent duplicate tool or action execution across reconnects/replays.
   */
  claimExecution(idempotencyKey: string): boolean {
    if (!idempotencyKey || this.executedKeys.has(idempotencyKey)) return false;
    this.executedKeys.add(idempotencyKey);
    if (this.executedKeys.size > 500) {
      const oldest = this.executedKeys.values().next().value;
      if (oldest) this.executedKeys.delete(oldest);
    }
    return true;
  }

  recordEvent(
    type: RuntimeSessionEvent["type"],
    details?: {
      sessionId?: string;
      message?: string;
      data?: Record<string, unknown>;
      externalSeq?: number;
    },
  ): RuntimeSessionEvent | null {
    const id = details?.sessionId ?? this.activeSessionId;
    if (!id) return null;
    if (typeof details?.externalSeq === "number") {
      const prev = this.seenEventSeq.get(id) ?? 0;
      if (details.externalSeq <= prev) return null;
      this.seenEventSeq.set(id, details.externalSeq);
    }
    const event = this.sessions.emit(id, type, {
      message: details?.message ? redactRuntimeSecrets(details.message) : undefined,
      data: details?.data,
    });
    if (event) {
      this.lastHeartbeatAt = event.timestamp;
      if (details?.externalSeq === undefined) {
        this.seenEventSeq.set(id, event.seq);
      }
      const snapshot = this.getSnapshot(id);
      if (snapshot) this.persistAndBroadcast(snapshot);
    }
    return event;
  }

  recordHeartbeat(sessionId = this.activeSessionId): number {
    this.lastHeartbeatAt = Date.now();
    this.reconnectAttempts = 0;
    if (sessionId) {
      const snapshot = this.getSnapshot(sessionId);
      if (snapshot) this.persistSnapshot(snapshot);
    }
    return this.lastHeartbeatAt;
  }

  saveCheckpoint(
    label: string,
    payload: unknown,
    sessionId = this.activeSessionId,
  ): RuntimeCheckpoint | null {
    if (!sessionId) return null;
    const cp = this.sessions.saveCheckpoint(sessionId, label, payload);
    const snapshot = this.getSnapshot(sessionId);
    if (cp && snapshot) {
      this.persistAndBroadcast({ ...snapshot, checkpointId: cp.id });
    }
    return cp;
  }

  recoverFromCheckpoint(sessionId = this.activeSessionId, checkpointId?: string) {
    if (!sessionId) return null;
    return this.sessions.recoverSession(sessionId, checkpointId);
  }

  replaySince(sessionId: string, lastSeq: number): RuntimeSessionEvent[] {
    return this.sessions.replaySince(sessionId, lastSeq);
  }

  cancel(reason = "Cancelled by user", sessionId = this.activeSessionId): boolean {
    if (!sessionId) return false;
    const ok = this.sessions.cancelSession(sessionId, reason);
    const snapshot = this.getSnapshot(sessionId);
    if (ok && snapshot) this.persistAndBroadcast(snapshot);
    return ok;
  }

  scheduleReconnect(): { shouldRetry: boolean; delayMs: number; attempt: number } {
    if (this.disposed || this.reconnectAttempts >= this.maxReconnectAttempts) {
      return { shouldRetry: false, delayMs: 0, attempt: this.reconnectAttempts };
    }
    const attempt = this.reconnectAttempts;
    this.reconnectAttempts += 1;
    return {
      shouldRetry: true,
      delayMs: nextReconnectDelayMs(attempt),
      attempt: this.reconnectAttempts,
    };
  }

  isSessionStale(now = Date.now()): boolean {
    const id = this.activeSessionId;
    if (!id) return false;
    const s = this.sessions.getSession(id);
    if (!s || (s.state !== "running" && s.state !== "awaiting_approval")) {
      return false;
    }
    return now - this.lastHeartbeatAt > this.staleAfterMs;
  }

  getSnapshot(sessionId = this.activeSessionId): UnifiedRuntimeSnapshot | null {
    if (!sessionId) return null;
    const s = this.sessions.getSession(sessionId);
    if (!s) return null;
    return {
      sessionId: s.id,
      userId: s.userId,
      engine: s.engine,
      state: s.state,
      lastSeq: s.lastSeq,
      lastHeartbeatAt: this.lastHeartbeatAt || s.updatedAt,
      updatedAt: s.updatedAt,
      checkpointId: s.checkpoints.at(-1)?.id,
      error: s.error,
    };
  }

  getHealth(now = Date.now()) {
    return {
      ...this.sessions.health(),
      activeSessionId: this.activeSessionId,
      engine: this.engine,
      lastHeartbeatAt: this.lastHeartbeatAt,
      stale: this.isSessionStale(now),
      reconnectAttempts: this.reconnectAttempts,
      dedupeKeysTracked: this.executedKeys.size,
      crossTabSync: Boolean(this.channel),
    };
  }

  dispose() {
    this.disposed = true;
    for (const fn of this.cleanupListeners.splice(0)) {
      try {
        fn();
      } catch {
        // Ignore teardown failures
      }
    }
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // Ignore close failures
      }
      this.channel = null;
    }
  }

  private loadPersistedSnapshot(): UnifiedRuntimeSnapshot | null {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<UnifiedRuntimeSnapshot>;
      if (
        !parsed ||
        typeof parsed.sessionId !== "string" ||
        parsed.userId !== this.userId
      ) {
        return null;
      }
      return {
        sessionId: parsed.sessionId,
        userId: parsed.userId,
        engine: parsed.engine === "cline" ? "cline" : "orivelo",
        state: parsed.state ?? "idle",
        lastSeq: typeof parsed.lastSeq === "number" ? parsed.lastSeq : 0,
        lastHeartbeatAt:
          typeof parsed.lastHeartbeatAt === "number"
            ? parsed.lastHeartbeatAt
            : Date.now(),
        updatedAt:
          typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
        checkpointId: parsed.checkpointId,
        error: parsed.error,
      };
    } catch {
      return null;
    }
  }

  private persistSnapshot(snapshot: UnifiedRuntimeSnapshot) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(this.storageKey, JSON.stringify(snapshot));
    } catch {
      // Storage quota exceeded or unavailable; keep in-memory state.
    }
  }

  private persistAndBroadcast(snapshot: UnifiedRuntimeSnapshot) {
    this.persistSnapshot(snapshot);
    try {
      this.channel?.postMessage(snapshot);
    } catch {
      // Ignore closed channel errors.
    }
  }

  private attachBrowserHooks() {
    if (this.cleanupListeners.length > 0) return;

    if (typeof BroadcastChannel !== "undefined") {
      try {
        const ch = new BroadcastChannel(CHANNEL_NAME);
        const onMsg = (ev: MessageEvent<UnifiedRuntimeSnapshot>) => {
          const data = ev.data;
          if (!data || data.userId !== this.userId) return;
          this.handleExternalSnapshot(data);
        };
        ch.addEventListener("message", onMsg);
        this.channel = ch;
        this.cleanupListeners.push(() => ch.removeEventListener("message", onMsg));
      } catch {
        this.channel = null;
      }
    }

    if (typeof window !== "undefined") {
      const onStorage = (ev: StorageEvent) => {
        if (ev.key !== this.storageKey || !ev.newValue) return;
        try {
          const data = JSON.parse(ev.newValue) as UnifiedRuntimeSnapshot;
          if (data?.userId === this.userId) this.handleExternalSnapshot(data);
        } catch {
          // Ignore malformed external storage payloads.
        }
      };
      window.addEventListener("storage", onStorage);
      this.cleanupListeners.push(() =>
        window.removeEventListener("storage", onStorage),
      );

      const onPageHide = () => {
        const snap = this.getSnapshot();
        if (snap) this.persistSnapshot(snap);
        this.onSuspend?.(snap);
      };
      window.addEventListener("pagehide", onPageHide);
      this.cleanupListeners.push(() =>
        window.removeEventListener("pagehide", onPageHide),
      );
    }

    if (typeof document !== "undefined") {
      const onVisibility = () => {
        const snap = this.getSnapshot();
        if (document.visibilityState === "hidden") {
          if (snap) this.persistSnapshot(snap);
          this.onSuspend?.(snap);
        } else if (document.visibilityState === "visible") {
          this.onResume?.(this.loadPersistedSnapshot() ?? snap);
        }
      };
      document.addEventListener("visibilitychange", onVisibility);
      this.cleanupListeners.push(() =>
        document.removeEventListener("visibilitychange", onVisibility),
      );
    }
  }

  private handleExternalSnapshot(data: UnifiedRuntimeSnapshot) {
    if (this.disposed) return;
    if (data.lastHeartbeatAt > this.lastHeartbeatAt) {
      this.lastHeartbeatAt = data.lastHeartbeatAt;
    }
    this.onSyncMessage?.(data);
  }
}
