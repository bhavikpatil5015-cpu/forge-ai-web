/**
 * Orivelo Cortex — Deterministic Static Project Analyzer
 *
 * Runs locally with zero model calls and zero network requests:
 * - Stack detection from file extensions & manifests
 * - Dependency extraction (package.json, requirements.txt, imports)
 * - Static security/quality findings
 * - Token budget estimate for context optimization
 */

import type { ProjectFile } from "./dev-workspace.ts";

export interface StaticFinding {
  severity: "info" | "warn" | "high";
  path: string;
  line: number;
  message: string;
}

export interface CortexReport {
  languages: { name: string; count: number }[];
  dependencies: string[];
  fileCount: number;
  totalLines: number;
  totalBytes: number;
  estimatedTokens: number;
  findings: StaticFinding[];
}

const extMap: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TypeScript React",
  js: "JavaScript",
  jsx: "JavaScript React",
  mjs: "JavaScript",
  py: "Python",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  md: "Markdown",
  sql: "SQL",
  yml: "YAML",
  yaml: "YAML",
  txt: "Text",
};

const secretPatterns: [RegExp, string][] = [
  [/kado_live_[A-Za-z0-9._-]{8,}/, "Possible Kado API key literal detected"],
  [/sb_secret_[A-Za-z0-9._-]{8,}/, "Possible Supabase secret key detected"],
  [/AKIA[0-9A-Z]{16}/, "Possible AWS access key ID detected"],
  [/sk-[A-Za-z0-9]{20,}/, "Possible provider API secret key detected"],
];

export function analyzeProject(files: ProjectFile[]): CortexReport {
  const langCounts = new Map<string, number>();
  const deps = new Set<string>();
  const findings: StaticFinding[] = [];
  let totalLines = 0;
  let totalBytes = 0;

  for (const file of files) {
    const ext = file.path.includes(".")
      ? file.path.split(".").pop()!.toLowerCase()
      : "";
    const lang = Object.hasOwn(extMap, ext) ? extMap[ext] : "Other";
    langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);

    const bytes = new TextEncoder().encode(file.content).length;
    totalBytes += bytes;

    if (!file.content.trim()) {
      if (findings.length < 60)
        findings.push({
          severity: "info",
          path: file.path,
          line: 1,
          message: "File is empty.",
        });
    }

    const lines = file.content.split(/\r?\n/);
    totalLines += lines.length;

    if (file.path.endsWith("package.json")) {
      try {
        const pkg = JSON.parse(file.content);
        for (const key of ["dependencies", "devDependencies"]) {
          if (pkg[key] && typeof pkg[key] === "object") {
            for (const dep of Object.keys(pkg[key])) {
              deps.add(`${dep}@${String(pkg[key][dep])}`);
            }
          }
        }
      } catch {
        if (findings.length < 60)
          findings.push({
            severity: "warn",
            path: file.path,
            line: 1,
            message: "Invalid JSON in package.json.",
          });
      }
    } else if (file.path.endsWith("requirements.txt")) {
      for (const line of lines) {
        const clean = line.trim();
        if (clean && !clean.startsWith("#")) deps.add(clean);
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (findings.length >= 60 && deps.size >= 500) break;
      for (const [pattern, message] of secretPatterns) {
        if (pattern.test(line)) {
          if (findings.length < 60)
            findings.push({
              severity: "high",
              path: file.path,
              line: i + 1,
              message,
            });
        }
      }
      if (/\beval\s*\(/.test(line)) {
        if (findings.length < 60)
          findings.push({
            severity: "warn",
            path: file.path,
            line: i + 1,
            message: "Avoid eval() due to code injection risk.",
          });
      }
      if (/\.innerHTML\s*=/.test(line)) {
        if (findings.length < 60)
          findings.push({
            severity: "warn",
            path: file.path,
            line: i + 1,
            message: "Direct innerHTML assignment may introduce XSS.",
          });
      }
      if (/\b(TODO|FIXME)\b/.test(line)) {
        if (findings.length < 60)
          findings.push({
            severity: "info",
            path: file.path,
            line: i + 1,
            message: "Open TODO/FIXME marker.",
          });
      }
      if (deps.size >= 500) continue;
      const importMatch = line.match(
        /^\s*(?:import\s+.*from\s+["']([^."'][^"']*)["']|require\(["']([^."'][^"']*)["']\))/,
      );
      if (importMatch) deps.add(importMatch[1] || importMatch[2]);
    }
  }

  return {
    languages: Array.from(langCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
    dependencies: Array.from(deps).sort(),
    fileCount: files.length,
    totalLines,
    totalBytes,
    estimatedTokens: Math.ceil(totalBytes / 4),
    findings: findings.slice(0, 60),
  };
}

// Identity-scoped cache. Also compare content for in-place editor updates.
const index = new WeakMap<ProjectFile, ReturnType<typeof scan>>();
function scan(content: string) {
  const symbols = Array.from(
    content.matchAll(
      /\b(?:function|class|const|def|interface|type|let|var)\s+([\w$]+)/g,
    ),
    (m) => m[1],
  ).slice(0, 128);
  const imports = [];
  for (const m of content.matchAll(
    /(?:from\s+|import\s*|require\(\s*|(?:src|href)=)["']([^"'\n]{1,200})["']/g,
  )) {
    imports.push(m[1]);
    if (imports.length >= 80) break;
  }
  return { content, symbols, imports, lower: content.toLowerCase() };
}
export function inspect(files: ProjectFile[], request = "") {
  const graph = new Map<string, string[]>(),
    scripts: string[] = [],
    config: string[] = [],
    issues: string[] = [],
    entries: string[] = [],
    frameworks = new Set<string>();
  const names = new Set(files.map((f) => f.path));
  const records = new Map<string, ReturnType<typeof scan>>();
  let indexed = 0;
  for (const file of files) {
    const { path, content } = file;
    let record = index.get(file);
    if (!record || record.content !== content) {
      record = scan(content);
      index.set(file, record);
      indexed++;
    }
    records.set(path, record);
    if (
      /(^|\/)(index|main|app|server|page)\.[jt]sx?$|\.html$|(^|\/)main.py$/i.test(
        path,
      )
    )
      entries.push(path);
    if (
      /(package.json|requirements.txt|tsconfig.json|pyproject.toml|\.config\.\w+)$/.test(
        path,
      )
    )
      config.push(path);
    if (path.endsWith("package.json")) {
      try {
        const pkg = JSON.parse(content);
        if (!pkg || typeof pkg !== "object" || Array.isArray(pkg))
          throw Error();
        for (const name of Object.keys({
          ...pkg.dependencies,
          ...pkg.devDependencies,
        }))
          if (/^(next|react|vue|vite|express|svelte|nuxt|astro)$/.test(name))
            frameworks.add(name);
        for (const [k, v] of Object.entries(pkg.scripts ?? {}))
          if (typeof v === "string" && scripts.length < 50)
            scripts.push(path + " · npm run " + k + " → " + v.slice(0, 200));
      } catch {
        issues.push(path + " invalid manifest");
      }
    }
    const edges = new Set<string>();
    for (const spec of record.imports) {
      if (!spec.startsWith(".") && !path.endsWith(".html")) {
        edges.add(spec);
        continue;
      }
      const parts = path.split("/").slice(0, -1);
      for (const part of spec.split("/")) {
        if (part === "..") parts.pop();
        else if (part !== ".") parts.push(part);
      }
      const base = parts.join("/");
      const target = [
        "",
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        "/index.ts",
        "/index.js",
      ]
        .map((s) => base + s)
        .find((p) => names.has(p));
      if (!target && !spec.includes(":") && issues.length < 40)
        issues.push(path + " unresolved " + spec);
      edges.add(target ?? spec);
    }
    graph.set(path, [...edges]);
  }
  if (
    files.some((f) => /\.tsx?$/.test(f.path)) &&
    !config.some((c) => c.endsWith("tsconfig.json"))
  )
    issues.push("No tsconfig.json found");
  const terms =
    request
      .toLowerCase()
      .match(/[\p{L}\p{M}\d_.-]{3,}/gu)
      ?.slice(0, 16) ?? [];
  const ranked = files
    .map((f) => ({
      path: f.path,
      score: terms.reduce(
        (n, t) =>
          n +
          (f.path.toLowerCase().includes(t)
            ? 5
            : records.get(f.path)!.symbols.some((s) => s.toLowerCase() === t)
              ? 8
              : records.get(f.path)!.lower.includes(t)
                ? 1
                : 0),
        Number(entries.includes(f.path)),
      ),
    }))
    .sort((a, b) => b.score - a.score);
  const seeds = ranked
    .filter((r) => r.score > 0)
    .slice(0, 4)
    .map((r) => r.path);
  if (!seeds.length && ranked.length) seeds.push(ranked[0].path);
  const focus = [
    ...new Set([
      ...seeds,
      ...seeds.flatMap((p) => graph.get(p) ?? []).filter((p) => names.has(p)),
      ...files
        .filter((f) => graph.get(f.path)?.some((p) => seeds.includes(p)))
        .map((f) => f.path),
    ]),
  ].slice(0, 6);
  const snippets = focus.map((path) => {
    const r = records.get(path)!;
    const needle =
      terms.find((t) => r.symbols.some((s) => s.toLowerCase() === t)) ??
      terms.find((t) => r.lower.includes(t));
    const start = needle ? Math.max(0, r.lower.indexOf(needle) - 100) : 0;
    return {
      path,
      symbols: r.symbols.slice(0, 24),
      excerpt: r.content.slice(start, start + 480),
    };
  });
  const tests = files
    .filter((f) => /(?:^|[./_-])(?:spec|test)\.js$/i.test(f.path))
    .map((f) => f.path);
  return {
    frameworks: [...frameworks],
    indexed,
    snippets,
    entries,
    config,
    scripts: scripts.slice(0, 50),
    issues: issues.slice(0, 40),
    graph: Object.fromEntries(graph),
    focus,
    complexity:
      ranked.filter((f) => f.score > 0).length > 4 ? "multi-file" : "focused",
    context: focus
      .map((p) => p + " → " + graph.get(p)?.join(", "))
      .join("\n")
      .slice(0, 4096),
    tests,
    plan: [
      "Review " + focus.join(", "),
      ...tests.map((t) => "QuickJS check " + t),
      "Inspect diagnostics before edits",
    ],
  };
}

export function diagnose(stderr: string) {
  return {
    kind: /cannot find module|ModuleNotFound|not defined|could not load module/i.test(
      stderr,
    )
      ? "missing dependency or binding"
      : /SyntaxError|error TS\d+/.test(stderr)
        ? "compiler / syntax"
        : /assert|expect/i.test(stderr)
          ? "test assertion"
          : "runtime",
    locations: [
      ...stderr.matchAll(/([\w./-]+\.[\w]+)(?:[:(](\d+)[,:](\d+)|:(\d+))/g),
    ]
      .slice(0, 8)
      .map((m) => m[0]),
  };
}
