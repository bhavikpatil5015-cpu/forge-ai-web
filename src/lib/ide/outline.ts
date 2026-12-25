/**
 * Orivelo IDE — Lightweight Active File Outline Extractor
 *
 * Extracts genuine structural symbols (headings, functions, classes, interfaces,
 * types, exported constants, CSS selectors, top-level JSON keys) directly from
 * the active file without requiring any external language server.
 */

export type OutlineKind =
  | "heading"
  | "class"
  | "interface"
  | "type"
  | "function"
  | "const"
  | "method"
  | "key"
  | "selector";

export interface OutlineSymbol {
  name: string;
  kind: OutlineKind;
  line: number;
  depth: number;
}

export function extractOutline(
  filePath: string | null | undefined,
  content: string,
  maxSymbols = 120,
): OutlineSymbol[] {
  if (!filePath || !content) return [];
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const lines = content.split(/\r?\n/);
  const symbols: OutlineSymbol[] = [];

  for (let i = 0; i < lines.length && symbols.length < maxSymbols; i++) {
    const raw = lines[i];
    const lineNo = i + 1;

    if (ext === "md" || ext === "mdx") {
      const m = /^(#{1,6})\s+(.+?)\s*$/.exec(raw);
      if (m) {
        symbols.push({
          name: m[2],
          kind: "heading",
          line: lineNo,
          depth: Math.max(0, m[1].length - 1),
        });
      }
      continue;
    }

    if (ext === "json" || ext === "jsonc") {
      const m = /^  "([^"]+)"\s*:/.exec(raw);
      if (m) {
        symbols.push({ name: m[1], kind: "key", line: lineNo, depth: 0 });
      }
      continue;
    }

    if (ext === "css" || ext === "scss" || ext === "less") {
      const m = /^([.#@a-zA-Z][\w\s.,:#>[\]-]*?)\s*\{/.exec(raw);
      if (m && !m[1].startsWith("}")) {
        symbols.push({
          name: m[1].trim().slice(0, 48),
          kind: "selector",
          line: lineNo,
          depth: 0,
        });
      }
      continue;
    }

    if (ext === "py") {
      const cls = /^(\s*)class\s+([A-Za-z_]\w*)/.exec(raw);
      if (cls) {
        symbols.push({
          name: cls[2],
          kind: "class",
          line: lineNo,
          depth: cls[1].length >= 2 ? 1 : 0,
        });
        continue;
      }
      const fn = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)/.exec(raw);
      if (fn) {
        symbols.push({
          name: fn[2],
          kind: fn[1].length >= 2 ? "method" : "function",
          line: lineNo,
          depth: fn[1].length >= 2 ? 1 : 0,
        });
      }
      continue;
    }

    // JS / TS / JSX / TSX / Go / Rust / Java / Kotlin-style fallback
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    let m: RegExpExecArray | null;
    if ((m = /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(trimmed))) {
      symbols.push({ name: m[1], kind: "class", line: lineNo, depth: 0 });
    } else if ((m = /^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(trimmed))) {
      symbols.push({ name: m[1], kind: "interface", line: lineNo, depth: 0 });
    } else if ((m = /^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/.exec(trimmed))) {
      symbols.push({ name: m[1], kind: "type", line: lineNo, depth: 0 });
    } else if ((m = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(trimmed))) {
      symbols.push({ name: m[1], kind: "function", line: lineNo, depth: 0 });
    } else if ((m = /^export\s+const\s+([A-Za-z_$][\w$]*)/.exec(trimmed))) {
      symbols.push({ name: m[1], kind: "const", line: lineNo, depth: 0 });
    }
  }

  return symbols;
}
