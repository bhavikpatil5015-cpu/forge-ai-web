import test from "node:test";
import assert from "node:assert/strict";
import {
  KADO_MODELS,
  isVerifiedFreeModel,
  selectBestModel,
  validateModelSelection,
} from "../src/lib/models.ts";
import { clearModelCache, discoverModels } from "../src/server/model-registry.ts";

test("Kado catalog exposes verified Kado Managed Free model without :free suffix requirement", () => {
  assert.ok(KADO_MODELS.length >= 1);
  const kado = KADO_MODELS[0];
  assert.equal(kado.id, "kado");
  assert.equal(kado.provider, "kado");
  assert.equal(isVerifiedFreeModel(kado), true);

  const check = validateModelSelection("kado", true, KADO_MODELS);
  assert.equal(check.ok, true);

  const paid = validateModelSelection("openai/gpt-4o", true, KADO_MODELS);
  assert.equal(paid.ok, false);
});

test("selectBestModel never falls back to paid models", () => {
  const paid = {
    ...KADO_MODELS[0],
    id: "paid-model",
    free: false,
    pricing: { promptPerMillion: 5, completionPerMillion: 15, isFree: false },
  };
  const picked = selectBestModel([paid, ...KADO_MODELS], {
    task: "coding",
    mode: "free",
    freeOnly: true,
  });
  assert.equal(picked?.id, "kado");
});

test("discoverModels reports unconfigured honestly when KADO_API_KEY is unset and kado-provider when set", async () => {
  const orig = process.env.KADO_API_KEY;
  try {
    delete process.env.KADO_API_KEY;
    clearModelCache();
    const unconf = await discoverModels(true);
    assert.equal(unconf.source, "unconfigured");
    assert.equal(unconf.models[0]?.status, "unavailable");

    process.env.KADO_API_KEY = "kado_live_test_key_placeholder";
    clearModelCache();
    const conf = await discoverModels(true);
    assert.equal(conf.source, "kado-provider");
    assert.equal(conf.models[0]?.status, "available");
    assert.equal(conf.models[0]?.id, "kado");
  } finally {
    if (orig === undefined) delete process.env.KADO_API_KEY;
    else process.env.KADO_API_KEY = orig;
    clearModelCache();
  }
});
