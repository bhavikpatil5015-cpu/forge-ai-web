/**
 * Orivelo AI — Chat → Route Engine → Agent → IDE → Daytona Execution Pipeline
 *
 * Orchestrates end-to-end application building, modification, debugging,
 * testing, IDE file synchronization, and live Daytona previews directly in Chat.
 */

import {
  isValidDaytonaPreviewUrl,
  type BuildArtifact,
  type BuildReport,
  type ChatArtifact,
  type ExecutionTimelineStep,
  type PreviewArtifact,
  type SourceFilesArtifact,
  type TerminalArtifact,
  type TerminalLogEntry,
  type TestReport,
  type TestsArtifact,
} from "./artifacts.ts";
import { DAYTONA_TOOL_NAMES, type DaytonaToolName } from "./daytona-actions.ts";
import { loadProjects } from "./dev-workspace.ts";
import {
  isDestructiveCommand,
  syncCloudFilesToLocalProject,
} from "./ide/sync-bridge.ts";
import {
  classifyError,
  createSelfHealState,
  recordFailureAndCheckLoop,
  markSelfHealRetest,
} from "./engine/self-heal.ts";

interface ToolCallMsg {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface AgentTurnMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface DaytonaChatProgress {
  stage: string;
  steps: string[];
  timeline: ExecutionTimelineStep[];
  logs: TerminalLogEntry[];
  previewUrl?: string | null;
  projectId: string;
}

export interface RunDaytonaChatAgentOptions {
  userId: string;
  conversationId: string;
  sessionId: string;
  projectId?: string;
  prompt: string;
  signal: AbortSignal;
  model?: string;
  maxIterations?: number;
  maxErrorRetries?: number;
  onProgress: (progress: DaytonaChatProgress) => void;
  onApprovalRequired?: (request: {
    tool: string;
    detail: string;
  }) => Promise<boolean>;
  fetchImpl?: typeof fetch;
}

export interface RunDaytonaChatAgentResult {
  text: string;
  projectId: string;
  previewUrl: string | null;
  modelUsed: string | null;
  artifacts: ChatArtifact[];
  timeline: ExecutionTimelineStep[];
  commandsExecuted: number;
  changedFiles: string[];
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function makeProjectIdForConversation(conversationId: string): string {
  const safe = conversationId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return `proj_${safe || Date.now().toString(36)}`;
}

function isBuildCmd(cmd: string): boolean {
  return /\b(npm|pnpm|yarn)\s+(run\s+)?build\b|\bvite\s+build\b|\bnext\s+build\b|\btsc\b|\bnode\s+--check\b/i.test(
    cmd,
  );
}

function isTestCmd(cmd: string): boolean {
  return /\b(npm|pnpm|yarn)\s+(run\s+)?test\b|\bvitest\b|\bjest\b|\bpytest\b|\bnode\s+--test\b/i.test(
    cmd,
  );
}

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function callCloudRuntime(
  fetchFn: typeof fetch,
  userId: string,
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; error?: string }> {
  const res = await fetchFn("/api/cloud/runtime", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "x-forge-user": userId,
    },
    body: JSON.stringify(payload),
    signal,
  });

  const rawText = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    const obj = JSON.parse(rawText);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      parsed = obj as Record<string, unknown>;
    }
  } catch {
    return {
      ok: false,
      status: res.status,
      data: {},
      error: `Cloud runtime error (HTTP ${res.status}).`,
    };
  }

  if (!res.ok || parsed.ok === false) {
    const errMsg =
      typeof parsed.error === "string"
        ? parsed.error
        : `Cloud runtime error (HTTP ${res.status}).`;
    return { ok: false, status: res.status, data: parsed, error: errMsg };
  }

  return { ok: true, status: res.status, data: parsed };
}

export async function runDaytonaChatAgent(
  options: RunDaytonaChatAgentOptions,
): Promise<RunDaytonaChatAgentResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const projectId =
    options.projectId?.trim() || makeProjectIdForConversation(options.conversationId);
  const maxIter = Math.min(16, Math.max(6, options.maxIterations ?? 14));
  const maxErrorRetries = Math.min(4, Math.max(1, options.maxErrorRetries ?? 3));

  const timeline: ExecutionTimelineStep[] = [
    { id: "analyze", label: "Analyzing prompt & plan", status: "running", startedAt: Date.now() },
    { id: "workspace", label: "Starting Daytona sandbox", status: "pending" },
    { id: "files", label: "Creating & syncing IDE files", status: "pending" },
    { id: "deps", label: "Installing dependencies", status: "pending" },
    { id: "build", label: "Verifying & building", status: "pending" },
    { id: "tests", label: "Running tests", status: "pending" },
    { id: "fix", label: "Fixing errors", status: "skipped" },
    { id: "preview", label: "Starting live preview", status: "pending" },
  ];

  const steps: string[] = [];
  const logEntries: TerminalLogEntry[] = [];
  const fileContents = new Map<string, string>();
  const changedFiles = new Set<string>();
  const repeatedFailures = new Map<string, number>();
  const selfHeal = createSelfHealState(maxErrorRetries);

  let workspaceRoot = "/home/daytona/workspace";
  let previewUrl: string | null = null;
  let previewPort: number | null = null;
  let lastModelUsed: string | null = null;
  let lastText = "";
  let lastActionErrors: string[] = [];

  let hasPackageJson = false;
  let depsInstalled = false;
  let buildSucceeded = false;
  let buildReport: BuildReport | null = null;
  let testReport: TestReport | null = null;
  let previewReady = false;
  let commandsExecuted = 0;
  let errorRetriesUsed = 0;
  let continuationNudges = 0;

  const setStep = (
    id: string,
    status: ExecutionTimelineStep["status"],
    detail?: string,
  ) => {
    const step = timeline.find((s) => s.id === id);
    if (!step) return;
    if (status === "running" && !step.startedAt) step.startedAt = Date.now();
    if ((status === "done" || status === "failed") && step.startedAt) {
      step.durationMs = Date.now() - step.startedAt;
    }
    step.status = status;
    if (detail !== undefined) step.detail = detail;
  };

  const emit = (stage: string) => {
    steps.push(stage);
    options.onProgress({
      stage,
      steps: steps.slice(-16),
      timeline: timeline.map((s) => ({ ...s })),
      logs: logEntries.slice(-40),
      previewUrl,
      projectId,
    });
  };

  emit("Analyzing request");
  setStep("analyze", "done");
  setStep("workspace", "running");
  emit("Provisioning Daytona sandbox");

  // 1. Provision / resume Daytona sandbox first — fail loudly if unavailable.
  const ensureRes = await callCloudRuntime(
    fetchFn,
    options.userId,
    { action: "ensure", projectId },
    options.signal,
  );
  if (!ensureRes.ok) {
    setStep("workspace", "failed", ensureRes.error ?? "Daytona unavailable");
    emit("Daytona sandbox unavailable");
    throw new Error(
      ensureRes.error ||
        "Daytona cloud runtime is unavailable. Verify DAYTONA_API_KEY in server configuration.",
    );
  }
  if (typeof ensureRes.data.workspaceRoot === "string" && ensureRes.data.workspaceRoot.startsWith("/")) {
    workspaceRoot = ensureRes.data.workspaceRoot;
  }
  setStep(
    "workspace",
    "done",
    typeof ensureRes.data.sandboxId === "string"
      ? `Sandbox ${ensureRes.data.sandboxId.slice(0, 10)}`
      : "Ready",
  );
  emit("Daytona sandbox ready");

  // 2. Load any existing IDE files for follow-up modifications.
  let existingContextNote = "";
  if (typeof localStorage !== "undefined") {
    try {
      const existingProj = loadProjects(`forge:dev-projects:${options.userId}`).find(
        (p) => p.id === projectId,
      );
      if (existingProj && existingProj.files.length > 0) {
        for (const f of existingProj.files) {
          fileContents.set(f.path, f.content);
          if (f.path === "package.json") hasPackageJson = true;
        }
        await callCloudRuntime(
          fetchFn,
          options.userId,
          {
            action: "sync_files",
            projectId,
            files: existingProj.files.map((f) => ({ path: f.path, content: f.content })),
          },
          options.signal,
        ).catch(() => {});
        existingContextNote = `\nExisting project files in ${projectId}: ${existingProj.files.map((f) => f.path).join(", ")}. Modify existing files when making follow-up changes.`;
      }
    } catch {
      // Ignore storage read issues.
    }
  }

  const messages: AgentTurnMessage[] = [
    {
      role: "user",
      content: `${options.prompt}${existingContextNote}`,
    },
  ];

  const getMissingPhases = (): string[] => {
    const missing: string[] = [];
    if (changedFiles.size === 0) missing.push("write_file (create or update project files)");
    if (hasPackageJson && !depsInstalled) missing.push("install_deps");
    if (hasPackageJson && !buildSucceeded) missing.push('exec ("npm run build")');
    if (commandsExecuted === 0) missing.push("exec (verify JS/project files)");
    if (!previewReady) missing.push("start_dev_server (start preview on port 3000 or 5173)");
    return missing;
  };

  for (let iter = 0; iter < maxIter; iter++) {
    options.signal.throwIfAborted();
    emit(iter === 0 ? "Planning implementation" : `Agent step ${iter + 1}`);

    const turnRes = await fetchFn("/api/runtime", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forge-user": options.userId,
      },
      body: JSON.stringify({
        action: "sandbox_model_turn",
        runtimeTarget: "daytona",
        sessionId: options.sessionId,
        prompt: options.prompt,
        messages,
        timezone:
          typeof Intl !== "undefined"
            ? Intl.DateTimeFormat().resolvedOptions().timeZone
            : undefined,
        ...(options.model ? { model: options.model } : {}),
      }),
      signal: options.signal,
    });

    if (!turnRes.ok) {
      let errMsg = `Model runtime returned HTTP ${turnRes.status}.`;
      try {
        const body = (await turnRes.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Keep HTTP error status.
      }
      throw new Error(errMsg);
    }

    const turn = (await turnRes.json()) as {
      ok: boolean;
      modelUsed?: string;
      text?: string;
      toolCalls?: ToolCallMsg[];
      actionErrors?: string[];
    };
    if (turn.modelUsed) lastModelUsed = turn.modelUsed;
    if (turn.text?.trim()) lastText = turn.text.trim();

    const toolCalls = Array.isArray(turn.toolCalls) ? turn.toolCalls : [];
    const actionErrors = Array.isArray(turn.actionErrors) ? turn.actionErrors : [];
    if (actionErrors.length > 0) lastActionErrors = actionErrors;

    if (!toolCalls.length && actionErrors.length > 0 && iter < maxIter - 1) {
      messages.push({ role: "assistant", content: turn.text ?? "" });
      messages.push({
        role: "user",
        content: `Invalid <orivelo_action> block(s): ${actionErrors.join("; ")}. Re-emit valid JSON matching the Daytona tool schema.`,
      });
      continue;
    }

    if (!toolCalls.length) {
      const missing = getMissingPhases();
      if (missing.length > 0 && continuationNudges < 3 && iter < maxIter - 1) {
        continuationNudges += 1;
        messages.push({ role: "assistant", content: turn.text ?? "" });
        messages.push({
          role: "user",
          content: `Do not stop yet. Complete these remaining steps using <orivelo_action>: ${missing.join(", ")}.`,
        });
        continue;
      }
      break;
    }

    messages.push({ role: "assistant", content: turn.text ?? "" });

    const toolResults: string[] = [];
    for (const call of toolCalls) {
      options.signal.throwIfAborted();
      const toolName = call.function?.name as DaytonaToolName;
      if (!DAYTONA_TOOL_NAMES.includes(toolName)) {
        toolResults.push(`ERROR (${call.function?.name}): Unsupported Daytona tool.`);
        continue;
      }

      let parsedInput: Record<string, unknown> = {};
      try {
        parsedInput = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
      } catch (err) {
        toolResults.push(
          `ERROR (${toolName}): Invalid JSON arguments (${err instanceof Error ? err.message : "parse error"}).`,
        );
        continue;
      }

      if (
        toolName === "delete_file" ||
        (toolName === "exec" && isDestructiveCommand(String(parsedInput.command ?? "")))
      ) {
        const detail =
          toolName === "delete_file"
            ? `Delete file "${String(parsedInput.path ?? "")}"`
            : `Run command "${String(parsedInput.command ?? "")}"`;
        const approved = options.onApprovalRequired
          ? await options.onApprovalRequired({ tool: toolName, detail })
          : false;
        if (!approved) {
          toolResults.push(`[${toolName}] CANCELLED: User denied approval for ${detail}.`);
          continue;
        }
      }

      if (toolName === "write_file") {
        setStep("files", "running");
        const path = String(parsedInput.path ?? "");
        const content = String(parsedInput.content ?? "");
        emit(`Writing ${path}`);
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          { action: "write_file", projectId, path, content },
          options.signal,
        );
        if (res.ok) {
          changedFiles.add(path);
          fileContents.set(path, content);
          if (path === "package.json") hasPackageJson = true;
          syncCloudFilesToLocalProject(
            options.userId,
            projectId,
            options.prompt.slice(0, 48) || "Orivelo Project",
            [{ path, content }],
          );
          setStep("files", "done", `${changedFiles.size} file(s) synced`);
          toolResults.push(`[write_file] OK ${path} (${content.length} bytes)`);
        } else {
          const conciseErr = (res.error ?? "Write failed").slice(0, 180);
          const sig = `write_file:${path}:${conciseErr.replace(/\d+/g, "#")}`;
          const count = (repeatedFailures.get(sig) ?? 0) + 1;
          repeatedFailures.set(sig, count);
          setStep("files", "failed", conciseErr);
          toolResults.push(`[write_file] ERROR: ${conciseErr}`);
          if (count >= 2) {
            throw new Error(`Stopped repeated failed write_file for "${path}": ${conciseErr}`);
          }
        }
      } else if (toolName === "patch_file") {
        setStep("files", "running");
        const path = String(parsedInput.path ?? "");
        const before = String(parsedInput.before ?? "");
        const after = String(parsedInput.after ?? "");
        emit(`Patching ${path}`);
        let current = fileContents.get(path);
        if (current === undefined) {
          const readRes = await callCloudRuntime(
            fetchFn,
            options.userId,
            { action: "read_file", projectId, path },
            options.signal,
          );
          if (readRes.ok && typeof readRes.data.content === "string") {
            current = readRes.data.content;
          }
        }
        if (current === undefined) {
          toolResults.push(`[patch_file] ERROR: File ${path} not found.`);
          continue;
        }
        const idx = current.indexOf(before);
        if (idx < 0) {
          toolResults.push(`[patch_file] ERROR: Target snippet not found in ${path}.`);
          continue;
        }
        const updated = current.slice(0, idx) + after + current.slice(idx + before.length);
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          { action: "write_file", projectId, path, content: updated },
          options.signal,
        );
        if (res.ok) {
          changedFiles.add(path);
          fileContents.set(path, updated);
          syncCloudFilesToLocalProject(
            options.userId,
            projectId,
            options.prompt.slice(0, 48) || "Orivelo Project",
            [{ path, content: updated }],
          );
          setStep("files", "done", `${changedFiles.size} file(s) synced`);
          toolResults.push(`[patch_file] OK ${path}`);
        } else {
          toolResults.push(`[patch_file] ERROR: ${res.error}`);
        }
      } else if (toolName === "delete_file") {
        const path = String(parsedInput.path ?? "");
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          { action: "delete_file", projectId, path },
          options.signal,
        );
        if (res.ok) {
          fileContents.delete(path);
          changedFiles.add(path);
          toolResults.push(`[delete_file] OK ${path}`);
        } else {
          toolResults.push(`[delete_file] ERROR: ${res.error}`);
        }
      } else if (toolName === "read_file") {
        const path = String(parsedInput.path ?? "");
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          { action: "read_file", projectId, path },
          options.signal,
        );
        if (res.ok && typeof res.data.content === "string") {
          fileContents.set(path, res.data.content);
          toolResults.push(`[read_file] OK ${path}:\n${res.data.content.slice(0, 3000)}`);
        } else {
          toolResults.push(`[read_file] ERROR: ${res.error}`);
        }
      } else if (toolName === "list_files") {
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          { action: "list_files", projectId, path: parsedInput.path },
          options.signal,
        );
        toolResults.push(
          res.ok
            ? `[list_files] OK ${JSON.stringify(res.data.files ?? []).slice(0, 2000)}`
            : `[list_files] ERROR: ${res.error}`,
        );
      } else if (toolName === "install_deps") {
        setStep("deps", "running");
        emit("Installing dependencies");
        commandsExecuted += 1;
        const pkg = fileContents.get("package.json") ?? parsedInput.packageJsonContent;
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          {
            action: "install_deps",
            projectId,
            ...(typeof pkg === "string" ? { packageJsonContent: pkg } : {}),
          },
          options.signal,
        );
        const execResult = res.data.result as { exitCode?: number; stdout?: string; stderr?: string; durationMs?: number } | undefined;
        if (execResult) {
          logEntries.push({
            id: makeId("log"),
            command: String(res.data.command ?? "install"),
            cwd: workspaceRoot,
            stdout: String(execResult.stdout ?? ""),
            stderr: String(execResult.stderr ?? ""),
            exitCode: typeof execResult.exitCode === "number" ? execResult.exitCode : res.ok ? 0 : 1,
            durationMs: Number(execResult.durationMs ?? 0),
            timestamp: Date.now(),
          });
        }
        if (res.ok && (res.data.skipped || execResult?.exitCode === 0)) {
          depsInstalled = true;
          setStep("deps", "done", res.data.skipped ? "Not needed" : "Installed");
          toolResults.push(`[install_deps] OK`);
        } else {
          errorRetriesUsed += 1;
          setStep("deps", "failed", res.error ?? "Install failed");
          toolResults.push(`[install_deps] ERROR: ${res.error ?? execResult?.stderr ?? "Failed"}`);
        }
      } else if (toolName === "run_tests") {
        setStep("tests", "running");
        emit("Running tests");
        commandsExecuted += 1;
        const pkg = fileContents.get("package.json") ?? parsedInput.packageJsonContent;
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          {
            action: "run_tests",
            projectId,
            ...(typeof pkg === "string" ? { packageJsonContent: pkg } : {}),
          },
          options.signal,
        );
        const execResult = res.data.result as { exitCode?: number; stdout?: string; stderr?: string; durationMs?: number } | undefined;
        const exitCode = typeof execResult?.exitCode === "number" ? execResult.exitCode : res.ok ? 0 : 1;
        const entry: TerminalLogEntry = {
          id: makeId("log"),
          command: String(res.data.command ?? "test"),
          cwd: "/home/daytona/workspace",
          stdout: String(execResult?.stdout ?? ""),
          stderr: String(execResult?.stderr ?? ""),
          exitCode,
          durationMs: Number(execResult?.durationMs ?? 0),
          timestamp: Date.now(),
        };
        logEntries.push(entry);
        testReport = {
          command: entry.command,
          success: exitCode === 0,
          exitCode,
          stdout: entry.stdout,
          stderr: entry.stderr,
          durationMs: entry.durationMs,
          timestamp: entry.timestamp,
        };
        setStep("tests", exitCode === 0 ? "done" : "failed", `Exit ${exitCode}`);
        if (exitCode !== 0) errorRetriesUsed += 1;
        toolResults.push(
          `[run_tests] exit=${exitCode} stdout=${entry.stdout.slice(0, 1200)} stderr=${entry.stderr.slice(0, 1200)}`,
        );
      } else if (toolName === "exec") {
        const command = String(parsedInput.command ?? "");
        emit(`Running ${command.slice(0, 60)}`);
        commandsExecuted += 1;
        const res = await callCloudRuntime(
          fetchFn,
          options.userId,
          {
            action: "exec",
            projectId,
            command,
            ...(typeof parsedInput.cwd === "string" ? { cwd: parsedInput.cwd } : {}),
          },
          options.signal,
        );
        const execResult = res.data.result as { exitCode?: number; stdout?: string; stderr?: string; durationMs?: number } | undefined;
        const exitCode = typeof execResult?.exitCode === "number" ? execResult.exitCode : res.ok ? 0 : 1;
        const entry: TerminalLogEntry = {
          id: makeId("log"),
          command,
          cwd: String(parsedInput.cwd ?? workspaceRoot),
          stdout: String(execResult?.stdout ?? ""),
          stderr: String(execResult?.stderr ?? res.error ?? ""),
          exitCode,
          durationMs: Number(execResult?.durationMs ?? 0),
          timestamp: Date.now(),
        };
        logEntries.push(entry);

        if (isBuildCmd(command)) {
          buildReport = {
            command,
            success: exitCode === 0,
            exitCode,
            stdout: entry.stdout,
            stderr: entry.stderr,
            durationMs: entry.durationMs,
            timestamp: entry.timestamp,
          };
          if (exitCode === 0) {
            buildSucceeded = true;
            setStep("build", "done", `Exit 0 · ${entry.durationMs}ms`);
            if (timeline.find((s) => s.id === "fix")?.status === "running") {
              markSelfHealRetest(selfHeal, true, true);
              setStep("fix", "done", "Resolved");
            }
          } else {
            errorRetriesUsed += 1;
            const classified = classifyError(`${entry.stderr}\n${entry.stdout}`);
            recordFailureAndCheckLoop(selfHeal, classified);
            setStep("build", "failed", `Exit ${exitCode}`);
            setStep("fix", "running", classified.category);
          }
        } else if (isTestCmd(command)) {
          testReport = {
            command,
            success: exitCode === 0,
            exitCode,
            stdout: entry.stdout,
            stderr: entry.stderr,
            durationMs: entry.durationMs,
            timestamp: entry.timestamp,
          };
          setStep("tests", exitCode === 0 ? "done" : "failed", `Exit ${exitCode}`);
          if (exitCode !== 0) errorRetriesUsed += 1;
        } else if (exitCode !== 0) {
          errorRetriesUsed += 1;
        }

        toolResults.push(
          `[exec] exit=${exitCode} stdout=${entry.stdout.slice(0, 1200)} stderr=${entry.stderr.slice(0, 1200)}`,
        );
      } else if (toolName === "start_dev_server" || toolName === "preview_url") {
        setStep("preview", "running");
        const port = typeof parsedInput.port === "number" ? parsedInput.port : 3000;
        if (toolName === "start_dev_server") {
          const srvCmd =
            typeof parsedInput.command === "string" && parsedInput.command.trim()
              ? parsedInput.command.trim()
              : hasPackageJson
                ? `npm run dev -- --host 0.0.0.0 --port ${port}`
                : `python3 -m http.server ${port}`;
          emit(`Starting dev server on port ${port}`);
          commandsExecuted += 1;
          await callCloudRuntime(
            fetchFn,
            options.userId,
            {
              action: "exec",
              projectId,
              command: `nohup bash -lc ${shellSingleQuote(srvCmd)} > /tmp/orivelo-preview.log 2>&1 &`,
            },
            options.signal,
          );
          await new Promise((r) => setTimeout(r, 1500));
        }

        const prevRes = await callCloudRuntime(
          fetchFn,
          options.userId,
          { action: "preview_url", projectId, port },
          options.signal,
        );
        const prevObj = prevRes.data.preview as { url?: string; port?: number } | undefined;
        const url = prevObj?.url ?? null;
        if (prevRes.ok && isValidDaytonaPreviewUrl(url)) {
          previewUrl = url;
          previewPort = prevObj?.port ?? port;
          previewReady = true;
          setStep("preview", "done", `Port ${previewPort}`);
          emit("Live preview ready");
          toolResults.push(`[${toolName}] OK previewUrl=${previewUrl}`);
        } else {
          errorRetriesUsed += 1;
          setStep("preview", "failed", prevRes.error ?? "Preview unavailable");
          toolResults.push(`[${toolName}] ERROR: ${prevRes.error ?? "Preview URL unavailable"}`);
        }
      }

      if (errorRetriesUsed > maxErrorRetries) {
        throw new Error(
          `Execution stopped after ${maxErrorRetries} recovery attempts. Review the terminal logs above for the failing command.`,
        );
      }
    }

    if (toolResults.length > 0) {
      messages.push({
        role: "user",
        content: `[TOOL_RESULTS]\n${toolResults.join("\n")}\n[/TOOL_RESULTS]\nContinue with the next required step, fix any errors, or summarize once verification and live preview are ready.`,
      });
    }
  }

  if (changedFiles.size === 0) {
    const errDetail = lastActionErrors.length
      ? ` Action validation error(s): ${lastActionErrors.join("; ")}`
      : "";
    throw new Error(
      lastText
        ? `The Agent did not create any project files: ${lastText.slice(0, 240)}${errDetail}`
        : `No project files were created inside Daytona.${errDetail}`,
    );
  }
  if (commandsExecuted === 0) {
    throw new Error(
      "Files were created, but no build or verification commands were executed in Daytona. Refusing to report success.",
    );
  }
  if (hasPackageJson && !buildSucceeded) {
    throw new Error(
      buildReport
        ? `Build failed (exit ${buildReport.exitCode ?? "?"}). Error: ${(buildReport.stderr || buildReport.stdout).slice(0, 300)}`
        : "Project has package.json, but `npm run build` did not pass with exit code 0.",
    );
  }

  // If a static HTML project was built and preview wasn't started explicitly, start it once.
  if (!previewReady && fileContents.has("index.html")) {
    setStep("preview", "running");
    emit("Starting static HTTP preview");
    const port = 3000;
    await callCloudRuntime(
      fetchFn,
      options.userId,
      {
        action: "exec",
        projectId,
        command: `nohup python3 -m http.server ${port} > /tmp/orivelo-preview.log 2>&1 &`,
      },
      options.signal,
    ).catch(() => {});
    await new Promise((r) => setTimeout(r, 1200));
    const prevRes = await callCloudRuntime(
      fetchFn,
      options.userId,
      { action: "preview_url", projectId, port },
      options.signal,
    ).catch(() => ({ ok: false, data: {} as Record<string, unknown>, status: 502, error: "Preview failed" }));
    const prevObj = prevRes.data.preview as { url?: string; port?: number } | undefined;
    if (prevRes.ok && isValidDaytonaPreviewUrl(prevObj?.url)) {
      previewUrl = prevObj!.url!;
      previewPort = prevObj?.port ?? port;
      previewReady = true;
      setStep("preview", "done", `Port ${previewPort}`);
    } else {
      setStep("preview", "failed", "Preview unavailable");
    }
  }

  const testStep = timeline.find((s) => s.id === "tests");
  if (testStep && testStep.status === "pending") {
    setStep("tests", "skipped", "No test suite executed");
  }

  const now = Date.now();
  const artifacts: ChatArtifact[] = [];

  const previewArtifact: PreviewArtifact = {
    id: makeId("art_prev"),
    kind: "preview",
    conversationId: options.conversationId,
    projectId,
    title: "Live Application Preview",
    previewUrl: previewReady && previewUrl ? previewUrl : null,
    port: previewPort,
    status: previewReady && previewUrl ? "running" : "stopped",
    error: !previewReady ? "Development server preview did not respond." : undefined,
    createdAt: now,
    updatedAt: now,
  };
  artifacts.push(previewArtifact);

  const filesArr = Array.from(fileContents.entries()).map(([path, content]) => ({
    path,
    content: content.slice(0, 65_536),
    size: content.length,
  }));
  const filesArtifact: SourceFilesArtifact = {
    id: makeId("art_files"),
    kind: "files",
    conversationId: options.conversationId,
    projectId,
    title: `Project Files (${filesArr.length})`,
    files: filesArr.slice(0, 80),
    totalFiles: filesArr.length,
    createdAt: now,
    updatedAt: now,
  };
  artifacts.push(filesArtifact);

  const terminalArtifact: TerminalArtifact = {
    id: makeId("art_term"),
    kind: "terminal",
    conversationId: options.conversationId,
    projectId,
    title: `Terminal Output (${logEntries.length} command${logEntries.length === 1 ? "" : "s"})`,
    entries: logEntries.slice(-50),
    createdAt: now,
    updatedAt: now,
  };
  artifacts.push(terminalArtifact);

  if (buildReport) {
    const buildArtifact: BuildArtifact = {
      id: makeId("art_build"),
      kind: "build",
      conversationId: options.conversationId,
      projectId,
      title: buildReport.success ? "Build Passed" : "Build Failed",
      report: buildReport,
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(buildArtifact);
  }

  if (testReport) {
    const testsArtifact: TestsArtifact = {
      id: makeId("art_tests"),
      kind: "tests",
      conversationId: options.conversationId,
      projectId,
      title: testReport.success ? "Tests Passed" : "Tests Failed",
      report: testReport,
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(testsArtifact);
  }

  const finalSummary =
    lastText ||
    (previewReady
      ? `Created ${changedFiles.size} file(s) in Daytona & synced to Orivelo IDE. Live preview is ready below.`
      : `Created ${changedFiles.size} file(s) and executed ${commandsExecuted} command(s) in Daytona.`);

  return {
    text: finalSummary,
    projectId,
    previewUrl,
    modelUsed: lastModelUsed,
    artifacts,
    timeline,
    commandsExecuted,
    changedFiles: Array.from(changedFiles),
  };
}

export async function stopDaytonaPreview(
  userId: string,
  projectId: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await callCloudRuntime(
    fetch,
    userId,
    { action: "stop", projectId },
    new AbortController().signal,
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "Failed to stop sandbox." };
}

export async function restoreDaytonaPreview(
  userId: string,
  projectId: string,
  port = 3000,
): Promise<{ ok: boolean; previewUrl?: string; error?: string }> {
  const sig = new AbortController().signal;
  const start = await callCloudRuntime(
    fetch,
    userId,
    { action: "start", projectId },
    sig,
  );
  if (!start.ok) {
    return { ok: false, error: start.error ?? "Unable to start Daytona sandbox." };
  }
  const prev = await callCloudRuntime(
    fetch,
    userId,
    { action: "preview_url", projectId, port },
    sig,
  );
  const prevObj = prev.data.preview as { url?: string } | undefined;
  if (!prev.ok || !isValidDaytonaPreviewUrl(prevObj?.url)) {
    return {
      ok: false,
      error: prev.error ?? "Sandbox started, but preview URL is not ready.",
    };
  }
  return { ok: true, previewUrl: prevObj!.url! };
}
