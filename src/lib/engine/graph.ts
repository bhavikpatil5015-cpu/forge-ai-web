import { Parser, Language, type Node } from "web-tree-sitter";
import { normalizePath, type ProjectFile } from "../dev-workspace.ts";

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
type Mark = { name: string; kind: string; line: number; owner?: string };
const words = (s: string) => s.toLowerCase().match(/[\p{L}\d_$]+/gu) ?? [];
async function parse(path: string, source: string, hash: string) {
  const marks: Mark[] = [],
    imports: string[] = [];
  const add = (kind: string, name: string, line: number, owner?: string) => {
    if (name && name.length <= 150 && marks.length < 3000)
      marks.push({ kind, name, line, owner });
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
            add("export", name, line);
          add(
            fn
              ? /^[A-Z]/.test(name) && lang !== "python"
                ? "component"
                : "function"
              : t,
            name,
            line,
            owner,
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
          if (spec) imports.push(spec);
          add(
            t.startsWith("export") ? "export" : "import",
            n.text.split(/[\n{]/)[0].slice(0, 140),
            line,
          );
        }
        if (t === "call_expression" || t === "call") {
          const callee = field("function") ?? "";
          add("call", callee.split(".").pop()!, line, owner);
          if (["require", "import"].includes(callee)) {
            const spec = field("arguments")?.match(
              /^\(["']([^"']+)["']\)$/,
            )?.[1];
            if (spec) imports.push(spec);
          }
        }
        if (t === "jsx_opening_element" || t === "jsx_self_closing_element")
          add("renders", name ?? "", line, owner);
        if (
          (t === "identifier" || t === "property_identifier") &&
          n.parent?.childForFieldName("name")?.id !== n.id
        )
          add("reference", n.text, line, owner);
        if (
          [
            "tag_name",
            "class_name",
            "id_name",
            "string_key",
            "export_specifier",
          ].includes(t)
        )
          add(t, n.text, line, owner);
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
          );
      },
    });
  }
  if (/^(sql|prisma)$/.test(ext))
    source.split("\n").forEach((s, i) => {
      const m = s.match(
        /(?:create table(?: if not exists)?|model)\s+["`]?([\w.]+)/i,
      );
      if (m) add("schema", m[1], i + 1);
    });
  const counts = new Map<string, number>();
  const tokens = words(path + " " + source);
  for (const w of tokens)
    if (w.length <= 100 && counts.size < 8192)
      counts.set(w, (counts.get(w) ?? 0) + 1);
  return {
    path,
    hash,
    marks,
    imports,
    counts,
    length: tokens.length,
    entry: /(^|\/)(index|main|app|page|route|server)\./i.test(path),
    api: /(^|\/)api\//.test(path),
    config: /config|package.json/.test(path),
  };
}
export type Index = Awaited<ReturnType<typeof parse>>[];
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
function resolve(path: string, spec: string, paths: string[]) {
  const parts = spec.startsWith(".") ? path.split("/").slice(0, -1) : [];
  if (path.endsWith(".py"))
    spec = spec.replace(/^\./, "./").replace(/(\w)\./g, "$1/");
  for (const p of spec.replace(/^@\//, "").split("/")) {
    if (p === "..") {
      if (!parts.pop()) return;
    } else if (p !== ".") parts.push(p);
  }
  const base = parts.join("/");
  return (
    paths.find((p) => p === base) ??
    paths.find(
      (p) => p.replace(/\.[^.\/]+$/, "").replace(/\/index$/, "") === base,
    )
  );
}
export function query(
  rows: Index,
  files: ProjectFile[],
  tool: string,
  q = "",
  budget = 1500,
) {
  const paths = rows.map((r) => r.path);
  const graph = rows.map((r) => ({
    ...r,
    dependencies: [
      ...new Set(
        r.imports
          .map((s) => resolve(r.path, s, paths))
          .filter((p): p is string => !!p),
      ),
    ],
  }));
  const neighbors = (p: string, reverse = false) =>
    graph
      .filter((r) => r.dependencies.includes(p) || (!reverse && r.path === p))
      .flatMap((r) => (r.path === p ? r.dependencies : [r.path]));
  if (tool === "get_dependencies")
    return graph.find((r) => r.path === q)?.dependencies ?? [];
  if (tool === "get_related_files") return [...new Set(neighbors(q))];
  if (tool === "analyze_change_impact") {
    const impacted = new Set([q]);
    for (const p of impacted)
      for (const dep of neighbors(p, true)) impacted.add(dep);
    impacted.delete(q);
    return [...impacted];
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
  if (!["get_relevant_context", "search_code"].includes(tool)) {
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
    return graph.map(
      ({ path, dependencies, entry, api, config, marks, imports }) => ({
        path,
        dependencies,
        entry,
        api,
        config,
        marks,
        imports,
        links: marks
          .filter((m) => m.kind === "call" || m.kind === "renders")
          .map((m) => ({
            ...m,
            targets: [path, ...dependencies].filter((p) =>
              symbols.get(p)?.has(m.name),
            ),
          })),
      }),
    );
  }
  const terms = [...new Set(words(q))].slice(0, 24);
  const avg = graph.reduce((n, r) => n + r.length, 0) / graph.length || 1;
  const scores = graph.map((r) => {
    let score = 0;
    for (const w of terms) {
      const df = graph.filter((x) => x.counts.has(w)).length;
      const tf = r.counts.get(w) ?? 0;
      score +=
        (Math.log(1 + (graph.length - df + 0.5) / (df + 0.5)) * tf * 2.2) /
        (tf + 1.2 * (0.25 + (0.75 * r.length) / avg));
      if (r.path.toLowerCase().includes(w)) score += 3;
      if (
        r.marks.some(
          (m) =>
            m.name.toLowerCase() === w &&
            !["reference", "renders", "call"].includes(m.kind),
        )
      )
        score += 7;
      else if (
        w.length >= 4 &&
        r.marks.some((m) => {
          const s = m.name.toLowerCase();
          let i = 0;
          for (const c of s) if (c === w[i]) i++;
          return i === w.length;
        })
      )
        score += 1;
    }
    return { path: r.path, score };
  });
  for (const { path } of scores
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3))
    for (const n of neighbors(path)) {
      const hit = scores.find((x) => x.path === n);
      if (hit) hit.score += 0.7;
    }
  const ranked = scores
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (tool === "search_code") return ranked;
  let left = Math.min(4096, budget) * 3;
  const seen = new Set<string>();
  return ranked.slice(0, 8).flatMap(({ path }) => {
    const lines = files.find((f) => f.path === path)!.content.split("\n");
    const i = Math.max(
      0,
      lines.findIndex((l) => terms.some((t) => l.toLowerCase().includes(t))),
    );
    const snippet = lines
      .slice(Math.max(0, i - 3), i + 14)
      .join("\n")
      .slice(0, Math.max(0, Math.min(1200, left - path.length - 50)));
    const bytes =
      new TextEncoder().encode(JSON.stringify({ path, snippet })).length + 2;
    if (!snippet || seen.has(snippet) || bytes > left) return [];
    seen.add(snippet);
    left -= bytes;
    return [{ path, snippet }];
  });
}
