import { z } from "zod";
import { analyzeProject, inspect } from "./cortex.ts";
import {
  MAX_PROJECT_FILES,
  MAX_FILE_BYTES,
  normalizePath,
} from "./dev-workspace.ts";
import { preview } from "./preview.ts";
import type { RuntimeManager } from "./runtime-manager.ts";

const file = z.object({
  path: z.string().refine((p) => normalizePath(p) === p),
  content: z.string().max(MAX_FILE_BYTES),
  updatedAt: z.number(),
});
const files = z.array(file).max(MAX_PROJECT_FILES);
const strings = z.array(z.string());
const read = {
  permissions: ["read selected project"],
  runtime: "local JS",
  read: true,
  write: false,
  available: true,
  limits: { files: MAX_PROJECT_FILES, charactersPerFile: MAX_FILE_BYTES },
  onError: "Stop and report invalid input or result",
};
export const tools = {
  workspace: {
    ...read,
    name: "Workspace",
    purpose: "Find entries, imports and relevant source",
    input: z.object({ files, request: z.string().max(12000) }),
    output: z.object({
      focus: strings,
      graph: z.record(z.string(), strings),
      issues: strings,
    }),
  },
  analysis: {
    ...read,
    name: "File analysis",
    purpose: "Identify languages and static findings",
    input: files,
    output: z.object({
      fileCount: z.int(),
      findings: z.array(z.object({ path: z.string(), message: z.string() })),
    }),
  },
  dependencies: {
    ...read,
    name: "Dependencies",
    purpose: "List manifest and imported packages",
    input: files,
    output: strings,
  },
  preview: {
    ...read,
    name: "Preview",
    purpose: "Inspect scriptless HTML and missing resources",
    input: z.object({
      files,
      changes: z.record(z.string(), z.string()).optional(),
    }),
    output: z.object({
      html: z.string(),
      missing: strings,
      hasJS: z.boolean(),
      code: z.string(),
      stdin: z.string(),
    }),
  },
  quickjs: {
    ...read,
    name: "QuickJS",
    purpose: "Evaluate standalone JavaScript or TypeScript",
    runtime: "browser Worker + WASM",
    permissions: ["explicit local run"],
    get available() {
      return (
        typeof Worker !== "undefined" && typeof WebAssembly !== "undefined"
      );
    },
    limits: { timeoutMs: 5000, stdin: 4096, concurrency: 1 },
    input: z.object({
      file: file.refine((f) => /\.(?:js|ts|py)$/i.test(f.path)),
      stdin: z.string().max(4096),
    }),
    output: z.object({
      exitCode: z.int().nullable(),
      stderr: z.string(),
      stdout: z.string(),
      durationMs: z.number().nonnegative(),
      truncated: z.boolean(),
    }),
  },
} as const;

// No dispatch from model text. Extensions have no callable handler or permissions.
export type Extension = {
  name: "mcp" | "skills" | "research" | "execution";
  purpose: string;
  input: z.ZodType;
  output: z.ZodType;
  permissions: readonly [];
  runtime: string;
  available: false;
  read: false;
  write: false;
  limits: { calls: 0 };
  onError: "deny";
};
export function reviewProject(
  source: z.infer<typeof files>,
  request: string,
  includePreview = false,
) {
  tools.workspace.input.parse({ files: source, request });
  const info = inspect(source, request);
  tools.workspace.output.parse(info);
  if (info.focus.some((p) => !Object.hasOwn(info.graph, p)))
    throw Error("Invalid focus");
  tools.analysis.input.parse(source);
  const report = analyzeProject(source);
  tools.analysis.output.parse(report);
  if (report.fileCount !== source.length)
    throw Error("Incomplete file analysis");
  tools.dependencies.output.parse(report.dependencies);
  const selected: string[] = [
    tools.workspace.name,
    tools.analysis.name,
    tools.dependencies.name,
  ];
  if (
    includePreview &&
    /preview|website|layout|html|वेबसाइट|पेज/i.test(request) &&
    source.some((f) => f.path.endsWith(".html"))
  ) {
    const result = inspectPreview(source);
    selected.push(tools.preview.name);
    info.issues.unshift(
      ...result.missing
        .slice(0, 4)
        .map((path) => "Missing preview resource · " + path.slice(0, 200)),
    );
  }
  return { info, report, selected };
}
export function inspectPreview(
  source: z.infer<typeof files>,
  changes?: Record<string, string>,
) {
  tools.preview.input.parse({ files: source, changes });
  return tools.preview.output.parse(preview(source, changes));
}
export async function runLocal(
  runtime: RuntimeManager,
  source: z.infer<typeof file>,
  stdin: string,
  onOutput?: (s: string) => void,
) {
  if (!tools.quickjs.available) throw Error("QuickJS unavailable");
  tools.quickjs.input.parse({ file: source, stdin });
  return tools.quickjs.output.parse(
    await runtime.execute(source, stdin, onOutput),
  );
}
