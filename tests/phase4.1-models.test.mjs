import test from "node:test";
import assert from "node:assert/strict";
import {
  formatContextWindow,
  isVerifiedFreeModel,
  selectBestModel,
  OPENROUTER_FREE_MODELS,
} from "../src/lib/models.ts";
import {
  clearModelCache,
  discoverModels,
  normalizeOpenRouterModels,
} from "../src/server/model-registry.ts";

test("Dynamic model normalization enforces strict zero-cost pricing and status flags", () => {
  const raw = [
    {
      id: "meta-llama/llama-3.3-70b-instruct:free",
      name: "Llama 3.3 70B Instruct (free)",
      description: "General model.",
      context_length: 131072,
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["tools"],
    },
    {
      // Spoofed :free suffix with non-zero completion price must NOT be treated as free!
      id: "vendor/fake-free:free",
      name: "Fake Free",
      context_length: 32768,
      pricing: { prompt: "0", completion: "0.000001" },
    },
    {
      // Non-zero request or image fee must ALSO be rejected in free-only mode!
      id: "vendor/hidden-fee:free",
      name: "Hidden Fee",
      context_length: 32768,
      pricing: { prompt: "0", completion: "0", request: "0.005" },
    },
    {
      // Deprecated model flag
      id: "qwen/qwen-2.5-coder-32b-instruct:free",
      name: "Qwen 2.5 Coder 32B",
      description: "Deprecated legacy checkpoint.",
      context_length: 32768,
      pricing: { prompt: "0", completion: "0" },
    },
    {
      // Too small context window
      id: "tiny/model:free",
      name: "Tiny",
      context_length: 1024,
      pricing: { prompt: "0", completion: "0" },
    },
  ];

  const normalized = normalizeOpenRouterModels(raw, true);
  const llama = normalized.find((m) => m.id === "meta-llama/llama-3.3-70b-instruct:free");
  assert.ok(llama);
  assert.equal(isVerifiedFreeModel(llama), true);
  assert.equal(llama.capabilities.tools, true);
  assert.equal(llama.status, "available");

  const fake = normalized.find((m) => m.id === "vendor/fake-free:free");
  assert.equal(fake, undefined);

  const hiddenFee = normalized.find((m) => m.id === "vendor/hidden-fee:free");
  assert.equal(hiddenFee, undefined);

  const qwen = normalized.find((m) => m.id === "qwen/qwen-2.5-coder-32b-instruct:free");
  assert.equal(qwen.status, "deprecated");

  const tiny = normalized.find((m) => m.id === "tiny/model:free");
  assert.equal(tiny.status, "incompatible");
});

test("Capability-aware router picks best model per task and never falls back to paid", () => {
  const paid = {
    id: "openai/gpt-4o",
    label: "GPT-4o",
    shortLabel: "GPT-4o",
    provider: "openai",
    free: false,
    contextLimit: 128000,
    category: "coding",
    description: "Paid model",
    capabilities: { coding: true, reasoning: true, vision: true, tools: true },
    pricing: { promptPerMillion: 2.5, completionPerMillion: 10, isFree: false },
    status: "available",
  };
  const catalog = [...OPENROUTER_FREE_MODELS, paid];

  const coding = selectBestModel(catalog, { task: "coding", mode: "auto", freeOnly: true });
  assert.equal(coding.id, "qwen/qwen-2.5-coder-32b-instruct:free");

  const reasoning = selectBestModel(catalog, { task: "reasoning", mode: "auto", freeOnly: true });
  assert.equal(reasoning.id, "deepseek/deepseek-r1:free");

  const vision = selectBestModel(catalog, { task: "multimodal", mode: "free", freeOnly: true });
  assert.equal(vision.capabilities.vision, true);
  assert.equal(isVerifiedFreeModel(vision), true);

  // Manual paid request in free-only mode never selects paid model
  const manualBlocked = selectBestModel(catalog, {
    task: "coding",
    mode: "manual",
    requestedModel: "openai/gpt-4o",
    freeOnly: true,
  });
  assert.notEqual(manualBlocked.id, "openai/gpt-4o");
  assert.equal(isVerifiedFreeModel(manualBlocked), true);

  // Only paid models in catalog -> returns null instead of silent paid fallback
  assert.equal(
    selectBestModel([paid], { task: "general", mode: "auto", freeOnly: true }),
    null,
  );

  assert.equal(formatContextWindow(32768), "32K");
  assert.equal(formatContextWindow(1_048_576), "1.0M");
  assert.equal(formatContextWindow(0), "—");
});

test("Live discovery caches OpenRouter results and falls back honestly on failure", async (t) => {
  clearModelCache();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({
      data: [
        {
          id: "meta-llama/llama-3.3-70b-instruct:free",
          name: "Llama 3.3 70B",
          context_length: 65536,
          pricing: { prompt: "0", completion: "0" },
        },
      ],
    });
  });

  const first = await discoverModels(true);
  assert.equal(first.source, "live-openrouter");
  assert.equal(calls, 1);

  const second = await discoverModels(true);
  assert.equal(second.source, "live-openrouter");
  assert.equal(calls, 1); // served from cache

  // Cache is keyed by freeOnly mode so false does not collide with true
  const standard = await discoverModels(false);
  assert.equal(standard.source, "live-openrouter");
  assert.equal(calls, 2);

  clearModelCache();
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("network down");
  });
  const fallback = await discoverModels(true);
  assert.equal(fallback.source, "fallback-allowlist");
  assert.ok(fallback.models.length >= 4);
});
