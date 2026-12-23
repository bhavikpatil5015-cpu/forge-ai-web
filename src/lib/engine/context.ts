/**
 * Orivelo Intelligent Context Engine — Phase 3.2
 *
 * Pure TypeScript, zero-embedding, zero-cost token-efficient context selection.
 * Engineering references:
 * - Aider (Apache 2.0): Personalized PageRank repo-map ranking & token-budgeted excerpts
 * - AiderDesk / Tree-sitter (MIT): Symbol definitions, references & dependency proximity
 *
 * Never requires paid embeddings or vector databases.
 */

import type { ProjectFile } from "../dev-workspace.ts";

export interface ContextMark {
  name: string;
  kind: string;
  line: number;
  owner?: string;
  confidence?: "verified" | "heuristic";
}

export interface ContextEdge {
  target: string;
  confidence: "verified" | "heuristic";
  resolution: string;
}

export interface ContextGraphNode {
  path: string;
  marks: ContextMark[];
  dependencies: string[];
  edges?: ContextEdge[];
  counts: Map<string, number>;
  length: number;
  entry?: boolean;
  api?: boolean;
  config?: boolean;
  updatedAt?: number;
}

export interface ContextOptions {
  /** Progressive expansion level: 0 = compact, 1 = balanced (default), 2 = broad */
  expand?: 0 | 1 | 2;
  /** Optional error or stack-trace text to boost implicated files and lines */
  errorText?: string;
  /** Optional recently edited file paths for temporal relevance boost */
  recentPaths?: string[];
  /** Explicit max excerpts override */
  maxItems?: number;
}

export interface ContextExcerpt {
  path: string;
  snippet: string;
  score: number;
  reasons: string[];
  startLine: number;
  endLine: number;
  symbols: string[];
  confidence: "verified" | "heuristic";
}

export interface ContextPack {
  query: string;
  expand: 0 | 1 | 2;
  budgetBytes: number;
  usedBytes: number;
  estimatedTokens: number;
  totalIndexedFiles: number;
  selectedCount: number;
  hasMore: boolean;
  excerpts: ContextExcerpt[];
  rankedFiles: { path: string; score: number; ppr: number; reasons: string[] }[];
}

export const tokenizeWords = (s: string): string[] =>
  s.toLowerCase().match(/[\p{L}\d_$]+/gu) ?? [];

const DEFINITION_EXCLUDED = new Set(["call", "renders", "reference", "import"]);

/**
 * Extract file paths and line numbers referenced inside an error / stack trace.
 */
export function parseErrorLocations(
  errorText: string,
  knownPaths: Set<string>,
): { path: string; line?: number }[] {
  if (!errorText) return [];
  const results: { path: string; line?: number }[] = [];
  const seen = new Set<string>();
  const pattern = /([\w./-]+\.(?:m?jsx?|tsx?|py|html|css|json|sql|prisma))(?:[:(](\d+)(?:[,:](\d+))?\)?)?/gi;
  for (const m of errorText.matchAll(pattern)) {
    const raw = m[1].replace(/^\.\//, "").replace(/^\/+/, "");
    const line = m[2] ? Number(m[2]) : undefined;
    const matched =
      knownPaths.has(raw)
        ? raw
        : [...knownPaths].find((p) => p === raw || p.endsWith("/" + raw));
    if (matched) {
      const key = `${matched}:${line ?? 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ path: matched, line });
      }
    }
  }
  return results;
}

/**
 * Personalized PageRank (power iteration) over the file dependency graph.
 * Damping factor 0.85, weighted edges distinguish verified vs heuristic links.
 */
export function personalizedPageRank(
  nodes: ContextGraphNode[],
  seedWeights: Map<string, number>,
  damping = 0.85,
  iterations = 18,
): Map<string, number> {
  const n = nodes.length;
  const result = new Map<string, number>();
  if (n === 0) return result;

  const indexOf = new Map(nodes.map((node, i) => [node.path, i]));
  const totalSeed = [...seedWeights.values()].reduce((a, b) => a + Math.max(0, b), 0);
  const personal = new Float64Array(n);
  if (totalSeed > 0) {
    for (let i = 0; i < n; i++) {
      personal[i] = Math.max(0, seedWeights.get(nodes[i].path) ?? 0) / totalSeed;
    }
  } else {
    personal.fill(1 / n);
  }

  // Build weighted adjacency list (forward edges stronger than reverse edges)
  const outEdges: { to: number; w: number }[][] = Array.from({ length: n }, () => []);
  const outSum = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const node = nodes[i];
    const edges =
      node.edges && node.edges.length > 0
        ? node.edges
        : node.dependencies.map((target) => ({
            target,
            confidence: "heuristic" as const,
            resolution: "relative",
          }));
    for (const edge of edges) {
      const j = indexOf.get(edge.target);
      if (j === undefined || j === i) continue;
      const forwardW = edge.confidence === "verified" ? 1.0 : 0.65;
      const reverseW = edge.confidence === "verified" ? 0.45 : 0.25;
      outEdges[i].push({ to: j, w: forwardW });
      outSum[i] += forwardW;
      outEdges[j].push({ to: i, w: reverseW });
      outSum[j] += reverseW;
    }
  }

  let ranks = Float64Array.from(personal);
  const next = new Float64Array(n);

  for (let iter = 0; iter < iterations; iter++) {
    next.fill(0);
    let dangling = 0;
    for (let i = 0; i < n; i++) {
      if (outSum[i] === 0) {
        dangling += ranks[i];
      } else {
        const share = (damping * ranks[i]) / outSum[i];
        for (const e of outEdges[i]) {
          next[e.to] += share * e.w;
        }
      }
    }
    const base = 1 - damping + damping * dangling;
    for (let i = 0; i < n; i++) {
      next[i] += base * personal[i];
    }
    const prev = ranks;
    ranks = next.slice();
    let diff = 0;
    for (let i = 0; i < n; i++) diff += Math.abs(ranks[i] - prev[i]);
    if (diff < 1e-6) break;
  }

  for (let i = 0; i < n; i++) {
    result.set(nodes[i].path, ranks[i]);
  }
  return result;
}

/**
 * Rank files using BM25 + exact symbol match + path match + subsequence match
 * + error/stack-trace boost + recency boost + Personalized PageRank.
 */
export function rankFilesWithContext(
  nodes: ContextGraphNode[],
  q: string,
  options: ContextOptions = {},
): {
  path: string;
  score: number;
  baseScore: number;
  ppr: number;
  reasons: string[];
  errorLines: number[];
}[] {
  const n = nodes.length;
  if (n === 0) return [];
  const terms = [...new Set(tokenizeWords(q))].slice(0, 24);
  const avgLen = nodes.reduce((sum, r) => sum + r.length, 0) / n || 1;
  const knownPaths = new Set(nodes.map((r) => r.path));
  const errorLocs = parseErrorLocations(options.errorText ?? "", knownPaths);
  const recentSet = new Set(options.recentPaths ?? []);
  const errorByPath = new Map<string, number[]>();
  for (const loc of errorLocs) {
    const arr = errorByPath.get(loc.path) ?? [];
    if (loc.line) arr.push(loc.line);
    errorByPath.set(loc.path, arr);
  }

  // Precompute document frequencies once (O(terms * n) instead of repeated scans)
  const docFreq = new Map<string, number>();
  for (const w of terms) {
    let df = 0;
    for (const r of nodes) if (r.counts.has(w)) df++;
    docFreq.set(w, df);
  }

  const seedWeights = new Map<string, number>();
  const prelim = nodes.map((r) => {
    let score = 0;
    const reasons: string[] = [];
    const lowerPath = r.path.toLowerCase();

    for (const w of terms) {
      const df = docFreq.get(w) ?? 0;
      const tf = r.counts.get(w) ?? 0;
      if (tf > 0) {
        score +=
          (Math.log(1 + (n - df + 0.5) / (df + 0.5)) * tf * 2.2) /
          (tf + 1.2 * (0.25 + (0.75 * r.length) / avgLen));
      }
      if (lowerPath.includes(w)) {
        score += 3;
        if (!reasons.includes("path")) reasons.push("path");
      }
      const exactDef = r.marks.some(
        (m) => m.name.toLowerCase() === w && !DEFINITION_EXCLUDED.has(m.kind),
      );
      if (exactDef) {
        score += 7;
        if (!reasons.includes("symbol")) reasons.push("symbol");
      } else if (
        w.length >= 4 &&
        r.marks.some((m) => {
          const s = m.name.toLowerCase();
          let i = 0;
          for (const c of s) if (c === w[i]) i++;
          return i === w.length;
        })
      ) {
        score += 1;
        if (!reasons.includes("fuzzy")) reasons.push("fuzzy");
      }
    }

    const errLines = errorByPath.get(r.path) ?? [];
    if (errLines.length > 0 || errorByPath.has(r.path)) {
      score += 9;
      reasons.push("stacktrace");
    }
    if (recentSet.has(r.path)) {
      score += 1.5;
      reasons.push("recent");
    }

    if (score > 0) seedWeights.set(r.path, score);
    return { path: r.path, baseScore: score, reasons, errorLines: errLines };
  });

  // Run Personalized PageRank seeded by our lexical/symbol/error/recent relevance
  const ppr = personalizedPageRank(nodes, seedWeights);
  const maxPpr = Math.max(...ppr.values(), 1e-9);
  const hasQuery = terms.length > 0 || errorByPath.size > 0;

  return prelim
    .map((item) => {
      const rank = ppr.get(item.path) ?? 0;
      const pprBoost = (rank / maxPpr) * (hasQuery ? 3.5 : 1);
      const reasons = [...item.reasons];
      if (item.baseScore === 0 && rank > 0 && hasQuery) {
        reasons.push("graph");
      }
      return {
        path: item.path,
        baseScore: Number(item.baseScore.toFixed(4)),
        ppr: Number(rank.toFixed(6)),
        score: Number((item.baseScore + pprBoost).toFixed(4)),
        reasons,
        errorLines: item.errorLines,
      };
    })
    .filter((x) => (hasQuery ? x.baseScore > 0 || x.ppr > 0.015 : true))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
}

function selectWindow(
  lines: string[],
  node: ContextGraphNode,
  terms: string[],
  errorLines: number[],
  expand: 0 | 1 | 2,
): { startLine: number; endLine: number; text: string } {
  const before = expand === 0 ? 1 : expand === 1 ? 3 : 6;
  const after = expand === 0 ? 8 : expand === 1 ? 14 : 26;

  let anchor = -1;
  if (errorLines.length > 0) {
    anchor = Math.max(0, errorLines[0] - 1);
  } else {
    const defMark = node.marks.find(
      (m) =>
        !DEFINITION_EXCLUDED.has(m.kind) &&
        terms.some((t) => m.name.toLowerCase() === t),
    );
    if (defMark) anchor = Math.max(0, defMark.line - 1);
  }
  if (anchor < 0) {
    anchor = Math.max(
      0,
      lines.findIndex((l) => terms.some((t) => l.toLowerCase().includes(t))),
    );
  }

  const startIdx = Math.max(0, anchor - before);
  const endIdx = Math.min(lines.length, anchor + after);
  return {
    startLine: startIdx + 1,
    endLine: Math.max(startIdx + 1, endIdx),
    text: lines.slice(startIdx, endIdx).join("\n"),
  };
}

/**
 * Build a token-budgeted, deduplicated, progressively expandable context pack.
 */
export function buildContextPack(
  nodes: ContextGraphNode[],
  files: ProjectFile[],
  q: string,
  budgetTokens = 1500,
  options: ContextOptions = {},
): ContextPack {
  const expand = options.expand ?? 1;
  const budgetBytes = Math.min(4096, Math.max(1, budgetTokens)) * 3;
  const maxItems = options.maxItems ?? (expand === 0 ? 5 : expand === 1 ? 8 : 12);
  const ranked = rankFilesWithContext(nodes, q, options);
  const terms = [...new Set(tokenizeWords(q))].slice(0, 24);
  const fileMap = new Map(files.map((f) => [f.path, f]));
  const nodeMap = new Map(nodes.map((r) => [r.path, r]));

  let left = budgetBytes;
  const seen = new Set<string>();
  const excerpts: ContextExcerpt[] = [];
  const encoder = new TextEncoder();

  for (const item of ranked.slice(0, maxItems)) {
    const file = fileMap.get(item.path);
    const node = nodeMap.get(item.path);
    if (!file || !node) continue;

    const lines = file.content.split("\n");
    const win = selectWindow(lines, node, terms, item.errorLines, expand);
    const maxSnippetLen = Math.max(
      0,
      Math.min(expand === 2 ? 2200 : expand === 1 ? 1200 : 600, left - item.path.length - 64),
    );
    const snippet = win.text.slice(0, maxSnippetLen);
    if (!snippet || seen.has(snippet)) continue;

    const bytes =
      encoder.encode(JSON.stringify({ path: item.path, snippet })).length + 2;
    if (bytes > left) continue;

    seen.add(snippet);
    left -= bytes;

    const symbols = [
      ...new Set(
        node.marks
          .filter((m) => !DEFINITION_EXCLUDED.has(m.kind))
          .map((m) => m.name),
      ),
    ].slice(0, 8);

    const hasVerified =
      node.edges?.some((e) => e.confidence === "verified") ?? false;

    excerpts.push({
      path: item.path,
      snippet,
      score: item.score,
      reasons: item.reasons,
      startLine: win.startLine,
      endLine: win.endLine,
      symbols,
      confidence: hasVerified || item.reasons.includes("symbol") ? "verified" : "heuristic",
    });
  }

  const usedBytes = budgetBytes - left;
  return {
    query: q,
    expand,
    budgetBytes,
    usedBytes,
    estimatedTokens: Math.ceil(usedBytes / 3),
    totalIndexedFiles: nodes.length,
    selectedCount: excerpts.length,
    hasMore: ranked.length > excerpts.length,
    excerpts,
    rankedFiles: ranked.slice(0, 16).map(({ path, score, ppr, reasons }) => ({
      path,
      score,
      ppr,
      reasons,
    })),
  };
}
