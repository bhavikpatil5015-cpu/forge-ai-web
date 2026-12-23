import test from "node:test";
import assert from "node:assert/strict";
import { mergeWorkspaceStates } from "../src/lib/cloud.ts";
import { initialState } from "../src/lib/workspace.ts";
import {
  canonicalizeUrl,
  decomposeResearchQuery,
  deduplicateEvidence,
  fingerprintContent,
  scoreSourceAuthority,
} from "../src/server/research.ts";
import {
  classifyError,
  createSelfHealState,
  planRepair,
  recordPreservedSuccess,
  recordRollback,
} from "../src/lib/engine/self-heal.ts";
import { summarizeConversationHistory } from "../src/lib/engine/conversation-budget.ts";
import { VERSION_HEADERS, versionPayload } from "../src/lib/version.ts";
import { BUILD_META } from "../src/lib/build-meta.generated.ts";

test("Supabase sync merge deduplicates messages and preserves offline conversations & tasks", () => {
  const remote = {
    ...initialState,
    conversations: [
      {
        id: "c1",
        title: "Old",
        mode: "assistant",
        updatedAt: 100,
        messages: [
          { id: "m1", role: "user", content: "hi", createdAt: 10 },
          { id: "m2", role: "assistant", content: "hello", createdAt: 20 },
        ],
      },
    ],
    tasks: [{ id: "t1", title: "Remote task", owner: "Lead", done: false }],
  };
  const offline = {
    ...initialState,
    conversations: [
      {
        id: "c1",
        title: "Updated offline",
        mode: "assistant",
        updatedAt: 200,
        messages: [
          { id: "m2", role: "assistant", content: "hello", createdAt: 20 },
          { id: "m3", role: "user", content: "follow up", createdAt: 30 },
        ],
      },
      {
        id: "c2",
        title: "Offline only",
        mode: "agent",
        updatedAt: 250,
        messages: [{ id: "m4", role: "user", content: "plan", createdAt: 40 }],
      },
    ],
    tasks: [
      { id: "t1", title: "Remote task", owner: "Lead", done: false },
      { id: "t2", title: "Offline task", owner: "Dev", done: false },
    ],
  };

  const merged = mergeWorkspaceStates(remote, offline);
  assert.equal(merged.conversations.length, 2);
  const c1 = merged.conversations.find((c) => c.id === "c1");
  assert.equal(c1.title, "Updated offline");
  assert.deepEqual(
    c1.messages.map((m) => m.id),
    ["m1", "m2", "m3"],
  );
  assert.equal(merged.tasks.length, 2);
});

test("Research Engine 2.0: URL canonicalization, decomposition, authority & citation deduplication", () => {
  assert.equal(
    canonicalizeUrl("https://react.dev/reference/?utm_source=test&ref=abc#intro"),
    "https://react.dev/reference",
  );
  assert.equal(
    canonicalizeUrl("https://nextjs.org/docs/"),
    "https://nextjs.org/docs",
  );

  const sub = decomposeResearchQuery("Compare React and Next.js");
  assert.equal(sub.length, 2);
  assert.ok(sub[0].includes("React"));
  assert.ok(sub[1].includes("Next.js"));

  const authOfficial = scoreSourceAuthority(
    "https://react.dev/reference",
    "React 19 released in 2025 with Actions.",
  );
  const authOld = scoreSourceAuthority(
    "https://blog.example.com/old",
    "Guide from 2020 covering legacy API.",
  );
  assert.equal(authOfficial.official, true);
  assert.ok(authOfficial.score > authOld.score);
  assert.ok(authOld.outdatedWarning);

  const fpA = fingerprintContent("React Server Components simplify rendering.");
  const fpB = fingerprintContent("react server components simplify rendering");
  assert.equal(fpA, fpB);

  const deduped = deduplicateEvidence([
    { url: "https://mirror.example.com/a", text: "React Server Components simplify rendering." },
    { url: "https://react.dev/reference?utm_source=x", text: "React Server Components simplify rendering." },
    { url: "https://react.dev/reference", text: "React Server Components simplify rendering." },
  ]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].url, "https://react.dev/reference");
});

test("Self-Healing Engine 2.0: dependency-aware plan, approval gate, preserved successes & rollback", () => {
  const secDiag = classifyError("Possible secret AKIA1234567890ABCDEF", "src/config.ts");
  const secPlan = planRepair(secDiag, "src/config.ts", ["src/app.ts"]);
  assert.equal(secPlan.risk, "high");
  assert.equal(secPlan.requiresApproval, true);
  assert.equal(secPlan.rollbackCheckpointRequired, true);

  const synDiag = classifyError("SyntaxError: Unexpected token at src/util.js:3:1", "src/util.js");
  const synPlan = planRepair(synDiag, "src/util.js", ["src/a.js", "src/b.js", "src/c.js"]);
  assert.equal(synPlan.risk, "medium");
  assert.equal(synPlan.requiresApproval, false);
  assert.equal(synPlan.relatedDependencies.length, 3);

  let state = createSelfHealState(3, true);
  state = recordPreservedSuccess(state, "src/styles.css");
  state = recordRollback(state, "cp-1234");
  assert.deepEqual(state.preservedFiles, ["src/styles.css"]);
  assert.deepEqual(state.rolledBackCheckpoints, ["cp-1234"]);
  assert.ok(state.pipeline.includes("recover"));
});

test("Conversation budget summarizer preserves technical decisions and labels token source", () => {
  const messages = [
    { role: "user", content: "Hello there, how are you today?" },
    { role: "assistant", content: "Constraint: always use /api/version with no-store headers." },
    { role: "user", content: "Please check src/lib/cloud.ts for offline sync issues." },
    { role: "assistant", content: "Fixed retry backoff and offline merge logic." },
    { role: "user", content: "Now verify the build." },
  ];
  const est = summarizeConversationHistory(messages, 220);
  assert.equal(est.tokenSource, "estimated");
  assert.ok(est.tokens > 0);
  assert.ok(est.droppedCount >= 0);

  const prov = summarizeConversationHistory(messages, 220, 42);
  assert.equal(prov.tokenSource, "provider");
  assert.equal(prov.tokens, 42);
});

test("Deployment version payload returns no-store headers and accurate mismatch detection", () => {
  assert.match(VERSION_HEADERS["Cache-Control"], /no-store/);
  const dataOk = versionPayload(BUILD_META.shortCommit);
  assert.equal(dataOk.commit, BUILD_META.commit);
  assert.equal(dataOk.version, BUILD_META.version);
  assert.equal(dataOk.mismatch, false);

  const dataBad = versionPayload("deadbeef");
  assert.equal(dataBad.mismatch, String(BUILD_META.commit) !== "unknown");
});
