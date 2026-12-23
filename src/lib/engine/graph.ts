import { Parser, Language, type Node } from "web-tree-sitter";
import { normalizePath, type ProjectFile } from "../dev-workspace.ts";
import {
  buildContextPack,
  rankFilesWithContext,
  tokenizeWords,
  type ContextEdge,
  type ContextOptions,
} from "./context.ts";

const grammars = new Map(
  Object.entries({
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    ts: "typescript",
    tsx: "tsx",
    py: "python",
    html: "html",
    css: "css",
    json: "json",
  }),
);
const languages = new Map<string, Language>();
let init: Promise<void> | undefined;
const browser = typeof process === "undefined" || !process.versions?.node;

export function eligible({ path, content }: ProjectFile) {
  return (
    normalizePath(path) === path &&
    !/(^|\/)(\.|node_modules\/|vendor\/|dist\/|build\/|coverage\/|__pycache__\/)|secret|credential|password|token|\.min\.|\.lock$|package-lock|\.(key|pem|pfx|p12)$/i.test(
      path,
    ) &&
    /\.(m?jsx?|tsx?|py|html|css|json|md|markdown|sql|prisma|txt)$/i.test(
      path,
    ) &&
    content.length <= 262144 &&
    !/[\0\uFFFD]|-----BEGIN .*PRIVATE KEY|(?:password|secret|authorization|private[_-]?key|access[_-]?key|auth[_-]?key|process\.env\.\w+|api[_-]?key|token|credential|database_url)["']?\s*[:=]|bearer\s+|(?:sk-|ghp_|github_pat_|AKIA|eyJ|sb_secret_|xox[baprs]-)[\w.-]{12,}|:\/\/[^/\s]+:[^/\s]+@/i.test(
      content,
    )
  );
}

type Mark = {
  name: string;
  kind: string;
  line: number;
  owner?: string;
  confidence?: "verified" | "heuristic";
};

type ReExport = {
  source: string;
  names: string[]; // ["*"] for wildcard
  line: number;
};

type PathAlias = { prefix: string; suffix: string; targets: string[] };

/**
 * Safely parse tsconfig.json / jsconfig.json compilerOptions.paths & baseUrl.
 * Strips single-line and block comments plus trailing commas.
 */
export function parsePathAliases(files: ProjectFile[]): {
  baseUrl: string;
  aliases: PathAlias[];
} {
  const cfg =
    files.find((f) => f.path === "tsconfig.json") ??
    files.find((f) => f.path.endsWith("/tsconfig.json")) ??
    files.find((f) => f.path === "jsconfig.json");
  if (!cfg) return { baseUrl: "", aliases: [] };
  try {
    const stripped = cfg.content
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1")
      .replace(/,\s*([}\]])/g, "$1");
    const json = JSON.parse(stripped) as {
      compilerOptions?: {
        baseUrl?: string;
        paths?: Record<string, string[]>;
      };
    };
    const baseUrl = (json.compilerOptions?.baseUrl ?? "")
      .replace(/^\.\/?/, "")
      .replace(/\/+$/, "");
    const rawPaths = json.compilerOptions?.paths ?? {};
    const aliases: PathAlias[] = [];
    for (const [pattern, targets] of Object.entries(rawPaths)) {
      if (!Array.isArray(targets)) continue;
      const star = pattern.indexOf("*");
      aliases.push({
        prefix: star === -1 ? pattern : pattern.slice(0, star),
        suffix: star === -1 ? "" : pattern.slice(star + 1),
        targets: targets.filter((t): t is string => typeof t === "string"),
      });
    }
    return { baseUrl, aliases };
  } catch {
    return { baseUrl: "", aliases: [] };
  }
}

async function parse(path: string, source: string, hash: string) {
  const marks: Mark[] = [],
    imports: string[] = [],
    reExports: ReExport[] = [],
    apiRefs: string[] = [],
    dbTables: string[] = [];
  const add = (
    kind: string,
    name: string,
    line: number,
    owner?: string,
    confidence: "verified" | "heuristic" = "verified",
  ) => {
    if (name && name.length <= 150 && marks.length < 3000)
      marks.push({ kind, name, line, owner, confidence });
  };
  const ext = path.split(".").pop()!.toLowerCase();
  const lang = grammars.get(ext);
  if (lang) {
    init ??= Parser.init(
      browser ? { locateFile: () => "/parsers/tree-sitter.wasm" } : undefined,
    );
    await init;
    let grammar = languages.get(lang);
    if (!grammar) {
      grammar = await Language.load(
        (browser ? "/parsers/" : "public/parsers/") +
          "tree-sitter-" +
          lang +
          ".wasm",
      );
      languages.set(lang, grammar);
    }
    const parser = new Parser();
    try {
      parser.setLanguage(grammar);
      const tree = parser.parse(source);
      if (!tree) throw Error("Parse interrupted");
      function visit(n: Node, owner?: string, depth = 0) {
        if (depth > 160 || marks.length >= 3000) return;
        const t = n.type,
          line = n.startPosition.row + 1;
        const field = (s: string) => n.childForFieldName(s)?.text;
        if (t === "attribute") {
          const m = n.text.match(/^(?:src|href)=["']([^"']+)["']$/i);
          if (m && !m[1].includes(":"))
            imports.push(m[1].startsWith(".") ? m[1] : "./" + m[1]);
        }
        const name = field("name") ?? field("left");
        if (
          name &&
          /^(function_declaration|function_definition|class_declaration|class_definition|interface_declaration|method_definition|method_signature|variable_declarator|assignment|type_alias_declaration)$/.test(
            t,
          )
        ) {
          const fn =
            t.startsWith("function") ||
            /^(arrow_function|function_expression)$/.test(
              n.childForFieldName("value")?.type ?? "",
            );
          if (
            n.parent?.type === "export_statement" ||
            n.parent?.parent?.type === "export_statement"
          )
            add("export", name, line, undefined, "verified");
          add(
            fn
              ? /^[A-Z]/.test(name) && lang !== "python"
                ? "component"
                : "function"
              : t,
            name,
            line,
            owner,
            "verified",
          );
          owner = name;
        }
        if (
          t === "import_statement" ||
          t === "import_from_statement" ||
          t === "export_statement"
        ) {
          const spec =
            field("source")?.slice(1, -1) ??
            field("module_name") ??
            (lang === "python" ? name : undefined);
          if (spec) {
            imports.push(spec);
            if (t === "export_statement") {
              const star = /\bexport\s+\*\s+from\b/.test(n.text);
              const named = [...n.text.matchAll(/\b([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?/g)]
                .filter(() => !star)
                .map((m) => m[2] ?? m[1])
                .filter((x) => !["export", "from", "type", "as", "default"].includes(x));
              reExports.push({
                source: spec,
                names: star ? ["*"] : named.slice(0, 32),
                line,
              });
            }
          }
          add(
            t.startsWith("export") ? "export" : "import",
            n.text.split(/[\n{]/)[0].slice(0, 140),
            line,
            undefined,
            "verified",
          );
        }
        if (t === "call_expression" || t === "call") {
          const callee = field("function") ?? "";
          const leaf = callee.split(".").pop()!;
          add("call", leaf, line, owner, "verified");
          const rawArgs = field("arguments") ?? "";
          if (["require", "import"].includes(callee)) {
            const spec = rawArgs.match(/^\(["']([^"']+)["']\)$/)?.[1];
            if (spec) imports.push(spec);
          }
          if (leaf === "fetch") {
            const apiMatch = rawArgs.match(/["'`](\/api\/[^"'`?\s)]+)/);
            if (apiMatch && apiRefs.length < 64) apiRefs.push(apiMatch[1]);
          }
          if (leaf === "from" && callee.includes(".")) {
            const tblMatch = rawArgs.match(/^\(["'`]([a-zA-Z_][\w.]*)["'`]\)/);
            if (tblMatch && dbTables.length < 64) dbTables.push(tblMatch[1]);
          }
        }
        if (t === "jsx_opening_element" || t === "jsx_self_closing_element")
          add("renders", name ?? "", line, owner, "verified");
        if (
          (t === "identifier" || t === "property_identifier") &&
          n.parent?.childForFieldName("name")?.id !== n.id
        )
          add("reference", n.text, line, owner, "verified");
        if (
          [
            "tag_name",
            "class_name",
            "id_name",
            "string_key",
            "export_specifier",
          ].includes(t)
        )
          add(t, n.text, line, owner, "verified");
        if (t === "pair") add("key", field("key")?.slice(1, -1) ?? "", line);
        for (const child of n.namedChildren)
          if (child) visit(child, owner, depth + 1);
      }
      try {
        visit(tree.rootNode);
      } finally {
        tree.delete();
      }
    } finally {
      parser.delete();
    }
  } else if (/^md|markdown/.test(ext)) {
    const { parser } = await import("@lezer/markdown");
    parser.parse(source).iterate({
      enter(n) {
        if (/Heading\d/.test(n.name))
          add(
            "heading",
            source.slice(n.from, n.to),
            source.slice(0, n.from).split("\n").length,
            undefined,
            "verified",
          );
      },
    });
  }
  if (/^(sql|prisma)$/.test(ext))
    source.split("\n").forEach((s, i) => {
      const m = s.match(
        /(?:create table(?: if not exists)?|model)\s+["`]?([\w.]+)/i,
      );
      if (m) {
        add("schema", m[1], i + 1, undefined, "heuristic");
        dbTables.push(m[1]);
      }
    });
  const counts = new Map<string, number>();
  const tokens = tokenizeWords(path + " " + source);
  for (const w of tokens)
    if (w.length <= 100 && counts.size < 8192)
      counts.set(w, (counts.get(w) ?? 0) + 1);
  return {
    path,
    hash,
    marks,
    imports,
    reExports,
    apiRefs: [...new Set(apiRefs)],
    dbTables: [...new Set(dbTables)],
    counts,
    length: tokens.length,
    entry: /(^|\/)(index|main|app|page|route|server)\./i.test(path),
    api: /(^|\/)api\//.test(path),
    config: /config|package\.json|tsconfig\.json|jsconfig\.json/.test(path),
  };
}

export type IndexRow = Awaited<ReturnType<typeof parse>>;
export type Index = IndexRow[];

export async function index(
  files: ProjectFile[],
  old: Index = [],
  progress?: (n: number, total: number) => void,
) {
  const next: Index = [];
  const safe = files.filter(eligible);
  for (const f of safe) {
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(f.content),
        ),
      ),
    ).join(".");
    next.push(
      old.find((x) => x.path === f.path && x.hash === hash) ??
        (await parse(f.path, f.content, hash)),
    );
    progress?.(next.length, safe.length);
  }
  return next;
}

function matchPathCandidate(base: string, paths: string[]): string | undefined {
  return (
    paths.find((p) => p === base) ??
    paths.find(
      (p) => p.replace(/\.[^.\/]+$/, "").replace(/\/index$/, "") === base,
    )
  );
}

function resolveImport(
  fromPath: string,
  spec: string,
  paths: string[],
  aliasConfig: ReturnType<typeof parsePathAliases>,
): ContextEdge | undefined {
  // 1. Explicit relative import
  if (spec.startsWith(".")) {
    const parts = fromPath.split("/").slice(0, -1);
    const norm = fromPath.endsWith(".py")
      ? spec.replace(/^\./, "./").replace(/(\w)\./g, "$1/")
      : spec;
    for (const p of norm.split("/")) {
      if (p === "..") {
        if (!parts.pop()) return;
      } else if (p !== ".") parts.push(p);
    }
    const target = matchPathCandidate(parts.join("/"), paths);
    return target
      ? { target, confidence: "verified", resolution: "relative" }
      : undefined;
  }

  // 2. tsconfig.json / jsconfig.json path aliases
  for (const alias of aliasConfig.aliases) {
    if (spec.startsWith(alias.prefix) && spec.endsWith(alias.suffix)) {
      const wildcard = spec.slice(
        alias.prefix.length,
        spec.length - alias.suffix.length,
      );
      for (const rawTarget of alias.targets) {
        const replaced = rawTarget.replace("*", wildcard).replace(/^\.\/?/, "");
        const candidate = aliasConfig.baseUrl
          ? `${aliasConfig.baseUrl}/${replaced}`
          : replaced;
        const target = matchPathCandidate(candidate, paths);
        if (target) {
          return { target, confidence: "verified", resolution: "tsconfig-alias" };
        }
      }
    }
  }

  // 3. Fallback default "@/" alias (heuristic)
  if (spec.startsWith("@/")) {
    const stripped = spec.slice(2);
    const direct = matchPathCandidate(stripped, paths);
    const underSrc = direct ? undefined : matchPathCandidate("src/" + stripped, paths);
    const target = direct ?? underSrc;
    if (target) {
      return { target, confidence: "heuristic", resolution: "default-alias" };
    }
  }

  // 4. Python module fallback
  if (fromPath.endsWith(".py") && !spec.includes("/")) {
    const target = matchPathCandidate(spec.replace(/\./g, "/"), paths);
    if (target) {
      return { target, confidence: "heuristic", resolution: "lexical" };
    }
  }

  return undefined;
}

/**
 * Detect circular dependencies across directed edges using iterative DFS coloring.
 */
function detectCyclesInGraph(
  graph: { path: string; dependencies: string[] }[],
): string[][] {
  const adj = new Map(graph.map((g) => [g.path, g.dependencies]));
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seenKeys = new Set<string>();

  function dfs(node: string) {
    state.set(node, 1);
    stack.push(node);
    for (const next of adj.get(node) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 0) {
        dfs(next);
      } else if (s === 1) {
        const idx = stack.indexOf(next);
        if (idx !== -1) {
          const cycle = [...stack.slice(idx), next];
          const body = cycle.slice(0, -1);
          const minIdx = body.reduce(
            (best, p, i) => (p < body[best] ? i : best),
            0,
          );
          const canonical = [
            ...body.slice(minIdx),
            ...body.slice(0, minIdx),
            body[minIdx],
          ].join(" -> ");
          if (!seenKeys.has(canonical) && cycles.length < 32) {
            seenKeys.add(canonical);
            cycles.push([...body.slice(minIdx), ...body.slice(0, minIdx), body[minIdx]]);
          }
        }
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const g of graph) {
    if ((state.get(g.path) ?? 0) === 0) dfs(g.path);
  }
  return cycles;
}

export function query(
  rows: Index,
  files: ProjectFile[],
  tool: string,
  q = "",
  budget = 1500,
  options: ContextOptions = {},
) {
  const paths = rows.map((r) => r.path);
  const aliasConfig = parsePathAliases(files);
  const graph = rows.map((r) => {
    const edgeMap = new Map<string, ContextEdge>();
    for (const s of r.imports) {
      const resolved = resolveImport(r.path, s, paths, aliasConfig);
      if (resolved && !edgeMap.has(resolved.target)) {
        edgeMap.set(resolved.target, resolved);
      }
    }
    const edges = [...edgeMap.values()];
    return {
      ...r,
      edges,
      dependencies: edges.map((e) => e.target),
    };
  });

  const reverseDeps = new Map<string, string[]>();
  for (const node of graph) {
    for (const dep of node.dependencies) {
      const list = reverseDeps.get(dep) ?? [];
      if (!list.includes(node.path)) list.push(node.path);
      reverseDeps.set(dep, list);
    }
  }

  const neighbors = (p: string, reverse = false) =>
    reverse
      ? (reverseDeps.get(p) ?? [])
      : [
          ...(graph.find((r) => r.path === p)?.dependencies ?? []),
          ...(reverseDeps.get(p) ?? []),
        ];

  if (tool === "get_dependencies")
    return graph.find((r) => r.path === q)?.dependencies ?? [];
  if (tool === "get_reverse_dependencies")
    return reverseDeps.get(q) ?? [];
  if (tool === "get_related_files") return [...new Set(neighbors(q))];
  if (tool === "detect_cycles") return detectCyclesInGraph(graph);

  if (tool === "analyze_change_impact") {
    const impacted = new Set([q]);
    for (const p of impacted)
      for (const dep of neighbors(p, true)) impacted.add(dep);
    impacted.delete(q);
    return [...impacted];
  }

  if (tool === "analyze_change_impact_detail") {
    const visited = new Map<
      string,
      { path: string; depth: number; via: string; confidence: "verified" | "heuristic" }
    >();
    const queue: { path: string; depth: number }[] = [{ path: q, depth: 0 }];
    const seen = new Set([q]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const caller of reverseDeps.get(cur.path) ?? []) {
        if (seen.has(caller)) continue;
        seen.add(caller);
        const callerNode = graph.find((g) => g.path === caller);
        const edge = callerNode?.edges.find((e) => e.target === cur.path);
        visited.set(caller, {
          path: caller,
          depth: cur.depth + 1,
          via: cur.path,
          confidence: edge?.confidence ?? "heuristic",
        });
        queue.push({ path: caller, depth: cur.depth + 1 });
      }
    }
    return {
      source: q,
      impactedCount: visited.size,
      impacted: [...visited.values()].sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)),
    };
  }

  if (tool === "get_component_tree") {
    const components = new Map<string, string>();
    for (const g of graph) {
      for (const m of g.marks) {
        if (m.kind === "component") components.set(m.name, g.path);
      }
    }
    return graph.flatMap((g) =>
      g.marks
        .filter((m) => m.kind === "renders" && /^[A-Z]/.test(m.name))
        .map((m) => ({
          file: g.path,
          parent: m.owner ?? "(module)",
          renders: m.name,
          targetFile: components.get(m.name) ?? null,
          line: m.line,
          confidence: components.has(m.name)
            ? g.dependencies.includes(components.get(m.name)!)
              ? "verified"
              : "heuristic"
            : "heuristic",
        })),
    );
  }

  if (tool === "get_api_db_map") {
    const apiRoutes = graph
      .filter((g) => g.api)
      .map((g) => ({
        path: g.path,
        route:
          "/" +
          g.path
            .replace(/^src\/app\//, "")
            .replace(/^app\//, "")
            .replace(/\/route\.[jt]sx?$/, ""),
      }));
    const tables = graph.flatMap((g) =>
      (g.dbTables ?? []).map((table) => ({
        table,
        file: g.path,
        kind: /\.(sql|prisma)$/i.test(g.path) ? "definition" : "query",
      })),
    );
    const fetches = graph.flatMap((g) =>
      (g.apiRefs ?? []).map((endpoint) => ({
        file: g.path,
        endpoint,
        matchedRoute:
          apiRoutes.find((r) => endpoint.startsWith(r.route))?.path ?? null,
      })),
    );
    return { apiRoutes, fetches, tables };
  }

  if (tool === "find_references" || tool === "find_symbol")
    return graph.flatMap((r) =>
      r.marks
        .filter(
          (m) =>
            m.name === q &&
            ["reference", "call", "renders"].includes(m.kind) ===
              (tool === "find_references"),
        )
        .map((m) => ({ ...m, path: r.path })),
    );

  if (tool === "build_context_pack") {
    return buildContextPack(graph, files, q, budget, options);
  }

  if (tool === "search_code") {
    return rankFilesWithContext(graph, q, options).map(
      ({ path, score, ppr, reasons }) => ({ path, score, ppr, reasons }),
    );
  }

  if (tool === "get_relevant_context") {
    const pack = buildContextPack(graph, files, q, budget, options);
    return pack.excerpts.map(({ path, snippet }) => ({ path, snippet }));
  }

  // Default: get_project_structure with cross-file symbol resolution (including barrel re-exports)
  const symbols = new Map(
    rows.map((r) => [
      r.path,
      new Set(
        r.marks
          .filter(
            (m) =>
              !["call", "renders", "reference", "import"].includes(m.kind),
          )
          .map((m) => m.name),
      ),
    ]),
  );

  // One-hop barrel re-export resolution
  const exportedFrom = new Map<string, Map<string, string>>();
  for (const g of graph) {
    const map = new Map<string, string>();
    for (const s of symbols.get(g.path) ?? []) map.set(s, g.path);
    for (const re of g.reExports ?? []) {
      const targetEdge = resolveImport(g.path, re.source, paths, aliasConfig);
      if (!targetEdge) continue;
      const targetSymbols = symbols.get(targetEdge.target);
      if (!targetSymbols) continue;
      if (re.names.includes("*")) {
        for (const sym of targetSymbols) if (!map.has(sym)) map.set(sym, targetEdge.target);
      } else {
        for (const sym of re.names) if (targetSymbols.has(sym)) map.set(sym, targetEdge.target);
      }
    }
    exportedFrom.set(g.path, map);
  }

  return graph.map(
    ({ path, dependencies, edges, entry, api, config, marks, imports }) => ({
      path,
      dependencies,
      edges,
      entry,
      api,
      config,
      marks,
      imports,
      links: marks
        .filter((m) => m.kind === "call" || m.kind === "renders")
        .map((m) => {
          const resolvedTargets = new Set<string>();
          let confidence: "verified" | "heuristic" = "heuristic";
          for (const candidate of [path, ...dependencies]) {
            const origin = exportedFrom.get(candidate)?.get(m.name);
            if (origin) {
              resolvedTargets.add(origin);
              if (candidate === path) confidence = "verified";
              else {
                const edge = edges.find((e) => e.target === candidate);
                if (edge?.confidence === "verified") confidence = "verified";
              }
            }
          }
          return {
            ...m,
            targets: [...resolvedTargets],
            confidence,
          };
        }),
    }),
  );
}
