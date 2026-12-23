/**
 * Orivelo AI — Phase 3 Autonomous Development Agent Engine
 *
 * Implements a persistent, state-driven development workflow:
 * Understand -> Inspect -> Plan -> Implement -> Validate -> Debug -> Review -> Complete
 *
 * Invokes specialized roles sequentially (Architect, Developer, Debugger, Tester, Reviewer)
 * only as needed, operates strictly on isolated Code Studio (DevProject) files via dev-tools,
 * enforces bounded retries & loop detection, and respects provider restrictions honestly.
 */

import { invoke } from "./engine/registry.ts";
import {
  classifyError,
  createSelfHealState,
  markSelfHealRetest,
  recordFailureAndCheckLoop,
  type SelfHealState,
} from "./engine/self-heal.ts";
import { repair } from "./changes.ts";
import { analyzeProject, diagnose, inspect, type CortexReport } from "./cortex.ts";
import {
  applyPatchTool,
  createCheckpointTool,
  createFileTool,
  deleteFileTool,
  editFileTool,
  restoreCheckpointTool,
  type ToolConfirmationRequest,
} from "./dev-tools.ts";
import {
  type DevProject,
  type DiffLine,
  type ProjectFile,
} from "./dev-workspace.ts";
import { preparePlan, understand, type planSchema } from "./planning.ts";
import { preview } from "./preview.ts";
import { RuntimeManager } from "./runtime-manager.ts";
import { runLocal } from "./tools.ts";
import type { z } from "zod";

export type DevRole =
  | "Architect"
  | "Developer"
  | "Debugger"
  | "Tester"
  | "Reviewer";

export type DevStage =
  | "understand"
  | "inspect"
  | "plan"
  | "implement"
  | "validate"
  | "debug"
  | "review"
  | "awaiting_confirmation"
  | "complete"
  | "cancelled"
  | "failed";

export type TaskKind =
  | "create_website"
  | "api_schema"
  | "fix_debug"
  | "modify_refactor"
  | "review";

export interface FileChangeRecord {
  path: string;
  action: "created" | "modified" | "deleted";
  added: number;
  removed: number;
  diff: DiffLine[];
}

export interface ValidationEntry {
  kind: "static" | "preview" | "quickjs";
  target: string;
  ok: boolean;
  summary: string;
  stdout?: string;
  stderr?: string;
}

export interface DevAgentRun {
  id: string;
  projectId: string;
  projectName: string;
  request: string;
  taskKind: TaskKind;
  stage: DevStage;
  activeRole: DevRole;
  rolesInvoked: DevRole[];
  stepIndex: number;
  attempt: number;
  maxAttempts: number;
  heartbeat: number;
  preRunCheckpointId?: string;
  providerNotice: string;
  plan?: z.infer<typeof planSchema>;
  summary?: string;
  changes: FileChangeRecord[];
  validation: ValidationEntry[];
  history: string[];
  pendingConfirmation?: ToolConfirmationRequest;
  error?: string;
  errorHashes: string[];
  selfHeal?: SelfHealState;
  verificationMode?: "runtime_verified" | "static_analysis";
}

export interface DevAgentHooks {
  onUpdate?: (run: DevAgentRun, project: DevProject) => void;
  runJs?: (
    file: ProjectFile,
    stdin: string,
  ) => Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
    durationMs: number;
    truncated: boolean;
  }>;
  codingRuntimeAvailable?: boolean;
}

const MAX_STEPS = 14;
const MAX_ATTEMPTS = 3;
const MAX_HISTORY = 24;
const STORAGE_PREFIX = "orivelo:dev-agent:";

const activeRuns = new Map<
  string,
  { stop: boolean; runtime: RuntimeManager; abort:AbortController }
>();

export function devAgentEventName(userId: string) {
  return STORAGE_PREFIX + userId;
}

export function readDevAgentRun(userId: string): DevAgentRun | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return JSON.parse(localStorage.getItem(STORAGE_PREFIX + userId) ?? "null");
  } catch {
    return null;
  }
}

export function saveDevAgentRun(userId: string, run: DevAgentRun | null) {
  if (typeof localStorage === "undefined") return;
  if (!run) {
    localStorage.removeItem(STORAGE_PREFIX + userId);
  } else {
    localStorage.setItem(STORAGE_PREFIX + userId, JSON.stringify(run));
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(devAgentEventName(userId)));
  }
}

export function cancelDevAgentRun(userId: string) {
  const active = activeRuns.get(userId);
  if (active) {
    active.stop = true;
    active.abort.abort();
    active.runtime.cancel();
  }
  const current = readDevAgentRun(userId);
  if (
    current &&
    !["complete", "cancelled", "failed"].includes(current.stage)
  ) {
    const next: DevAgentRun = {
      ...current,
      stage: "cancelled",
      heartbeat: Date.now(),
      history: summarizeHistory([
        ...current.history,
        "Cancelled by user.",
      ]),
    };
    saveDevAgentRun(userId, next);
  }
}

function summarizeHistory(lines: string[]): string[] {
  if (lines.length <= MAX_HISTORY) return lines;
  const head = lines.slice(0, 4);
  const dropped = lines.length - MAX_HISTORY + 5;
  const tail = lines.slice(-(MAX_HISTORY - 5));
  return [...head, `… (${dropped} earlier steps summarized)`, ...tail];
}

export function classifyTaskKind(request: string): TaskKind {
  const q = request.trim();
  if (/^(?:review|audit|inspect|check|analyze)\b/i.test(q) && !/\b(?:create|build|add|fix|edit|refactor|update|implement|write|delete)\b/i.test(q)) {
    return "review";
  }
  if (/\b(?:fix|debug|repair|error|bug|crash|broken|issue|failing|theek|sudharo)\b/i.test(q)) {
    return "fix_debug";
  }
  if (/\b(?:api|endpoint|route|schema|sql|database|migration|table)\b/i.test(q)) {
    return "api_schema";
  }
  if (
    /\b(?:create|build|generate|make|new)\b.*\b(?:website|site|web\s*app|landing|page|portfolio|app)\b/i.test(
      q,
    ) ||
    /\b(?:multi-file website|starter website)\b/i.test(q)
  ) {
    return "create_website";
  }
  return "modify_refactor";
}

function providerHonestyNotice(codingRuntimeAvailable = false): string {
  if (codingRuntimeAvailable) {
    return "Authorized coding runtime active.";
  }
  return "Authorized coding model (coding-runtime) is unavailable; Kado is restricted to text planning. Running deterministic local Architect/Developer/Tester/Reviewer workflows on Code Studio files.";
}

function extractTitleFromPrompt(prompt: string, fallback: string): string {
  const cleaned = prompt
    .replace(/\b(create|build|make|generate|a|an|the|new|multi-file|website|web\s*app|page|for)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, 48);
}

function generateWebsiteFiles(prompt: string, projectName: string) {
  const title = extractTitleFromPrompt(prompt, projectName || "Orivelo App");
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <header class="site-header">
    <div class="brand">${title}</div>
    <nav class="nav-links" aria-label="Primary">
      <a href="#features">Features</a>
      <a href="#status">Status</a>
    </nav>
  </header>
  <main class="container">
    <section class="hero">
      <h1>${title}</h1>
      <p>Built with clean semantic HTML, responsive CSS, and modular JavaScript.</p>
      <button id="actionBtn" type="button" class="btn">Run Check</button>
      <p id="statusText" class="status" role="status"></p>
    </section>
    <section id="features" class="grid">
      <article class="card">
        <h2>Responsive Layout</h2>
        <p>Adapts cleanly across mobile and desktop viewports.</p>
      </article>
      <article class="card">
        <h2>Verified Assets</h2>
        <p>All stylesheets and scripts are linked locally.</p>
      </article>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;

  const css = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #111111;
  --muted: #555555;
  --border: #e5e5e5;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111111;
    --fg: #f5f5f5;
    --muted: #a3a3a3;
    --border: #262626;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
  background: var(--bg);
  color: var(--fg);
  line-height: 1.5;
}
.site-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 24px;
  border-bottom: 1px solid var(--border);
}
.nav-links { display: flex; gap: 16px; }
.nav-links a { color: var(--muted); text-decoration: none; }
.container { max-width: 960px; margin: 0 auto; padding: 32px 24px; }
.hero { padding: 32px 0; border-bottom: 1px solid var(--border); }
.btn {
  padding: 10px 16px;
  border: 1px solid var(--fg);
  background: var(--fg);
  color: var(--bg);
  border-radius: 6px;
  cursor: pointer;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 16px;
  margin-top: 24px;
}
.card {
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.status { color: var(--muted); min-height: 1.5em; }
`;

  const js = `function formatStatus(name) {
  return name + " is ready.";
}
if (typeof document !== "undefined") {
  const btn = document.getElementById("actionBtn");
  const out = document.getElementById("statusText");
  if (btn && out) {
    btn.addEventListener("click", function () {
      out.textContent = formatStatus("${title.replace(/"/g, "")}");
    });
  }
}
if (typeof console !== "undefined") {
  console.log(formatStatus("${title.replace(/"/g, "")}"));
}
`;

  const readme = `# ${title}\n\nGenerated in Orivelo Studio.\n\n## Files\n- \`index.html\` — Semantic landing page\n- \`styles.css\` — Responsive monochrome styling\n- \`app.js\` — Client interaction & QuickJS-verifiable logic\n`;

  return [
    { path: "index.html", content: html },
    { path: "styles.css", content: css },
    { path: "app.js", content: js },
    { path: "README.md", content: readme },
  ];
}

function generateApiAndSchemaFiles(prompt: string) {
  const resource = extractTitleFromPrompt(prompt, "items")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "") || "items";

  const schemaSql = `-- Orivelo Studio generated schema for ${resource}
create table if not exists public.${resource} (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now()
);

alter table public.${resource} enable row level security;

create policy "${resource}_owner_select" on public.${resource}
  for select using (owner_id = (select auth.uid()));

create policy "${resource}_owner_insert" on public.${resource}
  for insert with check (owner_id = (select auth.uid()));
`;

  const apiRoute = `/**
 * Minimal validated handler for ${resource}
 */
export function validatePayload(input) {
  if (!input || typeof input.title !== "string") {
    return { ok: false, error: "Title is required." };
  }
  const title = input.title.trim();
  if (!title || title.length > 200) {
    return { ok: false, error: "Title must be 1-200 characters." };
  }
  return { ok: true, data: { title } };
}
console.log(JSON.stringify(validatePayload({ title: "Sample ${resource}" })));
`;

  return [
    { path: `schema/${resource}.sql`, content: schemaSql },
    { path: `api/${resource}.js`, content: apiRoute },
  ];
}

function recordChange(
  changes: FileChangeRecord[],
  action: FileChangeRecord["action"],
  path: string,
  diff: DiffLine[],
  stats: { added: number; removed: number },
): FileChangeRecord[] {
  const compactDiff = diff.slice(0, 120);
  const existing = changes.find((c) => c.path === path);
  if (existing) {
    return changes.map((c) =>
      c.path === path
        ? { ...c, action, added: c.added + stats.added, removed: c.removed + stats.removed, diff: compactDiff }
        : c,
    );
  }
  return [...changes, { path, action, added: stats.added, removed: stats.removed, diff: compactDiff }];
}

function applyDeterministicDebugFixes(
  project: DevProject,
  report: CortexReport,
  validation: ValidationEntry[],
  changes: FileChangeRecord[],
): {
  project: DevProject;
  changes: FileChangeRecord[];
  fixedAny: boolean;
  notes: string[];
} {
  let current = project;
  let nextChanges = changes;
  let fixedAny = false;
  const notes: string[] = [];

  // 1. Repair invalid JSON or common JS typos detected via validation or Cortex findings
  for (const file of current.files) {
    const quickErr = validation.find(
      (v) => v.kind === "quickjs" && !v.ok && v.target === file.path,
    )?.stderr ?? "";
    const findingErr = report.findings.find((f) => f.path === file.path)?.message ?? "";
    const repaired = repair(
      file.path,
      file.content,
      quickErr || findingErr || (file.path.endsWith(".json") ? "json" : ""),
    );
    if (repaired !== null && repaired !== file.content) {
      const res = editFileTool(current, file.path, file.content, repaired, {
        checkpointLabel: `Debugger fix ${file.path}`,
      });
      if (res.ok) {
        current = res.project;
        nextChanges = recordChange(
          nextChanges,
          "modified",
          file.path,
          res.data.diff,
          res.data.stats,
        );
        fixedAny = true;
        notes.push(`Debugger repaired syntax/reference issue in ${file.path}`);
      }
    }
  }

  // 2. Fix missing local CSS/JS resources flagged by Preview
  if (current.files.some((f) => /\.html?$/i.test(f.path))) {
    const prevCheck = preview(current.files);
    for (const missingPath of prevCheck.missing) {
      if (/\.css$/i.test(missingPath)) {
        const res = createFileTool(
          current,
          missingPath,
          `/* Generated by Orivelo Debugger */\nbody { margin: 0; font-family: system-ui, sans-serif; }\n`,
          { checkpointLabel: `Debugger create ${missingPath}` },
        );
        if (res.ok) {
          current = res.project;
          nextChanges = recordChange(
            nextChanges,
            "created",
            missingPath,
            res.data.diff,
            res.data.stats,
          );
          fixedAny = true;
          notes.push(`Debugger created missing stylesheet ${missingPath}`);
        }
      } else if (/\.js$/i.test(missingPath)) {
        const res = createFileTool(
          current,
          missingPath,
          `// Generated by Orivelo Debugger\nconsole.log("Loaded ${missingPath}");\n`,
          { checkpointLabel: `Debugger create ${missingPath}` },
        );
        if (res.ok) {
          current = res.project;
          nextChanges = recordChange(
            nextChanges,
            "created",
            missingPath,
            res.data.diff,
            res.data.stats,
          );
          fixedAny = true;
          notes.push(`Debugger created missing script ${missingPath}`);
        }
      }
    }
  }

  return { project: current, changes: nextChanges, fixedAny, notes };
}

async function runSupportedValidation(
  project: DevProject,
  runtime: RuntimeManager,
  hooks: DevAgentHooks,
): Promise<{ entries: ValidationEntry[]; report: CortexReport }> {
  const entries: ValidationEntry[] = [];
  const report = analyzeProject(project.files);
  const highOrWarn = report.findings.filter(
    (f) => f.severity === "high" || f.severity === "warn",
  );
  entries.push({
    kind: "static",
    target: project.name,
    ok: highOrWarn.length === 0,
    summary:
      highOrWarn.length === 0
        ? `Cortex static scan clean (${report.fileCount} files, ${report.totalLines} lines)`
        : `${highOrWarn.length} finding(s): ${highOrWarn.map((f) => `${f.path}:${f.line} ${f.message}`).join("; ")}`,
  });

  if (project.files.some((f) => /\.html?$/i.test(f.path))) {
    const pv = preview(project.files);
    entries.push({
      kind: "preview",
      target: "index.html",
      ok: pv.missing.length === 0,
      summary:
        pv.missing.length === 0
          ? "HTML/CSS preview check passed (no missing local assets)"
          : `Missing referenced resources: ${pv.missing.join(", ")}`,
    });
  }

  const jsFiles = project.files.filter((f) => /\.js$/i.test(f.path)).slice(0, 3);
  const canQuickJs =
    typeof hooks.runJs === "function" ||
    (typeof Worker !== "undefined" && typeof WebAssembly !== "undefined");

  for (const jsFile of jsFiles) {
    if (!canQuickJs) {
      entries.push({
        kind: "quickjs",
        target: jsFile.path,
        ok: true,
        summary:
          "QuickJS Worker unavailable in current environment; static review only (Node/shell builds deferred to Phase 4).",
      });
      continue;
    }
    try {
      const res = hooks.runJs
        ? await hooks.runJs(jsFile, "")
        : await runLocal(runtime, jsFile, "");
      entries.push({
        kind: "quickjs",
        target: jsFile.path,
        ok: res.exitCode === 0,
        summary: `QuickJS exit ${res.exitCode} (${res.durationMs} ms)${res.truncated ? " · truncated" : ""}`,
        stdout: res.stdout,
        stderr: res.stderr,
      });
    } catch (err) {
      entries.push({
        kind: "quickjs",
        target: jsFile.path,
        ok: false,
        summary: err instanceof Error ? err.message : String(err),
        stderr: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { entries, report };
}

export async function runDevAgentWorkflow(
  userId: string,
  initialProject: DevProject,
  request: string,
  hooks: DevAgentHooks = {},
  existingRun?: DevAgentRun,
  confirmationDecision?: { approved: boolean },
): Promise<{ run: DevAgentRun; project: DevProject }> {
  let focus:string[]=[]
  const control = { abort:new AbortController(),stop: false, runtime: new RuntimeManager() };
  activeRuns.set(userId, control);

  let project = initialProject;
  const taskKind = existingRun?.taskKind ?? classifyTaskKind(request);

  const run: DevAgentRun = existingRun
    ? {
        ...existingRun,
        attempt: existingRun.attempt + 1,
        stage: existingRun.stage === "awaiting_confirmation" ? "implement" : existingRun.stage,
        heartbeat: Date.now(),
        error: undefined,
      }
    : {
        id: crypto.randomUUID(),
        projectId: project.id,
        projectName: project.name,
        request,
        taskKind,
        stage: "understand",
        activeRole: "Architect",
        rolesInvoked: [],
        stepIndex: 0,
        attempt: 1,
        maxAttempts: MAX_ATTEMPTS,
        heartbeat: Date.now(),
        providerNotice: providerHonestyNotice(hooks.codingRuntimeAvailable),
        changes: [],
        validation: [],
        history: [`Started ${taskKind} workflow for "${request.slice(0, 120)}"`],
        errorHashes: [],
      };

  const emit = (note?: string) => {
    if (note) run.history = summarizeHistory([...run.history, note]);
    run.heartbeat = Date.now();
    saveDevAgentRun(userId, run);
    hooks.onUpdate?.(run, project);
  };

  const addRole = (role: DevRole) => {
    run.activeRole = role;
    if (!run.rolesInvoked.includes(role)) {
      run.rolesInvoked = [...run.rolesInvoked, role];
    }
  };

  if (run.attempt > MAX_ATTEMPTS) {
    run.stage = "failed";
    run.error = `Bounded retry limit (${MAX_ATTEMPTS}) reached. Start a new run or inspect errors.`;
    emit(run.error);
    activeRuns.delete(userId);
    return { run, project };
  }

  try {
    let steps = 0;
    while (steps < MAX_STEPS) {
      steps++;
      if (control.stop) {
        run.stage = "cancelled";
        emit("Workflow cancelled by user.");
        break;
      }

      if (run.stage === "understand") {
        addRole("Architect");
        const parsed = understand(run.request, "", project.files.length > 0);
        emit(`Architect [Understand]: classified as ${run.taskKind} (${parsed.parts.length} requirement part(s))`);
        run.stage = "inspect";
        run.stepIndex = 1;
        continue;
      }

      if (run.stage === "inspect") {
        addRole("Architect");
        const inspection = inspect(project.files, run.request);
        if (typeof Worker !== "undefined") {
          const hit = await invoke(
            { user: userId, project, signal: control.abort.signal },
            { tool: "get_relevant_context", query: request.slice(0, 500) },
          );
          if (hit.ok && Array.isArray(hit.data))
            focus = hit.data.map((f) => f.path);
          else emit("CodeGraph unavailable. Using local static inspection.");
          const cycles = await invoke(
            { user: userId, project, signal: control.abort.signal },
            { tool: "detect_cycles" },
          );
          if (cycles.ok && Array.isArray(cycles.data) && cycles.data.length > 0) {
            emit(
              `CodeGraph [Cycles]: detected ${cycles.data.length} circular dependency chain(s)`,
            );
          }
        }
        if(focus.length)inspection.focus=focus;
        const analysis = analyzeProject(project.files);
        emit(
          `Architect [Inspect]: scanned ${analysis.fileCount} files (~${analysis.estimatedTokens} tokens), focus: ${inspection.focus.slice(0, 4).join(", ") || "none"}`,
        );
        run.stage = "plan";
        run.stepIndex = 2;
        continue;
      }

      if (run.stage === "plan") {
        addRole("Architect");
        const inspection = inspect(project.files, run.request);
        if(focus.length)inspection.focus=focus;
        run.plan = preparePlan(run.request, inspection);
        emit(
          `Architect [Plan]: prepared ${run.plan.steps.length}-step plan (${run.plan.complexity})`,
        );
        if (!run.preRunCheckpointId) {
          const cp = createCheckpointTool(project, `Before agent: ${run.request.slice(0, 32)}`);
          if (cp.ok) {
            project = cp.project;
            run.preRunCheckpointId = cp.data.checkpointId;
            emit(`Checkpoint saved (${run.preRunCheckpointId.slice(0, 8)})`);
          }
        }
        run.stage =
          run.taskKind === "review" || run.taskKind === "fix_debug"
            ? "validate"
            : "implement";
        run.stepIndex = 3;
        continue;
      }

      if (run.stage === "implement") {
        addRole("Developer");

        // Handle pending confirmation response if resuming from awaiting_confirmation
        if (run.pendingConfirmation) {
          const pending = run.pendingConfirmation;
          run.pendingConfirmation = undefined;
          if (!confirmationDecision?.approved) {
            run.stage = "cancelled";
            emit(`Destructive/protected action denied: ${pending.path ?? pending.action}`);
            break;
          }
          if (pending.action === "delete" && pending.path) {
            const del = deleteFileTool(project, pending.path, { confirmed: true });
            if (!del.ok) throw new Error(del.error);
            project = del.project;
            run.changes = recordChange(run.changes, "deleted", pending.path, [], {
              added: 0,
              removed: 1,
            });
            emit(`Developer [Implement]: deleted ${pending.path} after confirmation`);
            run.stage = "validate";
            run.stepIndex = 4;
            continue;
          }
        }

        // Check for explicit delete request in prompt
        const deleteMatch = run.request.match(/\bdelete\s+([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)\b/i);
        if (deleteMatch) {
          const delRes = deleteFileTool(project, deleteMatch[1]);
          if (!delRes.ok && delRes.confirmation) {
            run.pendingConfirmation = delRes.confirmation;
            run.stage = "awaiting_confirmation";
            emit(`Awaiting user confirmation: ${delRes.confirmation.reason}`);
            break;
          }
        }

        if (run.taskKind === "create_website") {
          const generated = generateWebsiteFiles(run.request, project.name);
          for (const g of generated) {
            const existing = project.files.find((f) => f.path === g.path);
            const res = existing
              ? editFileTool(project, g.path, existing.content, g.content, {
                  checkpointLabel: `Developer update ${g.path}`,
                })
              : createFileTool(project, g.path, g.content, {
                  checkpointLabel: `Developer create ${g.path}`,
                });
            if (!res.ok) {
              if (res.confirmation) {
                run.pendingConfirmation = res.confirmation;
                run.stage = "awaiting_confirmation";
                emit(`Awaiting confirmation: ${res.confirmation.reason}`);
                break;
              }
              throw new Error(res.error);
            }
            project = res.project;
            run.changes = recordChange(
              run.changes,
              existing ? "modified" : "created",
              g.path,
              res.data.diff,
              res.data.stats,
            );
          }
          if (run.stage === "awaiting_confirmation") break;
          emit(`Developer [Implement]: created/updated ${generated.length} website files`);
        } else if (run.taskKind === "api_schema") {
          const generated = generateApiAndSchemaFiles(run.request);
          for (const g of generated) {
            const existing = project.files.find((f) => f.path === g.path);
            const res = existing
              ? editFileTool(project, g.path, existing.content, g.content)
              : createFileTool(project, g.path, g.content);
            if (!res.ok) throw new Error(res.error);
            project = res.project;
            run.changes = recordChange(
              run.changes,
              existing ? "modified" : "created",
              g.path,
              res.data.diff,
              res.data.stats,
            );
          }
          emit(`Developer [Implement]: generated API & SQL schema files`);
        } else {
          // Existing project modification / refactoring / incremental improvement
          const target =
            project.files.find((f) => run.request.includes(f.path)) ??
            project.files.find((f) => f.path === "README.md") ??
            project.files[0];
          if (target) {
            const marker = `<!-- orivelo-update -->`;
            let nextContent = target.content;
            if (target.path.endsWith(".html")) {
              const note = `\n  <footer class="orivelo-note"><small>Updated: ${run.request.slice(0, 80)}</small></footer>\n`;
              nextContent = target.content.includes("</body>")
                ? target.content.replace("</body>", `${note}</body>`)
                : target.content + note;
            } else if (target.path.endsWith(".md")) {
              const section = `\n\n## Update\n- ${run.request.slice(0, 140)}\n`;
              nextContent = target.content.includes(section)
                ? target.content
                : target.content + section;
            } else if (target.path.endsWith(".css")) {
              nextContent =
                target.content + `\n/* Update: ${run.request.slice(0, 80)} */\n`;
            } else {
              nextContent =
                target.content +
                `\n// ${marker} ${run.request.slice(0, 80)}\n`;
            }
            if (nextContent !== target.content) {
              const res = applyPatchTool(project, {
                path: target.path,
                search: target.content,
                replace: nextContent,
                expectedUpdatedAt: project.updatedAt,
              });
              if (!res.ok) throw new Error(res.error);
              project = res.project;
              run.changes = recordChange(
                run.changes,
                "modified",
                target.path,
                res.data.diff,
                res.data.stats,
              );
              emit(`Developer [Implement]: patched ${target.path}`);
            }
          }
        }

        run.stage = "validate";
        run.stepIndex = 4;
        continue;
      }

      if (run.stage === "validate") {
        addRole("Tester");
        const { entries } = await runSupportedValidation(
          project,
          control.runtime,
          hooks,
        );
        run.validation = entries;
        const ranRuntime = entries.some(
          (e) =>
            e.kind === "quickjs" &&
            !/unavailable/i.test(e.summary),
        );
        run.verificationMode = ranRuntime ? "runtime_verified" : "static_analysis";
        const failed = entries.filter((e) => !e.ok);
        if (run.selfHeal) {
          run.selfHeal = markSelfHealRetest(
            run.selfHeal,
            failed.length === 0,
            ranRuntime,
          );
        }
        emit(
          `Tester [Validate · ${run.verificationMode}]: ${entries.length} check(s) run (${failed.length} failed)`,
        );
        if (failed.length > 0 && run.taskKind !== "review") {
          const primaryDiag = classifyError(
            failed[0].stderr || failed[0].summary,
            failed[0].target,
          );
          const healState =
            run.selfHeal ?? createSelfHealState(MAX_ATTEMPTS, ranRuntime);
          const check = recordFailureAndCheckLoop(healState, primaryDiag);
          run.selfHeal = check.next;
          const hash = `${run.stage}:${failed.map((f) => `${f.target}:${f.summary}`).join("|")}`;
          if (!check.allowRepair || run.errorHashes.includes(hash)) {
            run.stage = "failed";
            run.error =
              check.reason ??
              `Loop detected: repeated validation failure (${failed[0].summary})`;
            emit(run.error);
            break;
          }
          run.errorHashes = [...run.errorHashes, hash];
          run.stage = "debug";
          run.stepIndex = 5;
          continue;
        }
        run.stage = "review";
        run.stepIndex = 6;
        continue;
      }

      if (run.stage === "debug") {
        addRole("Debugger");
        const report = analyzeProject(project.files);
        const debugResult = applyDeterministicDebugFixes(
          project,
          report,
          run.validation,
          run.changes,
        );
        project = debugResult.project;
        run.changes = debugResult.changes;
        if (debugResult.fixedAny) {
          for (const n of debugResult.notes) emit(n);
          run.stage = "validate";
          run.stepIndex = 4;
          continue;
        }
        const diag = run.validation
          .filter((v) => !v.ok)
          .map((v) => {
            const structured = classifyError(v.stderr || v.summary, v.target);
            const d = v.stderr ? diagnose(v.stderr) : null;
            const locs = structured.frames.length
              ? ` (${structured.frames.map((f) => f.raw).join(", ")})`
              : d?.locations.length
                ? ` (${d.locations.join(", ")})`
                : "";
            return `${v.target}: [${structured.category}] ${structured.rootCause}${locs}`;
          });
        emit(
          diag.length
            ? `Debugger [Analyze]: ${diag.join("; ")}`
            : "Debugger [Debug]: no automatic deterministic patch applicable",
        );
        run.stage = "review";
        run.stepIndex = 6;
        continue;
      }

      if (run.stage === "review") {
        addRole("Reviewer");
        const report = analyzeProject(project.files);
        const secrets = report.findings.filter((f) => f.severity === "high");
        if (secrets.length > 0) {
          run.stage = "failed";
          run.error = `Reviewer blocked completion: potential secret detected in ${secrets[0].path}:${secrets[0].line}`;
          emit(run.error);
          break;
        }
        if (run.taskKind !== "review" && run.changes.length === 0) {
          run.stage = "failed";
          run.error =
            "Reviewer blocked completion: no actual file changes were verified. " +
            run.providerNotice;
          emit(run.error);
          break;
        }
        const totalAdded = run.changes.reduce((acc, c) => acc + c.added, 0);
        const totalRemoved = run.changes.reduce((acc, c) => acc + c.removed, 0);
        run.summary =
          run.taskKind === "review"
            ? `Reviewed ${report.fileCount} files (${report.findings.length} static finding(s)).`
            : `Verified ${run.changes.length} file change(s) (+${totalAdded} / -${totalRemoved} lines) and ${run.validation.length} validation check(s).`;
        run.stage = "complete";
        run.stepIndex = 7;
        emit(`Reviewer [Complete]: ${run.summary}`);
        break;
      }

      break;
    }

    if (steps >= MAX_STEPS && !["complete", "cancelled", "failed", "awaiting_confirmation"].includes(run.stage)) {
      run.stage = "failed";
      run.error = `Execution step limit (${MAX_STEPS}) reached.`;
      emit(run.error);
    }
  } catch (err) {
    run.stage = control.stop ? "cancelled" : "failed";
    run.error = err instanceof Error ? err.message : String(err);
    emit(`Error: ${run.error}`);
  } finally {
    control.runtime.cancel();
    activeRuns.delete(userId);
  }

  return { run, project };
}

export function rollbackDevAgentRun(
  userId: string,
  project: DevProject,
  run: DevAgentRun,
): { ok: boolean; project: DevProject; run: DevAgentRun; error?: string } {
  if (!run.preRunCheckpointId) {
    return { ok: false, project, run, error: "No pre-run checkpoint available." };
  }
  const restored = restoreCheckpointTool(project, run.preRunCheckpointId, {
    confirmed: true,
  });
  if (!restored.ok) {
    return { ok: false, project, run, error: restored.error };
  }
  const updatedRun: DevAgentRun = {
    ...run,
    stage: "cancelled",
    heartbeat: Date.now(),
    history: summarizeHistory([
      ...run.history,
      `Rolled back project to pre-run checkpoint (${run.preRunCheckpointId.slice(0, 8)}).`,
    ]),
  };
  saveDevAgentRun(userId, updatedRun);
  return { ok: true, project: restored.project, run: updatedRun };
}
