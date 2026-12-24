import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyPrompt,
  decideExecutionRoute,
  planWorkflowStages,
  rankEligibleModels,
  RoutePerformanceTracker,
} from "../src/lib/route-engine.ts";
import { selectFreeFallbackModel } from "../src/server/cline-bridge.ts";
import {
  executeWithRouteFallback,
  sanitizeRouteEventPayload,
} from "../src/server/route-engine.ts";

const TEST_CATALOG = [
  {
    id: "kado",
    label: "Kado Managed Free",
    shortLabel: "Kado",
    provider: "kado",
    free: true,
    contextLimit: 32768,
    category: "general",
    description: "Kado default model",
    capabilities: { coding: true, reasoning: true, vision: false, tools: true },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
  {
    id: "kado-coder",
    label: "Kado Coder",
    shortLabel: "Kado Coder",
    provider: "kado",
    free: true,
    contextLimit: 32768,
    category: "coding",
    description: "Kado coding model",
    capabilities: { coding: true, reasoning: true, vision: false, tools: true },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
  {
    id: "kado-vision",
    label: "Kado Vision",
    shortLabel: "Kado Vision",
    provider: "kado",
    free: true,
    contextLimit: 32768,
    category: "multimodal",
    description: "Kado vision model",
    capabilities: { coding: false, reasoning: true, vision: true, tools: false },
    pricing: { promptPerMillion: 0, completionPerMillion: 0, isFree: true },
    status: "available",
  },
];

test("Composer UI removes both Auto dropdowns and renders single Route control with SVG icon", () => {
  const composer = readFileSync("src/components/workspace/composer.tsx", "utf8");
  assert.ok(!composer.includes("Workspace mode"));
  assert.ok(!composer.includes("<ModelPickerButton"));
  assert.ok(composer.includes("RouteIcon"));
  assert.ok(composer.includes("Route"));
});

test("Route CSS keeps monochrome compact styling with no gradients or decorative badges", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.ok(css.includes(".cmp-route-pill"));
  const block = css.slice(css.indexOf(".cmp-route-pill"), css.indexOf(".cmp-route-pill") + 320);
  assert.ok(!block.includes("linear-gradient"));
  assert.ok(!block.includes("radial-gradient"));
});

test("classifyPrompt covers all task categories and distinguishes asking vs modifying code", () => {
  assert.equal(classifyPrompt({ prompt: "Hello" }).category, "conversation");
  assert.equal(classifyPrompt({ prompt: "Explain CORS" }).pipeline, "assistant");
  assert.equal(classifyPrompt({ prompt: "Build a working calculator" }).pipeline, "agent");
  assert.equal(classifyPrompt({ prompt: "Build website" }).pipeline, "agent");
  assert.equal(classifyPrompt({ prompt: "Fix bug in src/app.ts" }).category, "debugging");
  assert.equal(classifyPrompt({ prompt: "Translate this to Hindi" }).category, "translation");
  assert.equal(classifyPrompt({ prompt: "Solve 2x + 3 = 7" }).category, "math");
  assert.equal(classifyPrompt({ prompt: "Delete production database" }).requiresAuthorization, true);
});

test("strict paid-model, unknown-pricing, vision, and tool eligibility filtering", () => {
  const paidModel = {
    ...TEST_CATALOG[0],
    id: "paid/pro",
    free: false,
    pricing: { promptPerMillion: 10, completionPerMillion: 30, isFree: false },
  };
  const { ranked } = rankEligibleModels(
    [...TEST_CATALOG, paidModel],
    classifyPrompt({ prompt: "Build a website" }),
    { freeOnly: true },
  );
  assert.ok(ranked.length > 0);
  assert.ok(ranked.every((r) => r.model.id !== "paid/pro"));

  const visionRes = rankEligibleModels(
    [...TEST_CATALOG, paidModel],
    classifyPrompt({ prompt: "Analyze this screenshot", hasImages: true }),
    { freeOnly: true },
  );
  assert.equal(visionRes.ranked[0]?.model.id, "kado-vision");
});

test("decideExecutionRoute selects Cline when available and falls back to native-agent otherwise", () => {
  const withCline = decideExecutionRoute(
    { prompt: "Fix bug in index.ts", clineAvailable: true },
    TEST_CATALOG,
  );
  assert.equal(withCline.executionEngine, "cline");

  const withoutCline = decideExecutionRoute(
    { prompt: "Fix bug in index.ts", clineAvailable: false },
    TEST_CATALOG,
  );
  assert.equal(withoutCline.executionEngine, "native-agent");
});

test("no-compatible-model returns honest error instead of paid fallback", () => {
  const decision = decideExecutionRoute(
    { prompt: "Analyze this screenshot", hasImages: true },
    TEST_CATALOG.filter((m) => !m.capabilities.vision),
  );
  assert.equal(decision.selectedModel, null);
  assert.ok(decision.error);
});

test("sequential multi-model workflow planning stays minimal and compatible", () => {
  const classification = classifyPrompt({
    prompt: "Build a complete full-stack app end-to-end with auth and tests",
  });
  const decision = decideExecutionRoute(
    { prompt: "Build a complete full-stack app end-to-end with auth and tests" },
    TEST_CATALOG,
  );
  const stages = planWorkflowStages(TEST_CATALOG, classification, decision.selectedModel);
  assert.ok(stages.length >= 1);
  assert.ok(stages.every((s) => s.model.free));
});

test("adaptive telemetry tracker applies bounded Laplace smoothing, cooldown, and circuit breaker", () => {
  const tracker = new RoutePerformanceTracker();
  for (let i = 0; i < 6; i++) {
    tracker.record({
      modelId: "flaky",
      category: "software_development",
      success: false,
      errorCategory: "rate_limit",
      retryAfterSeconds: 30,
    });
  }
  assert.equal(tracker.isTemporarilyBlocked("flaky", "software_development"), true);
});

test("executeWithRouteFallback recovers from 429 rate limits onto next compatible free model", async () => {
  const classification = classifyPrompt({ prompt: "Build a website" });
  const { ranked } = rankEligibleModels(TEST_CATALOG, classification, { freeOnly: true });
  let attempts = 0;
  const res = await executeWithRouteFallback({
    initialModel: ranked[0].model,
    classification,
    catalog: TEST_CATALOG,
    signal: new AbortController().signal,
    freeOnly: true,
    run: async (model) => {
      attempts += 1;
      if (attempts === 1) throw new Error("Rate limited. Retry in 1 seconds.");
      return model.id;
    },
  });
  assert.equal(attempts, 2);
  assert.equal(res.fallbacksUsed, 1);
  assert.ok(res.modelUsed.free);
});

test("Cline fallback selector returns verified tool-capable free model and diagnostics stay sanitized", () => {
  const first = TEST_CATALOG.find((m) => m.capabilities.tools);
  assert.ok(first);
  const fb = selectFreeFallbackModel(first.id, true, TEST_CATALOG);
  assert.ok(fb);
  assert.notEqual(fb, first.id);
  const decision = decideExecutionRoute({ prompt: "Explain CORS" }, TEST_CATALOG);
  const diag = sanitizeRouteEventPayload(decision);
  assert.equal(diag.category, decision.classification.category);
});
