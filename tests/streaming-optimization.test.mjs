import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AdaptiveStreamBuffer,
  computeAdaptivePace,
  nextWordBatchEnd,
} from "../src/lib/stream-buffer.ts";
import {
  closeIncompleteMarkdown,
  splitMarkdownBlocks,
} from "../src/lib/stream-markdown.ts";

function createManualClock() {
  let time = 0;
  let nextId = 1;
  const queue = new Map();
  return {
    now: () => time,
    requestFrame: (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      queue.delete(id);
    },
    step(ms) {
      time += ms;
      const pending = Array.from(queue.entries());
      queue.clear();
      for (const [, cb] of pending) cb(time);
    },
    drain(maxSteps = 1000, stepMs = 16) {
      let steps = 0;
      while (queue.size > 0 && steps < maxSteps) {
        this.step(stepMs);
        steps++;
      }
      return steps;
    },
    get pendingCount() {
      return queue.size;
    },
  };
}

test("AdaptiveStreamBuffer reveals short responses word-by-word and flushes completely", () => {
  const clock = createManualClock();
  const updates = [];
  let completedWith = null;

  const buf = new AdaptiveStreamBuffer({
    now: clock.now,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    isHidden: () => false,
    onUpdate: (rendered, appended) => updates.push({ rendered, appended }),
    onComplete: (finalText) => {
      completedWith = finalText;
    },
  });

  const text = "Hello world from Orivelo AI.";
  buf.complete(text);
  const steps = clock.drain();

  assert.ok(updates.length >= 2, "expected multiple progressive frames");
  assert.ok(steps < 200, "short response should finish promptly");
  assert.equal(buf.rendered, text);
  assert.equal(completedWith, text);
  assert.equal(buf.pendingChars, 0);

  // Strictly forward-only prefix progression
  for (let i = 1; i < updates.length; i++) {
    assert.ok(updates[i].rendered.startsWith(updates[i - 1].rendered));
    assert.ok(updates[i].appended > 0);
  }
});

test("AdaptiveStreamBuffer handles long and code-heavy responses without dropping characters", () => {
  const clock = createManualClock();
  let last = "";
  let done = false;

  const buf = new AdaptiveStreamBuffer({
    now: clock.now,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    isHidden: () => false,
    onUpdate: (rendered) => {
      last = rendered;
    },
    onComplete: () => {
      done = true;
    },
  });

  const code = Array.from({ length: 40 }, (_, i) => `const line${i} = ${i};`).join("\n");
  const full = `Here is a complete example:\n\n\`\`\`ts\n${code}\n\`\`\`\n\nSummary complete.`;
  buf.complete(full);
  const frames = clock.drain(1200, 16);

  assert.equal(last, full);
  assert.equal(done, true);
  assert.ok(frames < 600, `long code response took too many frames: ${frames}`);
});

test("AdaptiveStreamBuffer stops immediately and preserves rendered content on Stop Generation", () => {
  const clock = createManualClock();
  const buf = new AdaptiveStreamBuffer({
    now: clock.now,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    isHidden: () => false,
    onUpdate: () => {},
  });

  const text = "First sentence here. Second sentence follows. Third sentence ends it.";
  buf.push(text);
  clock.step(60);
  const snapshot = buf.stop();

  assert.ok(snapshot.length > 0 && snapshot.length < text.length);
  assert.ok(text.startsWith(snapshot));
  assert.equal(clock.pendingCount, 0);

  // Further pushes/ticks after stop must not mutate rendered output.
  buf.push(text + " Extra.");
  clock.drain();
  assert.equal(buf.rendered, snapshot);
});

test("AdaptiveStreamBuffer bypasses progressive animation for reduced motion", () => {
  const clock = createManualClock();
  let rendered = "";
  let done = false;

  const buf = new AdaptiveStreamBuffer({
    reducedMotion: true,
    now: clock.now,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    isHidden: () => false,
    onUpdate: (r) => {
      rendered = r;
    },
    onComplete: () => {
      done = true;
    },
  });

  const text = "Instant response for reduced motion users.";
  buf.complete(text);
  assert.equal(rendered, text);
  assert.equal(done, true);
  assert.equal(clock.pendingCount, 0);
});

test("AdaptiveStreamBuffer snaps cleanly when tab is hidden to prevent queue buildup", () => {
  const clock = createManualClock();
  let hidden = false;
  let rendered = "";

  const buf = new AdaptiveStreamBuffer({
    now: clock.now,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    isHidden: () => hidden,
    onUpdate: (r) => {
      rendered = r;
    },
  });

  const text = "Background tab safety test with multiple words in the queue.";
  buf.push(text);
  clock.step(16);
  hidden = true;
  buf.handleVisibilityChange();

  assert.equal(rendered, text);
  assert.equal(clock.pendingCount, 0);
});

test("computeAdaptivePace slows down on small backlog and accelerates on large bursts", () => {
  const calm = computeAdaptivePace({
    backlogChars: 24,
    incomingCharsPerSec: 40,
    completed: false,
  });
  const burst = computeAdaptivePace({
    backlogChars: 2400,
    incomingCharsPerSec: 1200,
    completed: true,
  });

  assert.ok(burst.wordsPerBatch > calm.wordsPerBatch);
  assert.ok(burst.intervalMs < calm.intervalMs);
});

test("nextWordBatchEnd never splits UTF-16 surrogate pairs", () => {
  const sample = "Hello 🚀 world";
  const end = nextWordBatchEnd(sample, 6, 1, false);
  const slice = sample.slice(6, end);
  assert.ok(slice.includes("🚀"));
});

test("splitMarkdownBlocks keeps completed blocks stable as active block grows", () => {
  const base = "Intro paragraph.\n\n```js\nconst a = 1;\n```\n\n";
  const first = splitMarkdownBlocks(base + "Streaming start");
  const second = splitMarkdownBlocks(base + "Streaming start and more words");

  assert.deepEqual(first.stableBlocks, second.stableBlocks);
  assert.equal(first.stableBlocks.length, 2);
  assert.equal(second.activeBlock, "Streaming start and more words");
});

test("splitMarkdownBlocks keeps display math and fenced code blocks intact", () => {
  const md = "Before.\n\n$$\nE = mc^2\n\na^2 + b^2 = c^2\n$$\n\nAfter.";
  const split = splitMarkdownBlocks(md);
  assert.equal(split.stableBlocks.length, 2);
  assert.ok(split.stableBlocks[1].includes("E = mc^2"));
  assert.ok(split.stableBlocks[1].includes("a^2 + b^2 = c^2"));
  assert.equal(split.activeBlock, "After.");
});

test("closeIncompleteMarkdown safely closes trailing fences, math, inline code, and bold", () => {
  assert.equal(
    closeIncompleteMarkdown("```ts\nconst x = 1;"),
    "```ts\nconst x = 1;\n```",
  );
  assert.equal(
    closeIncompleteMarkdown("$$\n\\frac{1}{2}"),
    "$$\n\\frac{1}{2}\n$$",
  );
  assert.equal(closeIncompleteMarkdown("Use `pnpm"), "Use `pnpm`");
  assert.equal(closeIncompleteMarkdown("This is **impor"), "This is **impor**");
  // Already complete markdown is untouched
  assert.equal(closeIncompleteMarkdown("**done**"), "**done**");
});

test("chat workspace and messages eliminate raw pre-wrap swap and yield scroll upward", () => {
  const workspaceSrc = readFileSync("src/components/workspace/chat-workspace.tsx", "utf8");
  const messagesSrc = readFileSync("src/components/workspace/messages.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");

  assert.equal(workspaceSrc.includes("whiteSpace: \"pre-wrap\""), false);
  assert.ok(messagesSrc.includes("splitMarkdownBlocks"));
  assert.ok(messagesSrc.includes("closeIncompleteMarkdown"));
  assert.ok(messagesSrc.includes("autoScrollRef.current = false"));
  assert.ok(css.includes(".stream-block-active"));
  assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
  assert.equal(css.includes("--color-surface"), false);
});

test("response experience hides inline cancel, repetitive meta labels, and noise stages", () => {
  const messagesSrc = readFileSync("src/components/workspace/messages.tsx", "utf8");
  const composerSrc = readFileSync("src/components/workspace/composer.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");

  assert.equal(messagesSrc.includes("· Generated"), false);
  assert.equal(messagesSrc.includes(">Cancel<"), false);
  assert.ok(messagesSrc.includes("const showThinking = busy && !hasContent;"));
  assert.ok(messagesSrc.includes("isNoiseStage"));
  assert.ok(messagesSrc.includes("humanizeStage"));
  assert.ok(messagesSrc.includes("scroll-bottom-btn"));
  assert.ok(composerSrc.includes("is-stop"));
  assert.ok(composerSrc.includes("is-send"));
  assert.ok(css.includes("orivelo-shimmer"));
  assert.ok(css.includes("orivelo-msg-in"));
  assert.ok(css.includes(".scroll-bottom-btn"));
});
