import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  DEFAULT_OPENROUTER_MODEL,
  OPENROUTER_FREE_MODELS,
  isFreeModelId,
  validateModelSelection,
} from "../src/lib/models.ts";
import {
  providerCapabilities,
  resolveModel,
  runtime,
} from "../src/server/providers.ts";
import { complete, sanitizeErrorMessage } from "../src/server/intelligence.ts";

function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  const restore = () => {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  };
  try {
    const out = fn();
    if (out && typeof out.finally === "function") return out.finally(restore);
    restore();
    return out;
  } catch (e) {
    restore();
    throw e;
  }
}

test("OpenRouter free-only model allowlist blocks paid and unknown models", () => {
  assert.ok(OPENROUTER_FREE_MODELS.length >= 4);
  assert.equal(isFreeModelId(DEFAULT_OPENROUTER_MODEL), true);
  assert.equal(isFreeModelId("openai/gpt-4o"), false);

  assert.equal(validateModelSelection(undefined, true).ok, true);
  assert.equal(
    validateModelSelection("qwen/qwen-2.5-coder-32b-instruct:free", true).ok,
    true,
  );
  const paid = validateModelSelection("openai/gpt-4o", true);
  assert.equal(paid.ok, false);
  const unknown = validateModelSelection("unknown/model:free", true);
  assert.equal(unknown.ok, false);
});

test("OpenRouter provider precedence, free-only enforcement, and endpoint isolation", () => {
  withEnv(
    {
      OPENROUTER_API_KEY: "sk-or-v1-testkey1234567890",
      OPENROUTER_MODEL: undefined,
      ORIVELO_OPENROUTER_FREE_ONLY: undefined,
      KADO_API_KEY: "kado_live_should_not_win",
    },
    () => {
      const cfg = runtime();
      assert.equal(cfg.openrouter, true);
      assert.equal(cfg.kado, false);
      assert.equal(cfg.freeOnly, true);
      assert.equal(cfg.url, "https://openrouter.ai/api/v1/chat/completions");
      assert.equal(
        resolveModel("deepseek/deepseek-r1:free"),
        "deepseek/deepseek-r1:free",
      );
      assert.throws(() => resolveModel("openai/gpt-4o"), /Free-only mode/);

      const caps = providerCapabilities();
      assert.equal(caps.find((p) => p.id === "openrouter").configured, true);
      assert.equal(caps.find((p) => p.id === "kado").configured, false);
    },
  );

  // Reject paid model override when free-only mode is enabled
  withEnv(
    {
      OPENROUTER_API_KEY: "sk-or-v1-testkey1234567890",
      OPENROUTER_MODEL: "openai/gpt-4o",
      ORIVELO_OPENROUTER_FREE_ONLY: "1",
    },
    () => {
      assert.throws(() => runtime(), /:free/);
    },
  );

  // Reject OpenRouter key pointed at alternate endpoint
  withEnv(
    {
      OPENROUTER_API_KEY: undefined,
      KADO_API_KEY: undefined,
      ORIVELO_AI_URL: "https://evil.example.com/v1/chat/completions",
      ORIVELO_AI_MODEL: "test",
      ORIVELO_AI_TOKEN: "sk-or-v1-testkey1234567890",
    },
    () => {
      assert.throws(() => runtime(), /official OpenRouter endpoint/);
    },
  );
});

test("OpenRouter secret redaction & mocked SSE completion headers", async (t) => {
  assert.doesNotMatch(
    sanitizeErrorMessage("Error with sk-or-v1-abc123def456ghi789"),
    /sk-or-v1-abc/,
  );

  await withEnv(
    {
      OPENROUTER_API_KEY: "sk-or-v1-mockkey1234567890",
      OPENROUTER_MODEL: undefined,
      ORIVELO_OPENROUTER_FREE_ONLY: "1",
      APP_ORIGIN: "https://orivelo.example.com",
    },
    async () => {
      let capturedHeaders;
      let capturedBody;
      t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
        assert.equal(init.redirect, "manual");
        capturedHeaders = init.headers;
        capturedBody = JSON.parse(init.body);
        const sse =
          'data: {"choices":[{"delta":{"content":"Hello from OpenRouter"}}]}\n\n' +
          'data: {"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n' +
          "data: [DONE]\n\n";
        return new Response(sse, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      });

      const chunks = [];
      const res = await complete(
        [{ role: "user", content: "Hi" }],
        new AbortController().signal,
        (d) => chunks.push(d),
        false,
        undefined,
        "google/gemma-3-27b-it:free",
      );
      assert.equal(res.text, "Hello from OpenRouter");
      assert.equal(res.input, 10);
      assert.equal(res.output, 5);
      assert.equal(capturedHeaders["X-Title"], "Orivelo AI");
      assert.equal(capturedHeaders["HTTP-Referer"], "https://orivelo.example.com");
      assert.equal(capturedBody.model, "google/gemma-3-27b-it:free");
      assert.equal(capturedBody.safety_identifier, undefined);
    },
  );
});

test("Phase 4 additive OpenRouter metering migration applies cleanly in PGlite", async () => {
  const db = new PGlite();
  try {
    const u = crypto.randomUUID();
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key);
      insert into auth.users values('${u}');
      create function auth.uid() returns uuid language sql as $$select current_setting('test.uid', true)::uuid$$;
      grant usage on schema auth to authenticated;
      create table storage.buckets(id text,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text); alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
    `);
    for (const f of readdirSync("supabase/migrations").sort())
      await db.exec(readFileSync("supabase/migrations/" + f, "utf8"));
    const cols = (
      await db.query(
        "select column_name from information_schema.columns where table_schema='public' and table_name='usage_records'",
      )
    ).rows.map((r) => r.column_name);
    assert.ok(cols.includes("provider"));
    assert.ok(cols.includes("model_id"));
  } finally {
    await db.close();
  }
});
