// Both upstream and client use single-line JSON SSE events.
export async function* events(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  const reader = stream.getReader(),
    decoder = new TextDecoder();
  let buffer = "";
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : (lines.pop() ?? "");
      if (buffer.length > 262144 || lines.some((line) => line.length > 262144))
        throw Error("Oversized event");
      for (const line of lines)
        if (line.startsWith("data:")) yield line.slice(5).trim();
      if (done) break;
    }
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export interface RuntimeSSEEvent {
  seq?: number;
  sessionId?: string;
  engine?: "orivelo" | "cline";
  event?: string;
  stage?: string;
  step?: number;
  timestamp?: number;
  heartbeat?: boolean;
  delta?: string;
  done?: boolean;
  error?: string;
  checkpointId?: string;
  capabilities?: string[];
  roles?: string[];
  turns?: number;
}

/**
 * Suppresses duplicate SSE events during stream replay or reconnects using
 * monotonic sequence numbers and optional explicit event keys.
 */
export function createEventDeduplicator(initialCursor = 0) {
  let highestSeq = Number.isFinite(initialCursor) && initialCursor >= 0 ? initialCursor : 0;
  const seenKeys = new Set<string>();
  const MAX_KEYS = 512;

  return {
    get cursor() {
      return highestSeq;
    },
    accept(ev: RuntimeSSEEvent, eventKey?: string): boolean {
      if (eventKey) {
        if (seenKeys.has(eventKey)) return false;
        seenKeys.add(eventKey);
        if (seenKeys.size > MAX_KEYS) {
          const oldest = seenKeys.values().next().value;
          if (oldest !== undefined) seenKeys.delete(oldest);
        }
      }
      if (typeof ev.seq === "number" && Number.isFinite(ev.seq)) {
        if (ev.seq <= highestSeq) return false;
        highestSeq = ev.seq;
      }
      return true;
    },
    reset(cursor = 0) {
      highestSeq = Number.isFinite(cursor) && cursor >= 0 ? cursor : 0;
      seenKeys.clear();
    },
  };
}

/**
 * Computes bounded exponential backoff delay (ms) for SSE reconnection.
 */
export function nextReconnectDelayMs(
  attempt: number,
  options?: { baseMs?: number; maxMs?: number; jitterRatio?: number },
): number {
  const base = options?.baseMs ?? 500;
  const max = options?.maxMs ?? 15_000;
  const jitterRatio = options?.jitterRatio ?? 0.2;
  const exp = Math.min(max, base * Math.pow(2, Math.max(0, Math.min(attempt, 10))));
  const jitter = exp * jitterRatio * (Math.random() * 2 - 1);
  return Math.max(100, Math.round(exp + jitter));
}
