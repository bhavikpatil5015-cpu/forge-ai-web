import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateExpression,
  solveMathPrompt,
  verifyMathClaims,
} from "../src/lib/math.ts";
import { routeIntent } from "../src/lib/router.ts";
import { orchestrate, execute } from "../src/server/agent.ts";
import { verify } from "../src/server/verification.ts";
import { Problem } from "../src/server/security.ts";
import { research, researchPlan } from "../src/server/research.ts";

test("deterministic math evaluator handles precedence, percentages, functions, and errors", () => {
  assert.equal(evaluateExpression("247 * 38 + 19"), 9405);
  assert.equal(evaluateExpression("0.1 + 0.2"), 0.3);
  assert.equal(evaluateExpression("2(3 + 4)^2"), 98);
  assert.equal(evaluateExpression("15% of 4,200"), 630);
  assert.equal(evaluateExpression("200 + 15%"), 230);
  assert.equal(evaluateExpression("200 - 15%"), 170);
  assert.equal(evaluateExpression("sqrt(144) + 2^10"), 1036);
  assert.throws(() => evaluateExpression("1 / 0"), /Division by zero/);
  assert.throws(() => evaluateExpression("sqrt(-4)"), /negative/);
});

test("solveMathPrompt solves direct calculations and ignores general prose", () => {
  const solved = solveMathPrompt("What is 15% of 4200?");
  assert.ok(solved);
  assert.equal(solved.formatted, "630");
  assert.match(solved.markdown, /630/);

  assert.equal(solveMathPrompt("Build a React app with Next.js"), null);
  assert.equal(solveMathPrompt("Compare https://react.dev/ and https://nextjs.org/"), null);
  assert.equal(solveMathPrompt("Explain 2 + 2 in philosophy"), null);
});

test("router and orchestrator resolve math deterministically with zero model calls", async () => {
  const route = routeIntent("247 * 38 + 19");
  assert.equal(route.label, "Auto → Calculator");
  assert.equal(route.executionMode, "assistant");

  const stages = [];
  let modelCalls = 0;
  const pipeline = orchestrate(
    {
      request: "00000000-0000-4000-8000-000000000001",
      kind: "assistant",
      prompt: "What is (1024 * 768) / 8?",
      files: [],
      steps: [],
      approved: false,
      structured: false,
      automatic: true,
    },
    [],
  );
  assert.equal(pipeline.deterministic, true);
  const out = await pipeline.run(
    "scope",
    [],
    "",
    new AbortController().signal,
    (e) => stages.push(e.stage),
    false,
    async () => {
      modelCalls++;
      return "";
    },
  );
  assert.equal(modelCalls, 0);
  assert.match(out, /98304/);
  assert.ok(stages.includes("Computing deterministic result"));
});

test("verifyMathClaims catches arithmetic mismatches and ignores code blocks", () => {
  const bad = verifyMathClaims("The total is 125 * 48 = 5900.");
  assert.equal(bad.valid, false);
  assert.match(bad.mismatches[0], /6000/);

  const good = verifyMathClaims("The total is 125 * 48 = 6000.");
  assert.equal(good.valid, true);

  const codeOnly = verifyMathClaims("```js\nconst x = 1 + 1;\n```\nDone.");
  assert.equal(codeOnly.valid, true);

  const verifiedText = verify("Result: 2^10 = 1020.");
  assert.match(verifiedText, /Math verification note: 2\^10 = 1024/);
  assert.throws(
    () => verify(JSON.stringify({ answer: "2^10 = 1020" }), true),
    /Could not validate/,
  );
});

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
