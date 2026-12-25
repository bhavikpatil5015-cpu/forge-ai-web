/**
 * Orivelo AI — Validated Structured-Action Protocol for Daytona Cloud Runtime
 *
 * Parses `<orivelo_action>{"tool":"...","input":{...}}</orivelo_action>` blocks
 * emitted by Kado into strict Zod-validated Daytona tool invocations.
 */

import { z } from "zod";
import { normalizePath } from "./dev-workspace.ts";

export const DAYTONA_TOOL_NAMES = [
  "write_file",
  "patch_file",
  "delete_file",
  "read_file",
  "list_files",
  "exec",
  "install_deps",
  "run_tests",
  "start_dev_server",
  "preview_url",
] as const;

export type DaytonaToolName = (typeof DAYTONA_TOOL_NAMES)[number];

const SENSITIVE_PATH_RE =
  /(^|\/)(\.env(\.|$)|\.git(\/|$)|node_modules(\/|$)|\.ssh(\/|$)|wrangler\.jsonc$|secrets?\.)|\.(pem|key|p12|pfx)$/i;

export function normalizeSafeRelPath(raw: string): string | null {
  const trimmed = raw.trim().replace(/^\.\//, "");
  const clean = normalizePath(trimmed);
  if (!clean || SENSITIVE_PATH_RE.test(clean)) return null;
  return clean;
}

const safeRelPathSchema = z
  .string()
  .min(1)
  .max(200)
  .transform((val, ctx) => {
    const norm = normalizeSafeRelPath(val);
    if (!norm) {
      ctx.addIssue({
        code: "custom",
        message: `Unsafe or invalid workspace path: ${val}`,
      });
      return z.NEVER;
    }
    return norm;
  });

export const daytonaToolSchemas = {
  write_file: z.object({
    path: safeRelPathSchema,
    content: z.string().max(512_000),
  }),
  patch_file: z.object({
    path: safeRelPathSchema,
    before: z.string().min(1).max(256_000),
    after: z.string().max(256_000),
  }),
  delete_file: z.object({
    path: safeRelPathSchema,
  }),
  read_file: z.object({
    path: safeRelPathSchema,
  }),
  list_files: z.object({
    path: z.string().max(200).optional(),
  }),
  exec: z.object({
    command: z.string().trim().min(1).max(8000),
    cwd: z.string().max(200).optional(),
  }),
  install_deps: z.object({
    packageJsonContent: z.string().max(120_000).optional(),
  }),
  run_tests: z.object({
    packageJsonContent: z.string().max(120_000).optional(),
  }),
  start_dev_server: z.object({
    command: z.string().trim().min(1).max(2000).optional(),
    port: z.number().int().min(1024).max(65535).default(3000),
  }),
  preview_url: z.object({
    port: z.number().int().min(1024).max(65535).default(3000),
  }),
} as const;

export interface ParsedDaytonaAction {
  id: string;
  tool: DaytonaToolName;
  input: Record<string, unknown>;
}

export interface ParsedDaytonaActionsResult {
  actions: ParsedDaytonaAction[];
  cleanText: string;
  errors: string[];
}

function normalizeAliases(
  tool: DaytonaToolName,
  rawInput: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...rawInput };
  if (tool === "write_file") {
    if (out.content === undefined) {
      out.content = out.code ?? out.text ?? out.data;
    }
    delete out.code;
    delete out.text;
    delete out.data;
  } else if (tool === "patch_file") {
    if (out.before === undefined) out.before = out.search ?? out.old;
    if (out.after === undefined) {
      out.after = out.content ?? out.replacement ?? out.new;
    }
    delete out.search;
    delete out.old;
    delete out.content;
    delete out.replacement;
    delete out.new;
  } else if (tool === "exec") {
    if (out.command === undefined) out.command = out.cmd;
    delete out.cmd;
  }
  return out;
}

export function parseDaytonaStructuredActions(
  rawText: string,
  turnIndex = 0,
): ParsedDaytonaActionsResult {
  const actions: ParsedDaytonaAction[] = [];
  const errors: string[] = [];
  const regex = /<orivelo_action>\s*([\s\S]*?)\s*<\/orivelo_action>/gi;
  let idx = 0;

  const cleanText = rawText
    .replace(regex, (_match, inner: string) => {
      idx += 1;
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(inner.trim());
      } catch (err) {
        errors.push(
          `Action #${idx}: invalid JSON (${err instanceof Error ? err.message : "parse error"})`,
        );
        return "";
      }

      if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
        errors.push(`Action #${idx}: must be a JSON object.`);
        return "";
      }

      const obj = parsedJson as { tool?: unknown; input?: unknown };
      const toolName = typeof obj.tool === "string" ? obj.tool.trim() : "";
      if (!DAYTONA_TOOL_NAMES.includes(toolName as DaytonaToolName)) {
        errors.push(`Action #${idx}: unsupported tool "${toolName}".`);
        return "";
      }

      const typedTool = toolName as DaytonaToolName;
      const rawInput =
        obj.input && typeof obj.input === "object" && !Array.isArray(obj.input)
          ? (obj.input as Record<string, unknown>)
          : {};
      const normalized = normalizeAliases(typedTool, rawInput);
      const schema = daytonaToolSchemas[typedTool];
      const validated = schema.safeParse(normalized);
      if (!validated.success) {
        errors.push(
          `Action #${idx} (${typedTool}): ${validated.error.issues[0]?.message ?? "invalid input"}`,
        );
        return "";
      }

      actions.push({
        id: `daytona_${turnIndex}_${idx}`,
        tool: typedTool,
        input: validated.data as Record<string, unknown>,
      });
      return "";
    })
    .trim();

  return { actions, cleanText, errors };
}

export const DAYTONA_ACTION_INSTRUCTIONS = `You are Orivelo AI executing inside a real Daytona Linux cloud sandbox (/home/daytona/workspace) synced with Orivelo IDE.
To build, modify, test, or preview a project, emit one or more <orivelo_action> blocks using ONLY these tools:

- write_file: {"tool":"write_file","input":{"path":"index.html","content":"<!doctype html>..."}}
- patch_file: {"tool":"patch_file","input":{"path":"app.js","before":"old","after":"new"}}
- delete_file: {"tool":"delete_file","input":{"path":"old.js"}}
- read_file: {"tool":"read_file","input":{"path":"package.json"}}
- list_files: {"tool":"list_files","input":{}}
- exec: {"tool":"exec","input":{"command":"npm run build"}}
- install_deps: {"tool":"install_deps","input":{}}
- run_tests: {"tool":"run_tests","input":{}}
- start_dev_server: {"tool":"start_dev_server","input":{"command":"python3 -m http.server 3000","port":3000}}
- preview_url: {"tool":"preview_url","input":{"port":3000}}

Rules:
1. NEVER paste full code only in markdown when asked to build or edit an app — ALWAYS emit <orivelo_action> blocks to create/edit real files.
2. For static HTML/CSS/JS websites (no package.json), create index.html, styles.css, and app.js, run a real check via exec (e.g. "node --check app.js"), and call start_dev_server on port 3000 so a live preview URL is generated.
3. For Vite/React/Node apps (with package.json), configure Vite with server: { host: "0.0.0.0", allowedHosts: true }, call install_deps, run "npm run build" via exec, and start_dev_server on port 5173 (or 3000).
4. Wait for [TOOL_RESULTS] after emitting actions, fix any errors if a command fails, and only summarize after files, verification, and preview are complete.`;
