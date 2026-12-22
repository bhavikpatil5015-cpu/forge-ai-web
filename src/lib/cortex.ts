/**
 * Forge Cortex — Deterministic Static Project Analyzer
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
    const lang = extMap[ext] ?? "Other";
    langCounts.set(lang, (langCounts.get(lang) ?? 0) + 1);

    const bytes = new TextEncoder().encode(file.content).length;
    totalBytes += bytes;

    if (!file.content.trim()) {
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
      for (const [pattern, message] of secretPatterns) {
        if (pattern.test(line)) {
          findings.push({
            severity: "high",
            path: file.path,
            line: i + 1,
            message,
          });
        }
      }
      if (/\beval\s*\(/.test(line)) {
        findings.push({
          severity: "warn",
          path: file.path,
          line: i + 1,
          message: "Avoid eval() due to code injection risk.",
        });
      }
      if (/\.innerHTML\s*=/.test(line)) {
        findings.push({
          severity: "warn",
          path: file.path,
          line: i + 1,
          message: "Direct innerHTML assignment may introduce XSS.",
        });
      }
      if (/\b(TODO|FIXME)\b/.test(line)) {
        findings.push({
          severity: "info",
          path: file.path,
          line: i + 1,
          message: "Open TODO/FIXME marker.",
        });
      }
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
