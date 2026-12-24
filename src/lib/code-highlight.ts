/**
 * Orivelo AI — Lightweight Zero-Dependency Code Tokenizer (Phase 4.3)
 *
 * Returns plain typed spans for safe React rendering (no dangerouslySetInnerHTML).
 * Preserves monochrome design hierarchy across light and dark themes.
 */

export type TokenKind = "plain" | "kw" | "str" | "num" | "cmt" | "type";

export interface CodeToken {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue",
  "default", "def", "delete", "do", "elif", "else", "enum", "export", "extends",
  "false", "finally", "for", "from", "function", "if", "import", "in", "interface",
  "let", "new", "null", "pass", "return", "select", "static", "super", "switch",
  "table", "this", "throw", "true", "try", "type", "typeof", "undefined", "var",
  "void", "where", "while", "with", "yield", "create", "alter", "drop", "insert",
  "update", "values", "not", "and", "or", "is", "as", "into", "grant", "revoke",
]);

const TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Z][a-zA-Z0-9_]*\b|\b[a-z_][a-zA-Z0-9_]*\b)/g;

export function tokenizeCode(source: string): CodeToken[] {
  if (!source) return [];
  const tokens: CodeToken[] = [];
  let cursor = 0;

  for (const match of source.matchAll(TOKEN_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      tokens.push({ kind: "plain", text: source.slice(cursor, start) });
    }
    const text = match[0];
    let kind: TokenKind = "plain";
    if (text.startsWith("//") || text.startsWith("/*") || text.startsWith("#")) {
      kind = "cmt";
    } else if (
      text.startsWith('"') ||
      text.startsWith("'") ||
      text.startsWith("`")
    ) {
      kind = "str";
    } else if (/^\d/.test(text)) {
      kind = "num";
    } else if (KEYWORDS.has(text.toLowerCase())) {
      kind = "kw";
    } else if (/^[A-Z]/.test(text) && text.length > 1) {
      kind = "type";
    }
    tokens.push({ kind, text });
    cursor = start + text.length;
  }

  if (cursor < source.length) {
    tokens.push({ kind: "plain", text: source.slice(cursor) });
  }
  return tokens;
}
