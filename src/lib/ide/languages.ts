/**
 * Orivelo AI — Phase 6.2 IDE Language Metadata
 *
 * Maps file extensions and filenames to Monaco Editor language identifiers,
 * formatter capabilities, and diagnostic support flags.
 * Only languages natively supported by Monaco are listed as having rich intelligence.
 */

export interface LanguageSpec {
  id: string;
  label: string;
  richIntelligence: boolean;
  formattable: boolean;
}

const EXT_MAP: Record<string, LanguageSpec> = {
  ts: { id: "typescript", label: "TypeScript", richIntelligence: true, formattable: true },
  mts: { id: "typescript", label: "TypeScript", richIntelligence: true, formattable: true },
  cts: { id: "typescript", label: "TypeScript", richIntelligence: true, formattable: true },
  tsx: { id: "typescript", label: "TypeScript JSX", richIntelligence: true, formattable: true },
  js: { id: "javascript", label: "JavaScript", richIntelligence: true, formattable: true },
  mjs: { id: "javascript", label: "JavaScript", richIntelligence: true, formattable: true },
  cjs: { id: "javascript", label: "JavaScript", richIntelligence: true, formattable: true },
  jsx: { id: "javascript", label: "JavaScript JSX", richIntelligence: true, formattable: true },
  json: { id: "json", label: "JSON", richIntelligence: true, formattable: true },
  jsonc: { id: "json", label: "JSONC", richIntelligence: true, formattable: true },
  html: { id: "html", label: "HTML", richIntelligence: true, formattable: true },
  htm: { id: "html", label: "HTML", richIntelligence: true, formattable: true },
  css: { id: "css", label: "CSS", richIntelligence: true, formattable: true },
  scss: { id: "scss", label: "SCSS", richIntelligence: false, formattable: false },
  less: { id: "less", label: "LESS", richIntelligence: false, formattable: false },
  md: { id: "markdown", label: "Markdown", richIntelligence: false, formattable: false },
  mdx: { id: "markdown", label: "MDX", richIntelligence: false, formattable: false },
  py: { id: "python", label: "Python", richIntelligence: false, formattable: false },
  sql: { id: "sql", label: "SQL", richIntelligence: false, formattable: false },
  sh: { id: "shell", label: "Shell", richIntelligence: false, formattable: false },
  bash: { id: "shell", label: "Bash", richIntelligence: false, formattable: false },
  zsh: { id: "shell", label: "Zsh", richIntelligence: false, formattable: false },
  yml: { id: "yaml", label: "YAML", richIntelligence: false, formattable: false },
  yaml: { id: "yaml", label: "YAML", richIntelligence: false, formattable: false },
  xml: { id: "xml", label: "XML", richIntelligence: false, formattable: false },
  svg: { id: "xml", label: "SVG", richIntelligence: false, formattable: false },
  toml: { id: "ini", label: "TOML", richIntelligence: false, formattable: false },
  ini: { id: "ini", label: "INI", richIntelligence: false, formattable: false },
  env: { id: "ini", label: "Env", richIntelligence: false, formattable: false },
  go: { id: "go", label: "Go", richIntelligence: false, formattable: false },
  rs: { id: "rust", label: "Rust", richIntelligence: false, formattable: false },
  java: { id: "java", label: "Java", richIntelligence: false, formattable: false },
  c: { id: "c", label: "C", richIntelligence: false, formattable: false },
  h: { id: "c", label: "C Header", richIntelligence: false, formattable: false },
  cpp: { id: "cpp", label: "C++", richIntelligence: false, formattable: false },
  hpp: { id: "cpp", label: "C++ Header", richIntelligence: false, formattable: false },
  php: { id: "php", label: "PHP", richIntelligence: false, formattable: false },
  rb: { id: "ruby", label: "Ruby", richIntelligence: false, formattable: false },
  txt: { id: "plaintext", label: "Plain Text", richIntelligence: false, formattable: false },
};

const NAME_MAP: Record<string, LanguageSpec> = {
  dockerfile: { id: "dockerfile", label: "Dockerfile", richIntelligence: false, formattable: false },
  makefile: { id: "plaintext", label: "Makefile", richIntelligence: false, formattable: false },
  ".gitignore": { id: "ini", label: "Git Ignore", richIntelligence: false, formattable: false },
  ".prettierrc": { id: "json", label: "JSON", richIntelligence: true, formattable: true },
  ".eslintrc": { id: "json", label: "JSON", richIntelligence: true, formattable: true },
};

const DEFAULT_LANG: LanguageSpec = {
  id: "plaintext",
  label: "Plain Text",
  richIntelligence: false,
  formattable: false,
};

export function getLanguageForPath(filePath: string | null | undefined): LanguageSpec {
  if (!filePath) return DEFAULT_LANG;
  const base = filePath.split("/").pop()?.toLowerCase() ?? "";
  if (NAME_MAP[base]) return NAME_MAP[base];
  const dot = base.lastIndexOf(".");
  if (dot >= 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1);
    if (EXT_MAP[ext]) return EXT_MAP[ext];
  }
  return DEFAULT_LANG;
}
