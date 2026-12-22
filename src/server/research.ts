import { researchIntent } from "../lib/router.ts";
import {
  hosts,
  approved,
  browse,
  browseMany,
  publicLink,
  type Activity,
  type Evidence,
} from "./browser.ts";
import { bytes, Problem } from "./security.ts";
import type { Job } from "./agent.ts";
import { z } from "zod";

export function researchPlan(input: Job) {
  if (input.kind !== "assistant" && input.kind !== "agent") return;
  const p = input.prompt;
  if (
    /^(?:use|run|invoke|call) (?:an? |the )?(?:mcp|external skill)\b/i.test(p)
  )
    throw new Problem(
      503,
      "No authorized MCP server or executable external skill is configured.",
    );
  const route = researchIntent(p);
  if (!route) return;
  const { urls, browser } = route;
  if (
    input.files.length ||
    p.length > 500 ||
    /[@`\n]|(?:password|secret|token|api[ _-]?key|bearer|cookie|credential|private key|kado_live|sk-|eyJ\w+\.|\d{8}|[\w-]{32,})/i.test(
      p,
    )
  )
    throw new Problem(
      400,
      "Use a short public query without attachments or credentials.",
    );
  if (
    /\b(?:buy|purchase|pay|book|sign in|log in|login|send|submit|upload|post|delete|subscribe|download|fill|type into)\b/i.test(
      p,
    )
  )
    throw new Problem(
      403,
      "Sensitive actions require approval and are disabled in read-only research.",
    );
  if (urls.length > 2 || urls.some((u) => !approved(u)))
    throw new Problem(
      403,
      "Use up to two approved HTTPS documentation URLs without query strings.",
    );
  if (/\b(?:https?:|www\.)/i.test(p) && !urls.length)
    throw new Problem(400, "Supply a complete approved HTTPS URL.");
  const click = p.match(/\bclick\s+(?:on\s+)?["“']([^"”']{1,70})["”']/i)?.[1];
  if (/\bclick\b/i.test(p) && (!click || urls.length !== 1))
    throw new Problem(
      400,
      'Supply one page and a quoted link name, e.g. click "Docs".',
    );
  const compare =
    /\b(compare|comparison|versus|vs)\b/i.test(p) || urls.length === 2;
  const actions = {
    click,
    scroll: /\bscroll\b/i.test(p),
    capture: /\b(screenshot|capture|click|scroll|show me)\b/i.test(p),
  };
  return {
    urls: [...new Set(urls.map((u) => approved(u)!))],
    compare,
    actions,
    search: !urls.length,
    browser,
    query: p,
  };
}

export function checkResearchAccess(plan: ReturnType<typeof researchPlan>) {
  if (plan?.browser && process.env.ORIVELO_BROWSER_FREE !== "1")
    throw new Problem(
      503,
      "Browser unavailable. Free Browser Run is not enabled.",
    );
  if (plan?.search && !process.env.TAVILY_API_KEY?.trim())
    throw new Problem(
      503,
      "Web search unavailable. No free search key configured.",
    );
}

const schema = z.object({
  results: z
    .array(
      z.object({
        url: z.string(),
        content: z.string(),
        title: z.string().optional(),
      }),
    )
    .max(10),
});

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX = 64;
const searchCache = new Map<string, { until: number; results: Evidence[] }>();

const SEARCH_RATE_WINDOW_MS = 60 * 60 * 1000;
const SEARCH_RATE_MAX_PER_ACCOUNT = 20;
const SEARCH_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const SEARCH_DAILY_MAX_GLOBAL = 40;
const accountSearchLog = new Map<string, number[]>();
let globalSearchLog: number[] = [];

export function clearSearchCache() {
  searchCache.clear();
  accountSearchLog.clear();
  globalSearchLog = [];
}

function enforceSearchQuota(scope: string) {
  const account = (() => {
    try {
      const parsed = JSON.parse(scope);
      return Array.isArray(parsed) && typeof parsed[0] === "string"
        ? parsed[0]
        : scope;
    } catch {
      return scope;
    }
  })();
  const now = Date.now();
  globalSearchLog = globalSearchLog.filter(
    (ts) => now - ts < SEARCH_DAILY_WINDOW_MS,
  );
  if (globalSearchLog.length >= SEARCH_DAILY_MAX_GLOBAL) {
    throw new Problem(
      429,
      "Daily free-tier web search quota reached. Please try again later.",
    );
  }
  const recent = (accountSearchLog.get(account) ?? []).filter(
    (ts) => now - ts < SEARCH_RATE_WINDOW_MS,
  );
  if (recent.length >= SEARCH_RATE_MAX_PER_ACCOUNT) {
    accountSearchLog.set(account, recent);
    throw new Problem(
      429,
      "Web search rate limit reached. Please wait before searching again.",
    );
  }
  recent.push(now);
  accountSearchLog.set(account, recent);
  globalSearchLog.push(now);
}

export async function search(
  query: string,
  signal: AbortSignal,
  send: Activity,
  docsOnly = false,
) {
  const key = process.env.TAVILY_API_KEY?.trim();
  if (!key)
    throw new Problem(
      503,
      "Web search unavailable. No free search key configured.",
    );
  const cacheKey = JSON.stringify([docsOnly, query.trim().toLowerCase()]);
  const now = Date.now();
  const hit = searchCache.get(cacheKey);
  if (hit && hit.until > now) {
    send({ stage: "Using cached web search results" });
    return hit.results;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    send({ stage: attempt ? "Retrying web search" : "Searching the web" });
    const reqSignal = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: reqSignal,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify({
        query,
        include_domains: docsOnly ? [...hosts] : undefined,
        max_results: 5,
        search_depth: "basic",
        include_answer: false,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if ([429, 432, 433].includes(response.status))
        throw new Problem(
          429,
          "Web search free-tier quota or rate limit reached.",
        );
      if (!attempt && [502, 503, 504].includes(response.status)) continue;
      throw new Problem(
        503,
        "Search unavailable. Check the provider or free quota.",
      );
    }
    const data = schema.parse(
      JSON.parse(new TextDecoder().decode(await bytes(response, 128000))),
    );
    const sources = new Map<string, Evidence>();
    for (const r of data.results) {
      const url = publicLink(r.url);
      if (url && r.content.trim() && !sources.has(url))
        sources.set(url, {
          url,
          text: r.content.slice(0, 2000),
          title: r.title?.trim().slice(0, 140),
        });
    }
    if (sources.size) {
      const results = [...sources.values()];
      for (const [k, v] of searchCache) {
        if (v.until <= now) searchCache.delete(k);
      }
      if (searchCache.size >= SEARCH_CACHE_MAX) {
        searchCache.delete(searchCache.keys().next().value!);
      }
      searchCache.set(cacheKey, {
        until: now + SEARCH_CACHE_TTL_MS,
        results,
      });
      return results;
    }
    break;
  }
  throw new Problem(422, "No usable public search results.");
}

type Plan = NonNullable<ReturnType<typeof researchPlan>>;
// Short-lived, account- and conversation-bound checkpoints. No credentials or images.
const checkpoints = new Map<string, { until: number; results: Evidence[] }>();
export async function research(
  plan: Plan,
  scope: string,
  structured: boolean,
  parent: AbortSignal,
  send: Activity,
  tools: {
    search?: typeof search;
    browse?: typeof browse;
    browseMany?: typeof browseMany;
  } = { search, browse, browseMany },
) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(35000)]);
  const sources: Evidence[] = [];
  const tasks: {
    id: string;
    priority: number;
    after: string[];
    run: () => Promise<void>;
  }[] = [];
  const done = new Set<string>();
  const cached = async (id: string, run: () => Promise<Evidence[]>) => {
    const key = JSON.stringify([scope, plan.query, id]);
    const prior = checkpoints.get(key);
    if (prior && prior.until > Date.now()) {
      send({ stage: "Resuming from validated " + id });
      return prior.results;
    }
    const results = await run();
    signal.throwIfAborted();
    if (
      !results.length ||
      results.some((r) => !publicLink(r.url) || !r.text.trim())
    )
      throw new Problem(422, "No verified source.");
    const now = Date.now();
    for (const [k, v] of checkpoints) {
      if (v.until <= now) checkpoints.delete(k);
    }
    if (checkpoints.size >= 48)
      checkpoints.delete(checkpoints.keys().next().value!);
    checkpoints.set(key, { until: now + 60000, results });
    return results;
  };
  let hits: Evidence[] = [];
  if (plan.search)
    tasks.push({
      id: "search",
      priority: 2,
      after: [],
      run: async () => {
        hits = await cached("search", () => {
          enforceSearchQuota(scope);
          return (tools.search ?? search)(
            plan.query,
            signal,
            send,
            plan.browser,
          );
        });
        if (!plan.browser) sources.push(...hits);
      },
    });
  if (plan.browser)
    tasks.push({
      id: "browser",
      priority: 1,
      after: plan.search ? ["search"] : [],
      run: async () => {
        const targets = plan.search
          ? hits
              .map((h) => h.url)
              .filter(approved)
              .slice(0, 2)
          : plan.urls;
        if (!targets.length)
          throw new Problem(
            422,
            "No approved browser destination found. Try a direct documentation URL.",
          );
        const browseFn = tools.browse ?? browse;
        if (targets.length > 1 && tools.browseMany && !plan.actions.capture) {
          const uncached: string[] = [];
          for (const site of targets) {
            const key = JSON.stringify([scope, plan.query, site]);
            const prior = checkpoints.get(key);
            if (prior && prior.until > Date.now()) {
              send({ stage: "Resuming from validated " + site });
              sources.push(...prior.results);
            } else {
              uncached.push(site);
            }
          }
          if (uncached.length) {
            const batch = await tools.browseMany(
              uncached,
              plan.actions,
              send,
              signal,
            );
            signal.throwIfAborted();
            if (
              !batch.length ||
              batch.some((r) => !publicLink(r.url) || !r.text.trim())
            )
              throw new Problem(422, "No verified source.");
            for (const site of uncached) {
              const siteResults = batch.filter((r) => r.url.startsWith(site));
              if (siteResults.length) {
                checkpoints.set(JSON.stringify([scope, plan.query, site]), {
                  until: Date.now() + 60000,
                  results: siteResults,
                });
              }
            }
            sources.push(...batch);
          }
          return;
        }
        for (const site of targets) {
          signal.throwIfAborted();
          const run = () => browseFn(site, plan.actions, send, signal);
          sources.push(
            ...(plan.actions.capture ? await run() : await cached(site, run)),
          );
        }
      },
    });
  send({
    stage:
      "Planned " +
      tasks.map((t) => t.id).join(" → ") +
      " → " +
      (plan.compare ? "compare" : "extract") +
      " → verify",
  });
  try {
    while (done.size < tasks.length) {
      signal.throwIfAborted();
      const task = tasks
        .filter((t) => !done.has(t.id) && t.after.every((id) => done.has(id)))
        .sort((a, b) => b.priority - a.priority)[0];
      if (!task) throw new Problem(422, "Unresolved research dependency.");
      await task.run();
      done.add(task.id);
    }
    signal.throwIfAborted();
    if (plan.search && plan.browser && hits.length) {
      const seen = new Set(sources.map((s) => s.url));
      for (const hit of hits) {
        if (sources.length >= 5) break;
        if (!seen.has(hit.url)) {
          seen.add(hit.url);
          sources.push(hit);
        }
      }
    }
    send({ stage: "Checking sources and extracting relevant passages" });
    if (!sources.length) throw new Problem(422, "No readable sources.");
    if (plan.compare && sources.length < 2)
      throw new Problem(422, "Comparison needs at least two readable sources.");
    const terms = new Set(plan.query.toLowerCase().match(/[\p{L}\d]{4,}/gu));
    const evidence = sources.map(({ url, text, title }) => {
      const sentences = text.replace(/\s+/g, " ").split(/(?<=[.!?]) /);
      const score = (s: string) =>
        s
          .toLowerCase()
          .split(/\W+/)
          .filter((w) => terms.has(w)).length;
      const passage = sentences
        .map((s, i) => ({ s, i, rank: score(s) }))
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 3)
        .sort((a, b) => a.i - b.i)
        .map((x) => x.s)
        .join(" ")
        .trim()
        .slice(0, 650);
      return { url, passage, title };
    });
    if (evidence.some((e) => !e.passage))
      throw new Problem(422, "Empty source excerpt.");
    if (structured) return JSON.stringify({ evidence });
    const sanitizeText = (value: string) =>
      value
        .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
        .replace(/[\p{P}\p{S}]/gu, (c) =>
          /^[!-~]$/.test(c) ? "&#" + c.codePointAt(0) + ";" : c,
        );
    const rows = evidence.map(({ url, passage, title }, i) => {
      const safe = sanitizeText(passage);
      const label = title ? sanitizeText(title) : new URL(url).hostname;
      const citation = "[" + (i + 1) + " · " + label + "](<" + url + ">)";
      return plan.compare
        ? "| " + citation + " | " + safe + " |"
        : citation + "\n\n> " + safe;
    });
    return plan.compare
      ? "| Source | Relevant excerpt |\n|---|---|\n" + rows.join("\n")
      : "**Source excerpts**\n\n" + rows.join("\n\n");
  } catch (error) {
    if (signal.aborted)
      throw new Problem(504, "Research stopped or timed out.");
    if (error instanceof Problem) throw error;
    throw new Problem(
      503,
      "Research unavailable. Check the browser binding, website or search service.",
    );
  }
}
