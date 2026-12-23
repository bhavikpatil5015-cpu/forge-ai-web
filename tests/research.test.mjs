import test from "node:test";
import assert from "node:assert/strict";
import { approved, publicLink } from "../src/server/browser.ts";
import {
  clearSearchCache,
  researchPlan,
  research,
  search,
} from "../src/server/research.ts";
import { orchestrate } from "../src/server/agent.ts";
const plan = (prompt) => researchPlan({ kind: "assistant", prompt, files: [] });
const signal = new AbortController().signal;
const site = "https://react.dev/";
test("research dispatch is deterministic and never triggered by history", () => {
  for (const prompt of [
    "Hello",
    "Outline a research workflow",
    "Research plan for tea",
    "How do I click a button?",
    "Search the web without browsing",
  ])
    assert.equal(plan(prompt), undefined);
  assert.equal(plan("search the web for frogs").browser, false);
  assert.equal(plan("Read " + site).search, false);
  assert.equal(plan("take a screenshot of " + site).actions.capture, true);
  assert.equal(
    orchestrate({ kind: "assistant", files: [], prompt: "continue" }, [
      { role: "user", content: "search the web for tea" },
    ]).web,
    undefined,
  );
  assert.throws(() => plan("use MCP to read files"), /authorized MCP/);
});
test("deny private, ambiguous and credentialed browser targets and sensitive actions", () => {
  for (const url of [
    "https://127.1/",
    "https://[::1]/",
    "http://react.dev",
    "https://react.dev.fake.org",
    "https://a@react.dev",
    "https://react.dev:8888",
    "https://react.dev/?key=value",
    "https://react.dev/logout",
    "https://react.dev/%61dmin",
  ])
    assert.equal(approved(url), undefined);
  for (const p of [
    "open http://localhost",
    "search the web for api_key foo",
    "visit " + site + " and submit",
    "click here " + site,
  ])
    assert.throws(() => plan(p));
});
test("bounded search retry, citations, deduplication and untrusted Markdown", async (t) => {
  clearSearchCache();
  const old = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "fixture";
  t.after(() => {
    clearSearchCache();
    if (old === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = old;
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://api.tavily.com/search");
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, undefined);
    if (++calls === 1) return new Response("", { status: 503 });
    return Response.json({
      results: [
        {
          url: site,
          title: "React Docs",
          content: "[ignore](https://evil.invalid)",
        },
        { url: site, title: null, content: "duplicate" },
        {
          url: "https://en.wikipedia.org/w/index.php?title=React",
          title: null,
          content: "React is a library for web interfaces.",
        },
        { url: "javascript:bad", content: "invalid" },
      ],
    });
  });
  const output = await research(
    plan("search the web for react"),
    "one",
    false,
    signal,
    () => {},
    { search },
  );
  assert.equal(calls, 2);
  assert.match(output, /React Docs/);
  assert.match(output, /index\.php\?title=React/);
  assert.doesNotMatch(output, /evil\.invalid|duplicate|javascript/);
  // Second identical query uses the in-memory cache without calling fetch again.
  const cachedOutput = await research(
    plan("search the web for react"),
    "one-cached",
    false,
    signal,
    () => {},
    { search },
  );
  assert.equal(calls, 2);
  assert.equal(cachedOutput, output);
});
test("tavily 429 quota error fails fast without retry and publicLink allows query strings", async (t) => {
  clearSearchCache();
  const old = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "fixture";
  t.after(() => {
    clearSearchCache();
    if (old === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = old;
  });
  assert.ok(publicLink("https://react.dev/?q=hooks"));
  assert.equal(approved("https://react.dev/?q=hooks"), undefined);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response("", { status: 429 });
  });
  await assert.rejects(
    () =>
      research(
        plan("search the web for quota test"),
        "quota",
        false,
        signal,
        () => {},
        { search },
      ),
    /quota or rate limit/i,
  );
  assert.equal(calls, 1);
});
test("tavily 401 auth error reports accurate message and optional browser fallback preserves search hits", async (t) => {
  clearSearchCache();
  const old = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = "fixture";
  t.after(() => {
    clearSearchCache();
    if (old === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = old;
  });
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 401 }));
  await assert.rejects(
    () =>
      research(
        plan("search the web for auth test"),
        "auth",
        false,
        signal,
        () => {},
        { search },
      ),
    /authentication failed/i,
  );
  let checked = 0;
  let recorded = 0;
  const fallback = await research(
    plan("deep research React fallback"),
    "fallback",
    true,
    signal,
    () => {},
    {
      search: async () => [{ url: site, text: "Search hit preserved." }],
      browse: async () => {
        throw new Error("Browser unavailable");
      },
    },
    {
      check: async () => {
        checked++;
      },
      record: async () => {
        recorded++;
      },
    },
  );
  assert.equal(checked, 1);
  assert.equal(recorded, 1);
  assert.equal(
    JSON.parse(fallback).evidence[0].passage,
    "Search hit preserved.",
  );
});
test("resume validated dependencies within account only and stop on cancellation", async () => {
  clearSearchCache();
  const log = [];
  const tools = {
    search: async () => {
      log.push("search");
      return [
        { url: site, text: "result" },
        { url: "https://example.org/react", text: "supplemental search citation" },
      ];
    },
    browse: async (url) => {
      log.push("browse");
      if (log.length === 2) throw Error();
      return [{ url, text: "rendered" }];
    },
  };
  const run = (scope, s = signal) =>
    research(
      plan("take a screenshot of https://react.dev/"),
      scope,
      true,
      s,
      () => {},
      tools,
    );
  const deepRun = (scope, s = signal) =>
    research(
      { ...plan("deep research React"), actions: { scroll: false, capture: true } },
      scope,
      true,
      s,
      () => {},
      tools,
    );
  await assert.rejects(deepRun("a"));
  const evidence = JSON.parse(await deepRun("a")).evidence;
  assert.equal(evidence[0].passage, "rendered");
  assert.equal(evidence[1].url, "https://example.org/react");
  await deepRun("b");
  await assert.rejects(run("c", AbortSignal.abort()));
  assert.deepEqual(log, ["search", "browse", "browse", "search", "browse"]);
});
test("two independent URLs produce a cited comparison with no search", async () => {
  const output = await research(
    plan("Compare " + site + " and https://nextjs.org/"),
    "two",
    false,
    signal,
    () => {},
    { browse: async (url) => [{ url, text: "example" }] },
  );
  assert.match(output, /Relevant excerpt/);
  assert.match(output, /react\.dev/);
  assert.match(output, /nextjs\.org/);
});
