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
import { sanitizeErrorMessage } from "./intelligence.ts";
import type { Job } from "./agent.ts";
import { z } from "zod";

function withTimeout(parent: AbortSignal, ms: number) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parent.reason);
  if (parent.aborted) {
    controller.abort(parent.reason);
  } else {
    parent.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Timed out", "TimeoutError"));
  }, ms);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent.removeEventListener("abort", onParentAbort);
    },
  };
}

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
        content: z.string().nullish(),
        title: z.string().nullish(),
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

export function canonicalizeUrl(raw: string): string | null {
  const safe = publicLink(raw);
  if (!safe) return null;
  try {
    const u = new URL(safe);
    u.hostname = u.hostname.toLowerCase();
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_cid|mc_eid|ref$)/i.test(key)) {
        u.searchParams.delete(key);
      }
    }
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.replace(/\/+$/, "");
    }
    return u.toString();
  } catch {
    return safe;
  }
}

export function decomposeResearchQuery(query: string): string[] {
  const clean = query.trim().replace(/\s+/g, " ");
  const cmp = clean.match(
    /^(?:compare|comparison(?:\s+of)?)\s+(.+?)\s+(?:and|vs\.?|versus)\s+(.+?)$/i,
  );
  if (cmp) {
    const a = cmp[1].replace(/[?.!]+$/, "").trim();
    const b = cmp[2].replace(/[?.!]+$/, "").trim();
    if (a.length >= 2 && b.length >= 2) {
      return [`${a} documentation`, `${b} documentation`];
    }
  }
  const vs = clean.match(/^(.+?)\s+(?:vs\.?|versus)\s+(.+?)$/i);
  if (vs) {
    const a = vs[1].replace(/[?.!]+$/, "").trim();
    const b = vs[2].replace(/[?.!]+$/, "").trim();
    if (a.length >= 2 && b.length >= 2) {
      return [`${a} official docs`, `${b} official docs`];
    }
  }
  return [clean];
}

export function fingerprintContent(text: string): string {
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\d\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 64);
  if (!tokens.length) return "";
  return tokens.join("|");
}

export function scoreSourceAuthority(url: string, text: string): {
  score: number;
  official: boolean;
  outdatedWarning: string | null;
} {
  let official = false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    official =
      host !== "example.com" &&
      !host.endsWith(".example.com") &&
      [...hosts].some((h) => host === h || host.endsWith("." + h));
  } catch {
    official = false;
  }
  const years = [...text.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
  const newestYear = years.length ? Math.max(...years) : null;
  const outdated = newestYear !== null && newestYear <= 2022;
  return {
    score: (official ? 5 : 1) + (outdated ? -2 : 0),
    official,
    outdatedWarning: outdated
      ? `Source primarily references ${newestYear}; verify current version docs.`
      : null,
  };
}

export function deduplicateEvidence(items: Evidence[]): Evidence[] {
  const seenUrls = new Set<string>();
  const seenPrints = new Set<string>();
  const ranked = items
    .map((item) => {
      const url = canonicalizeUrl(item.url) ?? item.url;
      const auth = scoreSourceAuthority(url, item.text);
      return { item: { ...item, url }, auth, print: fingerprintContent(item.text) };
    })
    .sort((a, b) => b.auth.score - a.auth.score);

  const output: Evidence[] = [];
  for (const entry of ranked) {
    if (seenUrls.has(entry.item.url)) continue;
    if (entry.print && seenPrints.has(entry.print)) continue;
    seenUrls.add(entry.item.url);
    if (entry.print) seenPrints.add(entry.print);
    output.push(entry.item);
  }
  return output;
}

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
    console.info("[orivelo:research] search_request", {
      attempt,
      docsOnly,
      queryLength: query.length,
    });
    const reqTimeout = withTimeout(signal, 12000);
    let response: Response;
    try {
      response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        redirect: "manual",
        signal: reqTimeout.signal,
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
    } catch (err) {
      reqTimeout.dispose();
      console.error("[orivelo:research] search_fetch_error", {
        attempt,
        errorName: err instanceof Error ? err.name : "UnknownError",
        detail: sanitizeErrorMessage(err),
      });
      if (signal.aborted) throw signal.reason;
      if (!attempt) continue;
      throw new Problem(502, "Unable to reach Tavily web search.");
    }
    try {
      if (
        response.type === "opaqueredirect" ||
        (response.status >= 300 && response.status < 400)
      ) {
        await response.body?.cancel();
        throw new Problem(502, "Unexpected redirect from Tavily web search.");
      }
      console.info("[orivelo:research] search_response", {
        attempt,
        status: response.status,
        contentType: response.headers.get("content-type"),
        hasBody: Boolean(response.body),
        requestId: response.headers.get("x-request-id"),
        cfRay: response.headers.get("cf-ray"),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 401 || response.status === 403)
          throw new Problem(
            503,
            "Tavily web search authentication failed. Check TAVILY_API_KEY.",
          );
        if (response.status === 400 || response.status === 422)
          throw new Problem(400, "Tavily web search rejected the query.");
        if ([429, 432, 433].includes(response.status))
          throw new Problem(
            429,
            "Tavily web search free-tier quota or rate limit reached.",
          );
        if (!attempt && [502, 503, 504].includes(response.status)) continue;
        throw new Problem(
          503,
          response.status >= 500
            ? "Tavily web search is temporarily unavailable."
            : `Tavily web search returned HTTP ${response.status}.`,
        );
      }
      let data: z.infer<typeof schema>;
      try {
        const raw = new TextDecoder().decode(await bytes(response, 262144));
        data = schema.parse(JSON.parse(raw));
      } catch (err) {
        if (err instanceof Problem) throw err;
        console.error("[orivelo:research] search_parse_error", {
          errorName: err instanceof Error ? err.name : "UnknownError",
          detail: sanitizeErrorMessage(err),
        });
        throw new Problem(502, "Invalid response format from Tavily web search.");
      }
      const rawSources: Evidence[] = [];
      for (const r of data.results) {
        const url = canonicalizeUrl(r.url);
        const content = r.content?.trim();
        if (url && content)
          rawSources.push({
            url,
            text: content.slice(0, 2000),
            title: r.title?.trim().slice(0, 140) || undefined,
          });
      }
      const deduped = deduplicateEvidence(rawSources);
      if (deduped.length) {
        for (const [k, v] of searchCache) {
          if (v.until <= now) searchCache.delete(k);
        }
        if (searchCache.size >= SEARCH_CACHE_MAX) {
          searchCache.delete(searchCache.keys().next().value!);
        }
        searchCache.set(cacheKey, {
          until: now + SEARCH_CACHE_TTL_MS,
          results: deduped,
        });
        return deduped;
      }
      break;
    } finally {
      reqTimeout.dispose();
    }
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
  quota?: {
    check: () => Promise<void>;
    record: () => Promise<void>;
  },
) {
  const overall = withTimeout(parent, 35000);
  const signal = overall.signal;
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
        hits = await cached("search", async () => {
          enforceSearchQuota(scope);
          if (quota) await quota.check();
          const res = await (tools.search ?? search)(
            plan.query,
            signal,
            send,
            plan.browser,
          );
          if (quota) await quota.record();
          return res;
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
        const optionalBrowse =
          plan.search && !plan.urls.length && !plan.actions.capture;
        try {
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
        } catch (err) {
          if (signal.aborted || !optionalBrowse || !hits.length) throw err;
          console.warn("[orivelo:research] optional_browser_fallback", {
            errorName: err instanceof Error ? err.name : "UnknownError",
            detail: sanitizeErrorMessage(err),
          });
          send({ stage: "Browser inspection unavailable; using web search results" });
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
    console.error("[orivelo:research] research_error", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      detail: sanitizeErrorMessage(error),
    });
    throw new Problem(
      503,
      plan.browser && !plan.search
        ? "Browser inspection failed unexpectedly. Please retry."
        : "Web search failed unexpectedly. Please retry.",
    );
  } finally {
    overall.dispose();
  }
}
