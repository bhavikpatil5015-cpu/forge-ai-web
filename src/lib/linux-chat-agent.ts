/**
 * Orivelo AI — Chat → Route Engine → Agent → Orivelo Linux Engine → IDE Pipeline
 *
 * Connects Chat Agent workflows directly to the browser-native Orivelo Linux
 * Engine (v86 WebAssembly + Alpine userspace + OPFS/IDB chunked persistence)
 * and the shared IDE workspace (`forge:dev-projects:${userId}`).
 *
 * Zero external cloud sandbox providers. Zero simulated command output.
 */

import {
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
import { loadProjects } from "./dev-workspace.ts";
import {
  isDestructiveCommand,
  syncCloudFilesToLocalProject,
} from "./ide/sync-bridge.ts";
import {
  classifyError,
  createSelfHealState,
  markSelfHealRetest,
  recordFailureAndCheckLoop,
} from "./engine/self-heal.ts";
import { LINUX_TOOL_NAMES, type LinuxToolName } from "./linux-actions.ts";
import { getOrCreateLinuxRuntime } from "./linux-engine/runtime.ts";

interface ToolCallMsg {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface AgentTurnMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LinuxChatProgress {
  stage: string;
  steps: string[];
  timeline: ExecutionTimelineStep[];
  logs: TerminalLogEntry[];
  previewUrl?: string | null;
  projectId: string;
}

export interface RunLinuxChatAgentOptions {
  userId: string;
  conversationId: string;
  sessionId: string;
  projectId?: string;
  prompt: string;
  signal: AbortSignal;
  model?: string;
  maxIterations?: number;
  maxErrorRetries?: number;
  onProgress: (progress: LinuxChatProgress) => void;
  onApprovalRequired?: (request: {
    tool: string;
    detail: string;
  }) => Promise<boolean>;
  fetchImpl?: typeof fetch;
  runtimeOverride?: ReturnType<typeof getOrCreateLinuxRuntime>;
}

export interface RunLinuxChatAgentResult {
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

export async function runLinuxChatAgent(
  options: RunLinuxChatAgentOptions,
): Promise<RunLinuxChatAgentResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const projectId =
    options.projectId?.trim() || makeProjectIdForConversation(options.conversationId);
  const maxIter = Math.min(16, Math.max(6, options.maxIterations ?? 14));
  const maxErrorRetries = Math.min(4, Math.max(1, options.maxErrorRetries ?? 3));

  const timeline: ExecutionTimelineStep[] = [
    { id: "analyze", label: "Analyzing prompt & plan", status: "running", startedAt: Date.now() },
    { id: "workspace", label: "Starting Orivelo Linux", status: "pending" },
    { id: "files", label: "Creating & syncing IDE files", status: "pending" },
    { id: "deps", label: "Installing packages", status: "pending" },
    { id: "build", label: "Verifying & building", status: "pending" },
    { id: "tests", label: "Running tests", status: "pending" },
    { id: "fix", label: "Fixing errors", status: "skipped" },
    { id: "preview", label: "Preparing IDE preview", status: "pending" },
  ];

  const steps: string[] = [];
  const logEntries: TerminalLogEntry[] = [];
  const fileContents = new Map<string, string>();
  const changedFiles = new Set<string>();
  const selfHeal = createSelfHealState(maxErrorRetries);

  const workspaceRoot = "/workspace";
  const previewUrl: string | null = null;
  let lastModelUsed: string | null = null;
  let lastText = "";
  let lastActionErrors: string[] = [];

  let hasPackageJson = false;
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
  emit("Connecting to Orivelo Linux");

  // Load any existing IDE files for follow-up modifications.
  let existingContextNote = "";
  const existingFiles: Array<{ path: string; content: string; updatedAt?: number }> = [];
  if (typeof localStorage !== "undefined") {
    try {
      const existingProj = loadProjects(`forge:dev-projects:${options.userId}`).find(
        (p) => p.id === projectId,
      );
      if (existingProj && existingProj.files.length > 0) {
        for (const f of existingProj.files) {
          fileContents.set(f.path, f.content);
          existingFiles.push({
            path: f.path,
            content: f.content,
            updatedAt: f.updatedAt,
          });
          if (f.path === "package.json") hasPackageJson = true;
        }
        existingContextNote = `\nExisting project files in ${projectId}: ${existingProj.files.map((f) => f.path).join(", ")}. Modify existing files when making follow-up changes.`;
      }
    } catch {
      // Ignore storage read issues.
    }
  }

  // Ensure the browser-native Orivelo Linux Engine is booted and connected.
  const rt =
    options.runtimeOverride ??
    getOrCreateLinuxRuntime({ userId: options.userId, projectId });

  const ensureReady = async () => {
    const state = rt.getSnapshot().state;
    if (state === "ready" || state === "running") return;
    const boot = await rt.start({
      projectFiles: existingFiles.length ? existingFiles : undefined,
    });
    if (!boot.ok) {
      throw new Error(
        boot.error ||
          "Orivelo Linux Engine could not start in this browser. Open the IDE terminal to inspect runtime status.",
      );
    }
  };

  try {
    await ensureReady();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setStep("workspace", "failed", msg.slice(0, 120));
    emit("Orivelo Linux unavailable");
    throw err;
  }

  const snap = rt.getSnapshot();
  setStep(
    "workspace",
    "done",
    `Linux ready (${snap.metrics.allocatedMemoryMb} MB · ${snap.storageBackend})`,
  );
  emit("Orivelo Linux ready");

  const messages: AgentTurnMessage[] = [
    {
      role: "user",
      content: `${options.prompt}${existingContextNote}`,
    },
  ];

  const getMissingPhases = (): string[] => {
    const missing: string[] = [];
    if (changedFiles.size === 0) missing.push("write_file (create or update project files)");
    if (commandsExecuted === 0) missing.push("exec (verify files in /workspace)");
    if (!previewReady && fileContents.has("index.html")) {
      missing.push("preview_url (prepare IDE preview)");
    }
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
        runtimeTarget: "linux",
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
        // Keep HTTP status.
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
        content: `Invalid <orivelo_action> block(s): ${actionErrors.join("; ")}. Re-emit valid JSON matching the Linux tool schema.`,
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
      await ensureReady();

      const toolName = call.function?.name as LinuxToolName;
      if (!LINUX_TOOL_NAMES.includes(toolName)) {
        toolResults.push(`ERROR (${call.function?.name}): Unsupported Linux tool.`);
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
        const sync = await rt.syncFilesToGuest([{ path, content }]);
        if (sync.ok || sync.synced.includes(path)) {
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
          const conciseErr = (sync.error ?? "Write failed").slice(0, 180);
          setStep("files", "failed", conciseErr);
          toolResults.push(`[write_file] ERROR: ${conciseErr}`);
          errorRetriesUsed += 1;
        }
      } else if (toolName === "patch_file") {
        setStep("files", "running");
        const path = String(parsedInput.path ?? "");
        const before = String(parsedInput.before ?? "");
        const after = String(parsedInput.after ?? "");
        emit(`Patching ${path}`);
        let current = fileContents.get(path);
        if (current === undefined) {
          const readRes = await rt.readFileFromGuest(path);
          if (readRes.ok && typeof readRes.content === "string") {
            current = readRes.content;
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
        const sync = await rt.syncFilesToGuest([{ path, content: updated }]);
        if (sync.ok || sync.synced.includes(path)) {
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
          toolResults.push(`[patch_file] ERROR: ${sync.error ?? "Patch failed"}`);
        }
      } else if (toolName === "delete_file") {
        const path = String(parsedInput.path ?? "");
        const del = await rt.exec(`rm -f -- ${JSON.stringify(`/workspace/${path}`)}`, {
          approved: true,
          signal: options.signal,
        });
        if (del.ok && del.exitCode === 0) {
          fileContents.delete(path);
          changedFiles.add(path);
          toolResults.push(`[delete_file] OK ${path}`);
        } else {
          toolResults.push(`[delete_file] ERROR: ${del.error ?? "Delete failed"}`);
        }
      } else if (toolName === "read_file") {
        const path = String(parsedInput.path ?? "");
        const readRes = await rt.readFileFromGuest(path);
        if (readRes.ok && typeof readRes.content === "string") {
          fileContents.set(path, readRes.content);
          toolResults.push(`[read_file] OK ${path}:\n${readRes.content.slice(0, 3000)}`);
        } else {
          toolResults.push(`[read_file] ERROR: ${readRes.error ?? "File not found"}`);
        }
      } else if (toolName === "list_files") {
        const listRes = await rt.exec("find /workspace -maxdepth 3 -type f | sort", {
          approved: true,
          signal: options.signal,
        });
        toolResults.push(
          listRes.ok
            ? `[list_files] OK\n${listRes.stdout.slice(0, 2000)}`
            : `[list_files] ERROR: ${listRes.error ?? "Could not list files"}`,
        );
      } else if (toolName === "install_deps") {
        setStep("deps", "running");
        emit("Installing packages in Alpine");
        commandsExecuted += 1;
        const pkgs = Array.isArray(parsedInput.packages)
          ? parsedInput.packages.map(String).filter(Boolean)
          : [];
        const cmd = pkgs.length
          ? `alpine add ${pkgs.join(" ")}`
          : hasPackageJson
            ? "alpine run npm install"
            : "alpine setup";
        const res = await rt.exec(cmd, { approved: true, signal: options.signal });
        logEntries.push({
          id: makeId("log"),
          command: cmd,
          cwd: workspaceRoot,
          stdout: res.stdout,
          stderr: res.stderr || res.error || "",
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          timestamp: Date.now(),
        });
        if (res.ok && res.exitCode === 0) {
          setStep("deps", "done", pkgs.length ? pkgs.join(", ") : "Ready");
          toolResults.push(`[install_deps] OK ${res.stdout.slice(-600)}`);
        } else {
          errorRetriesUsed += 1;
          setStep("deps", "failed", res.error ?? `Exit ${res.exitCode}`);
          toolResults.push(`[install_deps] ERROR: ${res.error ?? res.stdout.slice(-600)}`);
        }
      } else if (toolName === "run_tests") {
        setStep("tests", "running");
        emit("Running tests");
        commandsExecuted += 1;
        const cmd =
          typeof parsedInput.command === "string" && parsedInput.command.trim()
            ? parsedInput.command.trim()
            : hasPackageJson
              ? "alpine run npm test"
              : "ls -la /workspace";
        const res = await rt.exec(cmd, { approved: true, signal: options.signal });
        const entry: TerminalLogEntry = {
          id: makeId("log"),
          command: cmd,
          cwd: workspaceRoot,
          stdout: res.stdout,
          stderr: res.stderr || res.error || "",
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          timestamp: Date.now(),
        };
        logEntries.push(entry);
        testReport = {
          command: cmd,
          success: res.exitCode === 0,
          exitCode: res.exitCode,
          stdout: entry.stdout,
          stderr: entry.stderr,
          durationMs: entry.durationMs,
          timestamp: entry.timestamp,
        };
        setStep("tests", res.exitCode === 0 ? "done" : "failed", `Exit ${res.exitCode ?? "?"}`);
        if (res.exitCode !== 0) errorRetriesUsed += 1;
        toolResults.push(
          `[run_tests] exit=${res.exitCode ?? "?"} stdout=${entry.stdout.slice(0, 1200)} stderr=${entry.stderr.slice(0, 1200)}`,
        );
      } else if (toolName === "exec") {
        const command = String(parsedInput.command ?? "");
        emit(`Running ${command.slice(0, 60)}`);
        commandsExecuted += 1;
        const res = await rt.exec(command, {
          cwd: typeof parsedInput.cwd === "string" ? parsedInput.cwd : undefined,
          approved: true,
          signal: options.signal,
        });
        const entry: TerminalLogEntry = {
          id: makeId("log"),
          command,
          cwd: typeof parsedInput.cwd === "string" ? parsedInput.cwd : workspaceRoot,
          stdout: res.stdout,
          stderr: res.stderr || res.error || "",
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          timestamp: Date.now(),
        };
        logEntries.push(entry);

        if (isBuildCmd(command)) {
          buildReport = {
            command,
            success: res.exitCode === 0,
            exitCode: res.exitCode,
            stdout: entry.stdout,
            stderr: entry.stderr,
            durationMs: entry.durationMs,
            timestamp: entry.timestamp,
          };
          if (res.exitCode === 0) {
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
            setStep("build", "failed", `Exit ${res.exitCode ?? "?"}`);
            setStep("fix", "running", classified.category);
          }
        } else if (isTestCmd(command)) {
          testReport = {
            command,
            success: res.exitCode === 0,
            exitCode: res.exitCode,
            stdout: entry.stdout,
            stderr: entry.stderr,
            durationMs: entry.durationMs,
            timestamp: entry.timestamp,
          };
          setStep("tests", res.exitCode === 0 ? "done" : "failed", `Exit ${res.exitCode ?? "?"}`);
          if (res.exitCode !== 0) errorRetriesUsed += 1;
        } else if (res.exitCode !== 0) {
          errorRetriesUsed += 1;
        }

        toolResults.push(
          `[exec] exit=${res.exitCode ?? "?"} stdout=${entry.stdout.slice(0, 1200)} stderr=${entry.stderr.slice(0, 1200)}`,
        );
      } else if (toolName === "start_dev_server" || toolName === "preview_url") {
        setStep("preview", "running");
        if (fileContents.has("index.html")) {
          previewReady = true;
          setStep("preview", "done", "Ready in IDE Preview");
          emit("IDE preview ready");
          toolResults.push(
            `[${toolName}] OK Local preview is ready from synced IDE files (index.html). Open in IDE to view.`,
          );
        } else {
          setStep("preview", "skipped", "No index.html in workspace");
          toolResults.push(
            `[${toolName}] No index.html found; create index.html for live browser preview.`,
          );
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
        content: `[TOOL_RESULTS]\n${toolResults.join("\n")}\n[/TOOL_RESULTS]\nContinue with the next required step, fix any errors, or summarize once verification is complete.`,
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
        : `No project files were created inside Orivelo Linux.${errDetail}`,
    );
  }
  if (commandsExecuted === 0) {
    throw new Error(
      "Files were created, but no verification commands were executed in Orivelo Linux. Refusing to report success.",
    );
  }
  if (hasPackageJson && !buildSucceeded && buildReport) {
    throw new Error(
      `Build failed (exit ${buildReport.exitCode ?? "?"}). Error: ${(buildReport.stderr || buildReport.stdout).slice(0, 300)}`,
    );
  }

  if (!previewReady && fileContents.has("index.html")) {
    previewReady = true;
    setStep("preview", "done", "Ready in IDE Preview");
  }

  for (const s of timeline) {
    if (s.status === "pending") s.status = "skipped";
  }

  const now = Date.now();
  const artifacts: ChatArtifact[] = [];

  if (fileContents.size > 0) {
    const filesArr = Array.from(fileContents.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, content]) => ({ path, content, size: content.length }));
    const filesArt: SourceFilesArtifact = {
      id: makeId("files"),
      kind: "files",
      conversationId: options.conversationId,
      projectId,
      title: `Source files (${filesArr.length})`,
      files: filesArr,
      totalFiles: filesArr.length,
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(filesArt);
  }

  if (previewReady) {
    const previewArt: PreviewArtifact = {
      id: makeId("preview"),
      kind: "preview",
      conversationId: options.conversationId,
      projectId,
      title: "IDE Live Preview",
      previewUrl: null,
      port: null,
      status: "ready",
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(previewArt);
  }

  if (logEntries.length > 0) {
    const termArt: TerminalArtifact = {
      id: makeId("term"),
      kind: "terminal",
      conversationId: options.conversationId,
      projectId,
      title: "Orivelo Linux logs",
      entries: logEntries,
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(termArt);
  }

  if (buildReport) {
    const buildArt: BuildArtifact = {
      id: makeId("build"),
      kind: "build",
      conversationId: options.conversationId,
      projectId,
      title: "Build report",
      report: buildReport,
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(buildArt);
  }

  if (testReport) {
    const testsArt: TestsArtifact = {
      id: makeId("tests"),
      kind: "tests",
      conversationId: options.conversationId,
      projectId,
      title: "Test report",
      report: testReport,
      createdAt: now,
      updatedAt: now,
    };
    artifacts.push(testsArt);
  }

  const summary =
    lastText ||
    `Updated ${changedFiles.size} file(s) in Orivelo Linux (/workspace) and synced to Orivelo IDE.`;

  return {
    text: summary,
    projectId,
    previewUrl,
    modelUsed: lastModelUsed,
    artifacts,
    timeline,
    commandsExecuted,
    changedFiles: Array.from(changedFiles),
  };
}

export async function stopLocalLinuxRuntime(
  userId: string,
  projectId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    await rt.stop();
    const err = rt.getSnapshot().error;
    return err ? { ok: false, error: err } : { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to stop Orivelo Linux.",
    };
  }
}

export async function startLocalLinuxRuntime(
  userId: string,
  projectId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const rt = getOrCreateLinuxRuntime({ userId, projectId });
    return await rt.start();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to start Orivelo Linux.",
    };
  }
}
