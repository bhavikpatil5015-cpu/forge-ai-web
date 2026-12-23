import test from "node:test";
import assert from "node:assert/strict";
import { execute } from "../src/server/agent.ts";
import { verify } from "../src/server/verification.ts";
import { Problem } from "../src/server/security.ts";
import { research, researchPlan } from "../src/server/research.ts";

test("execute performs bounded retry on transient 503 failure", async () => {
  let calls = 0;
  const out = await execute(
    {
      request: "00000000-0000-4000-8000-000000000002",
      kind: "assistant",
      prompt: "Hello",
      files: [],
      steps: [],
      approved: false,
      structured: false,
    },
    [],
    [],
    "",
    new AbortController().signal,
    async () => {
      if (++calls === 1) throw new Problem(503, "Temporary error");
      return "Recovered response";
    },
  );
  assert.equal(calls, 2);
  assert.equal(out, "Recovered response");
});

test("research reuses browser session via browseMany for multi-URL comparisons", async () => {
  let batchCalls = 0;
  let singleCalls = 0;
  const plan = researchPlan({
    request: "00000000-0000-4000-8000-000000000003",
    kind: "assistant",
    prompt: "Compare https://react.dev/ and https://nextjs.org/",
    files: [],
    steps: [],
    approved: false,
    structured: false,
  });
  const out = await research(
    plan,
    "multi-url-test",
    false,
    new AbortController().signal,
    () => {},
    {
      browse: async () => {
        singleCalls++;
        return [];
      },
      browseMany: async (sites) => {
        batchCalls++;
        return sites.map((url) => ({ url, text: "Documentation for " + url }));
      },
    },
  );
  assert.equal(batchCalls, 1);
  assert.equal(singleCalls, 0);
  assert.match(out, /react\.dev/);
  assert.match(out, /nextjs\.org/);
});
test("model arithmetic remains unchanged", () => {
  assert.equal(verify("Result: 2^10 = 1020."), "Result: 2^10 = 1020.");
});
