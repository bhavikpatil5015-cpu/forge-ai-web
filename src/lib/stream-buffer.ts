/**
 * Orivelo AI — Adaptive Word-by-Word Buffered Streaming Engine
 *
 * Decouples incoming backend/SSE token delivery from frame-synchronized
 * frontend rendering. Ensures:
 * - Zero flashing, flickering, or sudden whole-block text replacement
 * - Natural, slightly slower word-by-word pace with adaptive backlog catch-up
 * - Strictly forward-only cursor (already-rendered content is never mutated)
 * - Background-tab protection (no animation queue accumulation when hidden)
 * - Immediate reduced-motion bypass
 * - Immediate stop/freeze preserving rendered content
 * - Guaranteed completion flush so no buffered characters are ever lost
 */

export interface StreamBufferOptions {
  /** Called with the rendered text prefix and the newly appended slice length. */
  onUpdate: (rendered: string, appendedLength: number) => void;
  /** Called once the buffer has completely drained after complete() is invoked. */
  onComplete?: (finalText: string) => void;
  /** Respect prefers-reduced-motion by bypassing progressive reveal. */
  reducedMotion?: boolean;
  /** Base interval (ms) between small prose batches at low backlog. */
  baseIntervalMs?: number;
  /** Minimum interval (ms) during high-backlog catch-up. */
  minIntervalMs?: number;
  /** Maximum target reveal duration (ms) for a large burst so long replies stay responsive. */
  maxRevealMs?: number;
  /** Optional clock / RAF injection for deterministic unit tests. */
  now?: () => number;
  requestFrame?: (cb: (ts: number) => void) => number;
  cancelFrame?: (id: number) => void;
  isHidden?: () => boolean;
}

const MAX_CODE_BATCH_CHARS = 96;
const MIN_PROSE_BATCH_WORDS = 1;
const MAX_PROSE_BATCH_WORDS = 10;

/**
 * Counts whether an index inside `text` is currently inside an open fenced code block.
 */
function isInsideCodeFence(text: string, uptoIndex: number): boolean {
  let fences = 0;
  let pos = 0;
  while (pos < uptoIndex) {
    const lineStart = pos;
    let lineEnd = text.indexOf("\n", pos);
    if (lineEnd === -1 || lineEnd > uptoIndex) lineEnd = uptoIndex;
    let i = lineStart;
    while (i < lineEnd && (text[i] === " " || text[i] === "\t")) i++;
    if (
      text.startsWith("```", i) ||
      text.startsWith("~~~", i)
    ) {
      fences++;
    }
    if (lineEnd === uptoIndex) break;
    pos = lineEnd + 1;
  }
  return fences % 2 === 1;
}

/**
 * Advances `cursor` in `text` by roughly `targetWords` natural word boundaries
 * (or by line/chunk boundaries when inside a fenced code block).
 * Never splits UTF-16 surrogate pairs.
 */
export function nextWordBatchEnd(
  text: string,
  cursor: number,
  targetWords: number,
  inCodeFence: boolean,
): number {
  const len = text.length;
  if (cursor >= len) return len;

  if (inCodeFence) {
    // Advance faster inside code blocks by lines or bounded token chunks.
    const maxEnd = Math.min(len, cursor + Math.max(12, Math.min(MAX_CODE_BATCH_CHARS, targetWords * 16)));
    const nl = text.indexOf("\n", cursor);
    if (nl !== -1 && nl + 1 <= maxEnd) {
      return nl + 1;
    }
    let end = maxEnd;
    if (end < len) {
      const space = text.indexOf(" ", cursor);
      if (space !== -1 && space + 1 <= maxEnd) end = space + 1;
    }
    return avoidSplitSurrogate(text, end);
  }

  let pos = cursor;
  let words = 0;
  const maxWords = Math.max(1, targetWords);

  // Consume any leading whitespace attached to the upcoming word.
  while (pos < len && /\s/.test(text[pos])) {
    pos++;
    if (text[pos - 1] === "\n") {
      // Stop right after a paragraph break on low word budgets for natural cadence.
      if (maxWords <= 2 && pos > cursor) {
        return avoidSplitSurrogate(text, pos);
      }
    }
  }

  while (pos < len && words < maxWords) {
    // Advance through non-whitespace word characters.
    while (pos < len && !/\s/.test(text[pos])) pos++;
    words++;
    // Include trailing single space so spacing never jumps.
    if (pos < len && text[pos] === " ") {
      pos++;
    } else if (pos < len && text[pos] === "\n") {
      pos++;
      if (pos < len && text[pos] === "\n") {
        pos++;
        break;
      }
    }
  }

  return avoidSplitSurrogate(text, Math.max(cursor + 1, pos));
}

function avoidSplitSurrogate(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index;
  const prev = text.charCodeAt(index - 1);
  if (prev >= 0xd800 && prev <= 0xdbff) {
    return index + 1;
  }
  return index;
}

/**
 * Computes adaptive pacing (interval + word batch size) based on backlog
 * size and recent incoming token frequency.
 */
export function computeAdaptivePace(params: {
  backlogChars: number;
  incomingCharsPerSec: number;
  completed: boolean;
  baseIntervalMs?: number;
  minIntervalMs?: number;
  maxRevealMs?: number;
}): { intervalMs: number; wordsPerBatch: number } {
  const baseInterval = params.baseIntervalMs ?? 52;
  const minInterval = params.minIntervalMs ?? 20;
  const maxRevealMs = params.maxRevealMs ?? 3800;
  const { backlogChars, incomingCharsPerSec, completed } = params;

  if (backlogChars <= 0) {
    return { intervalMs: baseInterval, wordsPerBatch: MIN_PROSE_BATCH_WORDS };
  }

  // Calm, natural reading pace when backlog is small.
  if (backlogChars < 60 && !completed) {
    return {
      intervalMs: incomingCharsPerSec > 180 ? 38 : baseInterval,
      wordsPerBatch: MIN_PROSE_BATCH_WORDS,
    };
  }

  // When a large chunk or completed response is queued, adaptively scale batch
  // size and cadence so it streams smoothly yet finishes within ~maxRevealMs.
  const estimatedWords = Math.max(1, backlogChars / 5.5);
  const desiredInterval =
    backlogChars > 400
      ? Math.max(minInterval, baseInterval * 0.5)
      : backlogChars > 140
        ? Math.max(minInterval, baseInterval * 0.72)
        : baseInterval * 0.88;

  const framesBudget = Math.max(1, Math.floor(maxRevealMs / desiredInterval));
  const scaledWords = Math.ceil(estimatedWords / framesBudget);

  // Also respond to high live token velocity.
  const velocityBoost = incomingCharsPerSec > 600 ? 2 : incomingCharsPerSec > 260 ? 1 : 0;
  const wordsPerBatch = Math.min(
    MAX_PROSE_BATCH_WORDS,
    Math.max(
      backlogChars > 180 ? 2 : MIN_PROSE_BATCH_WORDS,
      scaledWords + velocityBoost,
    ),
  );

  return {
    intervalMs: Math.round(desiredInterval),
    wordsPerBatch,
  };
}

export class AdaptiveStreamBuffer {
  private target = "";
  private cursor = 0;
  private rafId: number | null = null;
  private lastTickAt = 0;
  private lastPushAt = 0;
  private incomingEmaCps = 0;
  private doneRequested = false;
  private stopped = false;
  private completedFired = false;

  private readonly onUpdate: StreamBufferOptions["onUpdate"];
  private readonly onComplete?: StreamBufferOptions["onComplete"];
  private readonly reducedMotion: boolean;
  private readonly baseIntervalMs: number;
  private readonly minIntervalMs: number;
  private readonly maxRevealMs: number;
  private readonly now: () => number;
  private readonly reqFrame: (cb: (ts: number) => void) => number;
  private readonly cancelFrameFn: (id: number) => void;
  private readonly isHidden: () => boolean;

  constructor(options: StreamBufferOptions) {
    this.onUpdate = options.onUpdate;
    this.onComplete = options.onComplete;
    this.reducedMotion = Boolean(options.reducedMotion);
    this.baseIntervalMs = options.baseIntervalMs ?? 52;
    this.minIntervalMs = options.minIntervalMs ?? 20;
    this.maxRevealMs = options.maxRevealMs ?? 3800;
    this.now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this.reqFrame =
      options.requestFrame ??
      ((cb) =>
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(cb)
          : (setTimeout(() => cb(this.now()), 16) as unknown as number));
    this.cancelFrameFn =
      options.cancelFrame ??
      ((id) => {
        if (typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(id);
        } else {
          clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
        }
      });
    this.isHidden =
      options.isHidden ??
      (() => typeof document !== "undefined" && document.visibilityState === "hidden");
  }

  get rendered(): string {
    return this.target.slice(0, this.cursor);
  }

  get pendingChars(): number {
    return Math.max(0, this.target.length - this.cursor);
  }

  get isDraining(): boolean {
    return !this.stopped && this.cursor < this.target.length;
  }

  /**
   * Updates the target text to the latest accumulated content from the backend.
   * Strictly forward-only: if the incoming string is shorter or doesn't start
   * with the already-rendered prefix, resets cursor safely.
   */
  push(fullText: string): void {
    if (this.stopped) return;
    if (fullText === this.target) return;

    const ts = this.now();
    const addedChars = Math.max(0, fullText.length - this.target.length);
    if (this.lastPushAt > 0 && addedChars > 0) {
      const dtSec = Math.max(0.016, (ts - this.lastPushAt) / 1000);
      const instantCps = addedChars / dtSec;
      this.incomingEmaCps =
        this.incomingEmaCps === 0
          ? instantCps
          : this.incomingEmaCps * 0.65 + instantCps * 0.35;
    }
    this.lastPushAt = ts;

    // If upstream replaced content entirely instead of appending, snap cursor safely.
    if (this.cursor > fullText.length || !fullText.startsWith(this.target.slice(0, this.cursor))) {
      this.target = fullText;
      this.cursor = Math.min(this.cursor, fullText.length);
    } else {
      this.target = fullText;
    }

    if (this.reducedMotion || this.isHidden()) {
      this.emitFlush();
      return;
    }

    this.schedule();
  }

  /**
   * Marks the backend stream as completed. The buffer will finish revealing
   * any remaining buffered content smoothly, then invoke onComplete.
   */
  complete(finalText?: string): void {
    if (this.stopped) return;
    if (typeof finalText === "string") {
      this.push(finalText);
    }
    this.doneRequested = true;

    if (this.reducedMotion || this.isHidden() || this.cursor >= this.target.length) {
      this.emitFlush();
      this.fireComplete();
      return;
    }

    this.schedule();
  }

  /**
   * Immediately flushes all buffered text without waiting for animation frames.
   */
  flush(): string {
    this.cancelScheduled();
    this.emitFlush();
    if (this.doneRequested) this.fireComplete();
    return this.rendered;
  }

  /**
   * Immediately stops rendering (e.g., user clicked Stop Generation) and
   * returns whatever text has already been visually rendered.
   */
  stop(): string {
    this.stopped = true;
    this.cancelScheduled();
    return this.rendered;
  }

  /**
   * Call on visibilitychange when a tab returns to foreground so queues never pile up.
   */
  handleVisibilityChange(): void {
    if (this.stopped) return;
    if (this.isHidden()) {
      this.cancelScheduled();
      if (this.cursor < this.target.length) {
        this.emitFlush();
      }
      if (this.doneRequested) this.fireComplete();
    } else if (this.cursor < this.target.length) {
      this.schedule();
    }
  }

  private schedule(): void {
    if (this.rafId !== null || this.stopped) return;
    this.rafId = this.reqFrame((ts) => this.tick(ts));
  }

  private cancelScheduled(): void {
    if (this.rafId !== null) {
      this.cancelFrameFn(this.rafId);
      this.rafId = null;
    }
  }

  private tick(ts: number): void {
    this.rafId = null;
    if (this.stopped) return;

    if (this.isHidden()) {
      this.emitFlush();
      if (this.doneRequested) this.fireComplete();
      return;
    }

    const backlog = this.target.length - this.cursor;
    if (backlog <= 0) {
      if (this.doneRequested) this.fireComplete();
      return;
    }

    const pace = computeAdaptivePace({
      backlogChars: backlog,
      incomingCharsPerSec: this.incomingEmaCps,
      completed: this.doneRequested,
      baseIntervalMs: this.baseIntervalMs,
      minIntervalMs: this.minIntervalMs,
      maxRevealMs: this.maxRevealMs,
    });

    const elapsed = this.lastTickAt === 0 ? pace.intervalMs : ts - this.lastTickAt;
    if (elapsed >= pace.intervalMs) {
      this.lastTickAt = ts;
      const inFence = isInsideCodeFence(this.target, this.cursor);
      const nextCursor = nextWordBatchEnd(
        this.target,
        this.cursor,
        pace.wordsPerBatch,
        inFence,
      );
      const appendedLength = Math.max(0, nextCursor - this.cursor);
      this.cursor = nextCursor;
      this.onUpdate(this.target.slice(0, this.cursor), appendedLength);
    }

    if (this.cursor < this.target.length) {
      this.schedule();
    } else if (this.doneRequested) {
      this.fireComplete();
    }
  }

  private emitFlush(): void {
    if (this.cursor >= this.target.length) return;
    const appendedLength = this.target.length - this.cursor;
    this.cursor = this.target.length;
    this.onUpdate(this.target, appendedLength);
  }

  private fireComplete(): void {
    if (this.completedFired || this.stopped) return;
    this.completedFired = true;
    this.cancelScheduled();
    this.onComplete?.(this.target);
  }
}

/**
 * Checks the user's reduced-motion preference safely in browser or SSR environments.
 */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
