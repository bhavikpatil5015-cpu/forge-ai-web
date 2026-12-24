import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyPrompt,
  decideExecutionRoute,
  evaluateModelEligibility,
  planWorkflowStages,
  rankEligibleModels,
  RoutePerformanceTracker,
} from "../src/lib/route-engine.ts";
import { OPENROUTER_FREE_MODELS } from "../src/lib/models.ts";
import {
  normalizeOpenRouterModels,
  clearModelCache,
} from "../src/server/model-registry.ts";
import {
  executeWithRouteFallback,
  getRouteDiagnostics,
  globalRouteTelemetry,
  sanitizeRouteEventPayload,
} from "../src/server/route-engine.ts";
import { selectFreeFallbackModel } from "../src/server/cline-bridge.ts";
import { Problem } from "../src/server/security.ts";

test("Composer UI removes both Auto dropdowns and renders single Route control with SVG icon", () => {
  const composer = readFileSync("src/components/workspace/composer.tsx", "utf8");
  const icon = readFileSync("src/components/workspace/route-icon.tsx", "utf8");

  assert.equal(composer.includes("ModelPickerButton"), false);
  assert.equal(composer.includes('aria-label="Workspace mode"'), false);
  assert.equal(composer.includes("<select"), false);
  assert.equal(composer.includes("ChevronDown"), false);
  assert.ok(composer.includes("<RouteIcon"));
  assert.ok(composer.includes("Route"));
  assert.ok(composer.includes("cmp-route-pill"));
  assert.ok(composer.includes('aria-label="Attach files"'));
  assert.ok(composer.includes('aria-label="Send message"'));
  assert.ok(icon.includes("<svg"));
  assert.ok(icon.includes('stroke="currentColor"'));
});

test("Route CSS keeps monochrome compact styling with no gradients or decorative badges", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const start = css.indexOf(".cmp-route-pill");
  assert.ok(start >= 0);
  const block = css.slice(start, css.indexOf(".cmp-mode-wrap", start));
  assert.equal(/gradient/i.test(block), false);
  assert.equal(/animation/i.test(block), false);
  assert.ok(block.includes("min-height: 28px"));
});

test("classifyPrompt covers all task categories and distinguishes asking vs modifying code", () => {
  assert.equal(classifyPrompt({ prompt: "Hello!" }).category, "conversation");
  assert.equal(classifyPrompt({ prompt: "Hello!" }).pipeline, "assistant");

  assert.equal(classifyPrompt({ prompt: "Summarize this article and draft an email" }).category, "writing");
  assert.equal(classifyPrompt({ prompt: "Translate this paragraph to Hindi" }).category, "translation");
  assert.equal(classifyPrompt({ prompt: "Solve 2x^2 + 5x - 3 = 0 and derive the roots" }).category, "math");
  assert.equal(classifyPrompt({ prompt: "Analyze the trade-offs of microservices vs monolith step by step" }).category, "reasoning");

  const img = classifyPrompt({ prompt: "What is in this screenshot?", hasImages: true });
  assert.equal(img.category, "image_analysis");
  assert.equal(img.requiresVision, true);
  assert.equal(img.pipeline, "assistant");

  const research = classifyPrompt({ prompt: "Search the web for latest Next.js release notes" });
  assert.equal(research.category, "research");
  assert.equal(research.requiresResearch, true);

  const codeGen = classifyPrompt({ prompt: "Write a TypeScript debounce function" });
  assert.equal(codeGen.category, "code_generation");
  assert.equal(codeGen.requiresCoding, true);

  const codeQ = classifyPrompt({ prompt: "Explain how React useEffect cleanup works" });
  assert.equal(codeQ.isCodeQuestionOnly, true);
  assert.equal(codeQ.pipeline, "assistant");
  assert.equal(codeQ.requiresTools, false);

  const debug = classifyPrompt({ prompt: "Fix the TypeError crash in my API route" });
  assert.equal(debug.category, "debugging");
  assert.equal(debug.pipeline, "agent");
  assert.equal(debug.requiresTools, true);

  const analysis = classifyPrompt({ prompt: "Audit this codebase for security issues", hasActiveProject: true });
  assert.equal(analysis.category, "codebase_analysis");
  assert.equal(analysis.pipeline, "agent");
  assert.equal(analysis.isCodeQuestionOnly, true);

  const mod = classifyPrompt({ prompt: "Update the sidebar component in my project", hasActiveProject: true });
  assert.equal(mod.category, "project_modification");
  assert.equal(mod.pipeline, "agent");

  const multi = classifyPrompt({
    prompt: "Build a full-stack dashboard app with auth, database schema, API routes, and tests",
  });
  assert.equal(multi.category, "multi_step_dev");
  assert.equal(multi.complexity, "high");
  assert.equal(multi.pipeline, "agent");
  assert.ok(multi.suggestedWorkflow.length >= 4);

  const authCheck = classifyPrompt({ prompt: "Delete all files and deploy to production database" });
  assert.equal(authCheck.requiresAuthorization, true);
});

test("strict paid-model, unknown-pricing, vision, and tool eligibility filtering", () => {
  const paidModel = {
    id: "openai/gpt-4o",
    label: "GPT-4o",
    shortLabel: "GPT-4o",
    provider: "openai",
    free: false,
    contextLimit: 128000,
    category: "general",
    description: "Paid model",
    capabilities: { coding: true, reasoning: true, vision: true, tools: true },
    pricing: { promptPerMillion: 5, completionPerMillion: 15, isFree: false },
    status: "available",
  };
  const unknownPrice = {
    ...paidModel,
    id: "vendor/mystery:free",
    free: true,
    pricing: { promptPerMillion: -1, completionPerMillion: 0, isFree: false },
  };
  const codingClass = classifyPrompt({ prompt: "Fix the bug in my project file" });
  assert.equal(evaluateModelEligibility(paidModel, codingClass, { freeOnly: true }).eligible, false);
  assert.equal(evaluateModelEligibility(unknownPrice, codingClass, { freeOnly: true }).eligible, false);

  const visionClass = classifyPrompt({ prompt: "Read this image", hasImages: true });
  const { ranked: visionRanked } = rankEligibleModels(
    [...OPENROUTER_FREE_MODELS, paidModel],
    visionClass,
    { freeOnly: true },
  );
  assert.ok(visionRanked.length > 0);
  assert.ok(visionRanked.every((r) => r.model.capabilities.vision && r.model.id.endsWith(":free")));

  const { ranked: toolRanked } = rankEligibleModels(
    [...OPENROUTER_FREE_MODELS, paidModel],
    codingClass,
    { freeOnly: true },
  );
  assert.ok(toolRanked.length > 0);
  assert.ok(toolRanked.every((r) => r.model.capabilities.tools && r.model.id.endsWith(":free")));
});

test("dynamic OpenRouter discovery normalizes capabilities and rejects paid/extra-priced models", () => {
  clearModelCache();
  const normalized = normalizeOpenRouterModels(
    [
      {
        id: "test/free-coder:free",
        name: "Test Free Coder (free)",
        context_length: 65536,
        architecture: {
          modality: "text->text",
          input_modalities: ["text"],
          output_modalities: ["text"],
        },
        pricing: { prompt: "0", completion: "0", image: "0", request: "0" },
        supported_parameters: ["tools", "structured_outputs"],
      },
      {
        id: "test/hidden-fee:free",
        name: "Hidden Fee",
        context_length: 32768,
        pricing: { prompt: "0", completion: "0", internal_reasoning: "0.001" },
        supported_parameters: ["tools"],
      },
      {
        id: "test/paid-model",
        name: "Paid Model",
        context_length: 128000,
        pricing: { prompt: "0.00001", completion: "0.00002" },
        supported_parameters: ["tools"],
      },
    ],
    true,
  );

  const freeCoder = normalized.find((m) => m.id === "test/free-coder:free");
  assert.ok(freeCoder);
  assert.equal(freeCoder.capabilities.tools, true);
  assert.equal(freeCoder.capabilities.structuredOutputs, true);
  assert.equal(freeCoder.pricing.isFree, true);
  assert.equal(freeCoder.status, "available");

  assert.equal(normalized.find((m) => m.id === "test/hidden-fee:free"), undefined);
  assert.equal(normalized.find((m) => m.id === "test/paid-model"), undefined);
});

test("decideExecutionRoute selects Cline when available and falls back to native-agent otherwise", () => {
  const clineDecision = decideExecutionRoute(
    { prompt: "Debug and patch the failing test suite", clineAvailable: true },
    OPENROUTER_FREE_MODELS,
  );
  assert.equal(clineDecision.executionPipeline, "agent");
  assert.equal(clineDecision.executionEngine, "cline");
  assert.ok(clineDecision.selectedModel?.capabilities.tools);
  assert.ok(clineDecision.routingOverheadMs < 25);

  const nativeDecision = decideExecutionRoute(
    { prompt: "Debug and patch the failing test suite", clineAvailable: false },
    OPENROUTER_FREE_MODELS,
  );
  assert.equal(nativeDecision.executionPipeline, "agent");
  assert.equal(nativeDecision.executionEngine, "native-agent");
});

test("no-compatible-model returns honest error instead of paid fallback", () => {
  const decision = decideExecutionRoute(
    {
      prompt: "Analyze this screenshot",
      hasImages: true,
      freeOnly: true,
    },
    OPENROUTER_FREE_MODELS.filter((m) => !m.capabilities.vision),
  );
  assert.equal(decision.selectedModel, null);
  assert.ok(decision.error?.includes("No compatible free model"));
  assert.ok(decision.error?.includes("vision support"));
});

test("sequential multi-model workflow planning stays minimal and compatible", () => {
  const classification = classifyPrompt({
    prompt: "Build a complete full-stack web app with auth, API routes, and automated tests",
  });
  const decision = decideExecutionRoute(
    { prompt: "Build a complete full-stack web app with auth, API routes, and automated tests" },
    OPENROUTER_FREE_MODELS,
  );
  const stages = planWorkflowStages(OPENROUTER_FREE_MODELS, classification, decision.selectedModel);
  assert.ok(stages.length >= 3);
  assert.ok(stages.every((s) => s.model.id.endsWith(":free")));
});

test("adaptive telemetry tracker applies bounded Laplace smoothing, cooldown, and circuit breaker", () => {
  const tracker = new RoutePerformanceTracker({
    circuitThreshold: 2,
    cooldownBaseMs: 5000,
    circuitOpenMs: 20000,
  });
  const t0 = 1_000_000;
  tracker.record({ modelId: "m1:free", category: "debugging", success: false, errorCategory: "rate_limit", retryAfterSeconds: 10 }, t0);
  assert.equal(tracker.isTemporarilyBlocked("m1:free", "debugging", t0 + 1000), true);
  assert.equal(tracker.isTemporarilyBlocked("m1:free", "debugging", t0 + 15000), false);

  tracker.record({ modelId: "m1:free", category: "debugging", success: false, errorCategory: "provider_unavailable" }, t0 + 16000);
  const stats = tracker.getStats("m1:free", "debugging");
  assert.ok(stats.circuitOpenUntil > t0 + 16000);

  const adj = tracker.getScoreAdjustment("m1:free", "debugging", t0 + 16000);
  assert.ok(adj >= -3 && adj <= 3);

  // Privacy: snapshot contains zero prompt/source fields
  const snap = tracker.snapshot()[0];
  assert.equal("prompt" in snap, false);
  assert.equal("source" in snap, false);
});

test("executeWithRouteFallback recovers from 429 rate limits onto next compatible free model", async () => {
  globalRouteTelemetry.clear();
  const classification = classifyPrompt({ prompt: "Fix bug in API handler" });
  const { ranked } = rankEligibleModels(OPENROUTER_FREE_MODELS, classification, { freeOnly: true });
  assert.ok(ranked.length >= 2);
  const fallbacks = [];

  const outcome = await executeWithRouteFallback({
    initialModel: ranked[0].model,
    classification,
    catalog: OPENROUTER_FREE_MODELS,
    signal: new AbortController().signal,
    freeOnly: true,
    onFallback: (fb) => fallbacks.push(fb),
    run: async (model, attempt) => {
      if (attempt === 0) throw new Problem(429, "Rate limited. Retry in 1 seconds.");
      return `ok:${model.id}`;
    },
  });

  assert.equal(outcome.fallbacksUsed, 1);
  assert.equal(fallbacks.length, 1);
  assert.notEqual(outcome.modelUsed.id, ranked[0].model.id);
  assert.ok(outcome.modelUsed.id.endsWith(":free"));
  assert.ok(outcome.result.startsWith("ok:"));
});

test("Cline fallback selector returns verified tool-capable free model and diagnostics stay sanitized", () => {
  const first = OPENROUTER_FREE_MODELS.find((m) => m.capabilities.tools);
  assert.ok(first);
  const fb = selectFreeFallbackModel(first.id, true, OPENROUTER_FREE_MODELS);
  assert.ok(fb);
  assert.notEqual(fb, first.id);
  assert.ok(fb.endsWith(":free"));

  const diag = getRouteDiagnostics();
  assert.equal(diag.engine, "orivelo-route");
  assert.equal(diag.version, "5.3");

  const decision = decideExecutionRoute({ prompt: "Explain CORS" }, OPENROUTER_FREE_MODELS);
  const payload = sanitizeRouteEventPayload(decision);
  assert.equal("prompt" in payload, false);
  assert.equal(payload.pipeline, "assistant");
});
