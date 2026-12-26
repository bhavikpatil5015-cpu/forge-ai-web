/**
 * Orivelo Linux Engine — Lifecycle, Singleton Session Registry & Recovery
 *
 * Guarantees:
 * - At most one active browser Linux runtime instance per (userId, projectId).
 * - Never boots Linux automatically on chat load or page navigation.
 * - Tracks real startup latency, memory pressure, command latency, and recovery.
 */

import { classifyMemoryPressure } from "./capabilities.ts";
import {
  LINUX_LIMITS,
  type LinuxRuntimeMetrics,
  type LinuxRuntimeSnapshot,
  type LinuxRuntimeState,
  type LinuxStorageBackend,
} from "./types.ts";

export interface DisposableRuntime {
  readonly sessionKey: string;
  getSnapshot(): LinuxRuntimeSnapshot;
  dispose(): Promise<void> | void;
}

const activeSessions = new Map<string, DisposableRuntime>();

export function makeSessionKey(userId: string, projectId: string): string {
  return `${userId || "anon"}::${projectId || "default"}`;
}

export function getActiveSession<T extends DisposableRuntime>(
  sessionKey: string,
): T | null {
  return (activeSessions.get(sessionKey) as T | undefined) ?? null;
}

export function registerActiveSession(runtime: DisposableRuntime): void {
  activeSessions.set(runtime.sessionKey, runtime);
}

export function unregisterActiveSession(sessionKey: string): void {
  activeSessions.delete(sessionKey);
}

export function listActiveSessionKeys(): string[] {
  return Array.from(activeSessions.keys());
}

/**
 * Disposes any other active Linux sessions so mobile/Android browsers keep
 * only a single live WASM VM in memory at a time.
 */
export async function enforceSingleActiveSession(keepKey: string): Promise<number> {
  let disposed = 0;
  for (const [key, instance] of activeSessions.entries()) {
    if (key === keepKey) continue;
    activeSessions.delete(key);
    try {
      await instance.dispose();
      disposed += 1;
    } catch {
      // Best-effort cleanup
    }
  }
  return disposed;
}

export async function disposeAllLinuxSessions(): Promise<void> {
  const entries = Array.from(activeSessions.values());
  activeSessions.clear();
  for (const instance of entries) {
    try {
      await instance.dispose();
    } catch {
      // Best-effort cleanup
    }
  }
}

export function createInitialMetrics(allocatedMemoryMb: number): LinuxRuntimeMetrics {
  return {
    bootTimeMs: null,
    assetDownloadBytes: 0,
    assetCacheHits: 0,
    allocatedMemoryMb,
    lastCommandLatencyMs: null,
    commandCount: 0,
    recoveryCount: 0,
    jsHeapUsedMb: null,
    jsHeapLimitMb: null,
    memoryPressure: "unknown",
  };
}

export class LinuxLifecycleTracker {
  readonly sessionKey: string;
  private state: LinuxRuntimeState = "uninitialized";
  private detail = "Idle (Linux assets are loaded lazily only when started).";
  private error: string | null = null;
  private cwd = "/workspace";
  private assetsAvailable: boolean | null = null;
  private storageBackend: LinuxStorageBackend;
  private metrics: LinuxRuntimeMetrics;
  private recoveryAttempts = 0;
  private listeners = new Set<(snapshot: LinuxRuntimeSnapshot) => void>();

  constructor(
    sessionKey: string,
    allocatedMemoryMb: number,
    storageBackend: LinuxStorageBackend,
  ) {
    this.sessionKey = sessionKey;
    this.storageBackend = storageBackend;
    this.metrics = createInitialMetrics(allocatedMemoryMb);
  }

  getSnapshot(): LinuxRuntimeSnapshot {
    return {
      state: this.state,
      sessionKey: this.sessionKey,
      engine: "v86",
      distribution: "Buildroot Linux (BusyBox ash)",
      cwd: this.cwd,
      detail: this.detail,
      error: this.error,
      assetsAvailable: this.assetsAvailable,
      storageBackend: this.storageBackend,
      networkMode: "disabled",
      metrics: { ...this.metrics },
      updatedAt: Date.now(),
    };
  }

  transition(
    state: LinuxRuntimeState,
    detail: string,
    options?: { error?: string | null; assetsAvailable?: boolean | null },
  ): LinuxRuntimeSnapshot {
    this.state = state;
    this.detail = detail;
    if (options?.error !== undefined) this.error = options.error;
    else if (state !== "error" && state !== "unavailable") this.error = null;
    if (options?.assetsAvailable !== undefined) {
      this.assetsAvailable = options.assetsAvailable;
    }
    const snap = this.getSnapshot();
    this.emit(snap);
    return snap;
  }

  setCwd(cwd: string): void {
    if (!cwd || cwd === this.cwd) return;
    this.cwd = cwd;
    this.emit(this.getSnapshot());
  }

  setStorageBackend(backend: LinuxStorageBackend): void {
    if (backend === this.storageBackend) return;
    this.storageBackend = backend;
    this.emit(this.getSnapshot());
  }

  recordBootMetrics(input: {
    bootTimeMs: number;
    assetDownloadBytes: number;
    assetCacheHits: number;
    allocatedMemoryMb: number;
  }): void {
    this.metrics.bootTimeMs = Math.round(input.bootTimeMs);
    this.metrics.assetDownloadBytes = input.assetDownloadBytes;
    this.metrics.assetCacheHits = input.assetCacheHits;
    this.metrics.allocatedMemoryMb = input.allocatedMemoryMb;
    this.recoveryAttempts = 0;
    this.emit(this.getSnapshot());
  }

  recordCommandLatency(latencyMs: number): void {
    this.metrics.lastCommandLatencyMs = Math.round(latencyMs);
    this.metrics.commandCount += 1;
    this.emit(this.getSnapshot());
  }

  recordMemoryReading(heapUsedMb: number | null, heapLimitMb: number | null): void {
    const reading = classifyMemoryPressure(heapUsedMb, heapLimitMb);
    this.metrics.jsHeapUsedMb = reading.heapUsedMb;
    this.metrics.jsHeapLimitMb = reading.heapLimitMb;
    this.metrics.memoryPressure = reading.level;
    this.emit(this.getSnapshot());
  }

  canAutoRecover(): boolean {
    return this.recoveryAttempts < LINUX_LIMITS.maxRecoveryAttempts;
  }

  nextRecoveryBackoffMs(): number {
    this.recoveryAttempts += 1;
    this.metrics.recoveryCount += 1;
    return Math.min(8_000, 1_000 * 2 ** (this.recoveryAttempts - 1));
  }

  resetRecovery(): void {
    this.recoveryAttempts = 0;
  }

  subscribe(listener: (snapshot: LinuxRuntimeSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clearListeners(): void {
    this.listeners.clear();
  }

  private emit(snap: LinuxRuntimeSnapshot): void {
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber exceptions
      }
    }
  }
}
