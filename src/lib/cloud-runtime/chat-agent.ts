/**
 * Orivelo AI — Phase 6.1.1 Chat-Integrated E2B Cloud Execution Agent
 *
 * Orchestrates the complete chat-first development lifecycle against the
 * existing `/api/cloud-runtime` endpoint (CloudRuntimeManager + E2BAdapter):
 *
 *   User Prompt -> Project Analysis -> Cloud Workspace -> File Creation ->
 *   Dependency Installation -> Build -> Testing -> Automatic Error Fixing ->
 *   Live Preview -> Final Response
 *
 * Guarantees:
 * - Zero duplicate execution engines (uses existing `/api/cloud-runtime`).
 * - Never navigates away from chat or calls Code Studio.
 * - Prevents premature Agent termination with bounded continuation checks.
 * - Captures genuine stdout, stderr, exit codes, build/test reports, and files.
 * - Never claims success when 0 commands ran or when E2B is unconfigured.
 * - Produces durable ChatArtifacts tied to conversation, project, & sandbox.
 */

import {
  isValidE2BPreviewUrl,
  CLOUD_RUNTIME_TOOL_NAMES,
  type BuildArtifact,
  type BuildReport,
  type ChatArtifact,
  type CloudExecutionOutput,
  type CloudRuntimeToolName,
  type ExecutionTimelineStep,
  type PreviewArtifact,
  type SourceFilesArtifact,
  type TerminalArtifact,
  type TerminalLogEntry,
  type TestReport,
  type TestsArtifact,
} from "./types.ts";
import { CLOUD_ACTION_INSTRUCTIONS } from "./structured-actions.ts";
import { invokeCloudRuntimeTool } from "./client.ts";
import { buildZipBlob, type ProjectFile } from "../dev-workspace.ts";
import {
  classifyError,
  createSelfHealState,
  markSelfHealRetest,
  planRepair,
  recordFailureAndCheckLoop,
} from "../engine/self-heal.ts";
import {
  getLocalProjectFileSummary,
  isDestructiveCommand,
  syncCloudFilesToLocalProject,
} from "../ide/sync-bridge.ts";

interface ToolCallMsg {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface AgentTurnMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: ToolCallMsg[];
}

export interface CloudChatProgress {
  stage: string;
  steps: string[];
  timeline: ExecutionTimelineStep[];
  logs: TerminalLogEntry[];
  previewUrl?: string | null;
  projectId: string;
  sandboxId?: string | null;
}

export interface RunCloudChatAgentOptions {
  userId: string;
  conversationId: string;
  sessionId: string;
  projectId?: string;
  prompt: string;
  signal: AbortSignal;
  model?: string;
  maxIterations?: number;
  maxErrorRetries?: number;
  onProgress: (progress: CloudChatProgress) => void;
  /** Optional confirmation callback for destructive/sensitive operations. */
  onApprovalRequired?: (req: {
    tool: CloudRuntimeToolName;
    reason: string;
    detail: string;
  }) => Promise<boolean>;
  /** Set true when prompt requires external research context. */
  includeResearch?: boolean;
  /** Dependency injection for unit/integration tests. */
  fetchImpl?: typeof fetch;
  invokeTool?: typeof invokeCloudRuntimeTool;
}

export interface RunCloudChatAgentResult {
  text: string;
  projectId: string;
  sandboxId: string | null;
  previewUrl: string | null;
  modelUsed: string | null;
  artifacts: ChatArtifact[];
  timeline: ExecutionTimelineStep[];
  commandsExecuted: number;
  changedFiles: string[];
}

function makeProjectId(conversationId: string): string {
  const safe = conversationId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return `proj_${safe || Date.now().toString(36)}`;
}

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

function isBuildCommand(cmd: string): boolean {
  return /\b(npm|pnpm|yarn)\s+(run\s+)?build\b|\bvite\s+build\b|\bnext\s+build\b|\btsc\b/i.test(
    cmd,
  );
}

function isTestCommand(cmd: string): boolean {
  return /\b(npm|pnpm|yarn)\s+(run\s+)?test\b|\bvitest\b|\bjest\b|\bpytest\b|\bnode\s+--test\b/i.test(
    cmd,
  );
}

export async function runCloudChatAgent(
  options: RunCloudChatAgentOptions,
): Promise<RunCloudChatAgentResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const invokeTool = options.invokeTool ?? invokeCloudRuntimeTool;
  const projectId = options.projectId?.trim() || makeProjectId(options.conversationId);
  const maxIter = Math.min(18, Math.max(6, options.maxIterations ?? 14));
  const maxErrorRetries = Math.min(4, Math.max(1, options.maxErrorRetries ?? 3));

  const timeline: ExecutionTimelineStep[] = [
    { id: "analyze", label: "Analyze prompt", status: "running", startedAt: Date.now() },
    { id: "plan", label: "Plan architecture", status: "pending" },
    {
      id: "research",
      label: "Research context",
      status: options.includeResearch ? "pending" : "skipped",
    },
    { id: "workspace", label: "Cloud workspace", status: "pending" },
    { id: "files", label: "Build project files", status: "pending" },
    { id: "deps", label: "Install dependencies", status: "pending" },
    { id: "build", label: "Execute build", status: "pending" },
    { id: "tests", label: "Test project", status: "pending" },
    { id: "fix", label: "Fix errors", status: "skipped" },
    { id: "verify", label: "Verify output", status: "pending" },
    { id: "preview", label: "Preview application", status: "pending" },
  ];

  const steps: string[] = [];
  const logEntries: TerminalLogEntry[] = [];
  const fileContents = new Map<string, string>();
  const changedFiles = new Set<string>();
  const seenCallIds = new Set<string>();
  const executedTurnSigs = new Set<string>();
  let selfHeal = createSelfHealState(maxErrorRetries, true);
  let lastHealReason: string | undefined;

  const localSummary = getLocalProjectFileSummary(options.userId, projectId);
  const projectDisplayName =
    localSummary.projectName ||
    options.prompt.trim().replace(/\s+/g, " ").slice(0, 48) ||
    projectId;

  let sandboxId: string | null = null;
  let previewUrl: string | null = null;
  let previewPort: number | null = null;
  let previewFramework: string | undefined;
  let checkpointId: string | null = null;
  let lastModelUsed: string | null = null;
  let lastText = "";

  let workspaceReady = false;
  let hasPackageJson = false;
  let hasRequirements = false;
  let depsInstalled = false;
  let buildSucceeded = false;
  let buildReport: BuildReport | null = null;
  let testReport: TestReport | null = null;
  let previewReady = false;
  let commandsExecuted = 0;
  let errorRetriesUsed = 0;
  let continuationNudges = 0;
  let lastActionErrors: string[] = [];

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
      sandboxId,
    });
  };

  emit("Analyzing request");

  // Phase 1: Ensure real E2B cloud workspace before looping with Kado.
  setStep("analyze", "done");
  setStep("plan", "running");
  emit("Planning execution");

  if (localSummary.count > 0) {
    setStep("research", "done", `${localSummary.count} existing file(s)`);
  } else if (options.includeResearch) {
    setStep("research", "running");
    setStep("research", "done", "Context ready");
  }

  setStep("plan", "done", localSummary.count > 0 ? "Updating existing project" : "New project plan");
  setStep("workspace", "running");
  emit("Creating cloud workspace");

  const wsRes = await invokeTool<{
    record?: { sandboxId?: string | null; state?: string; previewUrl?: string | null };
    created?: boolean;
  }>(options.userId, projectId, "create_workspace", {
    template: "base",
    restoreLatest: true,
  }, `${options.sessionId}:init_ws`);

  if (!wsRes.ok) {
    setStep("workspace", "failed", wsRes.error?.message ?? "Workspace creation failed");
    emit("Workspace creation failed");
    const category = wsRes.error?.category;
    if (category === "unconfigured") {
      throw new Error(
        "E2B cloud execution is not configured on the server (E2B_API_KEY is missing). Configure E2B_API_KEY in Cloudflare Workers secrets and retry.",
      );
    }
    throw new Error(
      wsRes.error?.message || "Failed to provision E2B cloud workspace.",
    );
  }

  sandboxId = wsRes.data?.record?.sandboxId ?? null;
  workspaceReady = true;
  setStep("workspace", "done", sandboxId ? `Sandbox ${sandboxId.slice(0, 10)}` : "Ready");
  emit("Cloud workspace ready");

  const existingManifest =
    localSummary.count > 0
      ? `\n\nExisting project "${projectDisplayName}" (${localSummary.count} files): ${localSummary.paths.slice(0, 40).join(", ")}. Read or patch existing files rather than rewriting unrelated code.`
      : "";

  const messages: AgentTurnMessage[] = [
    { role: "system", content: CLOUD_ACTION_INSTRUCTIONS },
    { role: "user", content: options.prompt + existingManifest },
  ];

  // Compact older tool results to prevent unbounded context growth / token waste.
  const compactMessages = (list: AgentTurnMessage[]): AgentTurnMessage[] => {
    if (list.length <= 8) return list;
    const keepTail = 4;
    const cutoff = list.length - keepTail;
    return list.map((msg, idx) => {
      if (
        idx >= 2 &&
        idx < cutoff &&
        msg.content.startsWith("[TOOL_RESULTS]") &&
        msg.content.length > 600
      ) {
        return {
          ...msg,
          content: msg.content.slice(0, 500) + "\n…[older tool output compacted]\n[/TOOL_RESULTS]",
        };
      }
      return msg;
    });
  };

  const getMissingPhases = (): string[] => {
    const missing: string[] = [];
    if (!workspaceReady) missing.push("create_workspace");
    if (changedFiles.size === 0) missing.push("write_file (create the project files)");
    if ((hasPackageJson || hasRequirements) && !depsInstalled) {
      missing.push("install_dependencies");
    }
    if (hasPackageJson && !buildSucceeded) {
      missing.push('execute_command (run "npm run build" and verify exitCode 0)');
    }
    if (commandsExecuted === 0) {
      missing.push("execute_command (at least one real build/check command)");
    }
    if (!previewReady) {
      missing.push("start_dev_server (start the app and confirm live preview responds)");
    }
    return missing;
  };

  for (let iter = 0; iter < maxIter; iter++) {
    options.signal.throwIfAborted();
    emit(iter === 0 ? "Planning project structure" : `Agent step ${iter + 1}`);

    const res = await fetchFn("/api/runtime", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forge-user": options.userId,
      },
      body: JSON.stringify({
        action: "sandbox_model_turn",
        runtimeTarget: "cloud",
        sessionId: options.sessionId,
        prompt: options.prompt,
        timezone: (() => {
          try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
          } catch {
            return "UTC";
          }
        })(),
        messages: compactMessages(messages),
        ...(options.model ? { model: options.model } : {}),
      }),
      signal: options.signal,
    });

    if (!res.ok) {
      let errMsg = `Runtime returned HTTP ${res.status}.`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) errMsg = body.error;
      } catch {
        // Keep HTTP error status.
      }
      throw new Error(errMsg);
    }

    const turn = (await res.json()) as {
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
        content: `Invalid <orivelo_action> block(s): ${actionErrors.join("; ")}. Re-emit valid JSON matching the cloud runtime schema.`,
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
          content: `Do not stop yet. The following required execution steps are NOT completed: ${missing.join(", ")}. Emit the next <orivelo_action> block(s) to finish them.`,
        });
        continue;
      }
      break;
    }

    messages.push({ role: "assistant", content: turn.text ?? "" });

    const toolResults: string[] = [];
    for (const call of toolCalls) {
      options.signal.throwIfAborted();
      if (seenCallIds.has(call.id)) continue;
      seenCallIds.add(call.id);

      const toolName = call.function?.name as CloudRuntimeToolName;
      if (!CLOUD_RUNTIME_TOOL_NAMES.includes(toolName)) {
        toolResults.push(`ERROR (${call.function?.name}): Unsupported cloud tool.`);
        continue;
      }

      // Suppress identical duplicate tool mutations within the same turn.
      const callSig = `${iter}:${toolName}:${call.function.arguments ?? ""}`;
      if (executedTurnSigs.has(callSig)) {
        continue;
      }
      executedTurnSigs.add(callSig);

      let parsedInput: Record<string, unknown> = {};
      try {
        const raw = call.function.arguments?.trim() || "{}";
        const obj = JSON.parse(raw);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          parsedInput = obj as Record<string, unknown>;
        }
      } catch (err) {
        toolResults.push(
          `ERROR (${toolName}): Malformed JSON arguments (${err instanceof Error ? err.message : "parse error"}).`,
        );
        continue;
      }

      // Approval guard for destructive, sensitive, or irreversible operations.
      const cmdToCheck =
        toolName === "execute_command" ? String(parsedInput.command ?? "") : "";
      const needsApproval =
        toolName === "delete_file" ||
        (toolName === "execute_command" && isDestructiveCommand(cmdToCheck));
      if (needsApproval) {
        const reason =
          toolName === "delete_file"
            ? `Delete file "${String(parsedInput.path ?? "")}"`
            : `Run potentially destructive command`;
        const detail =
          toolName === "delete_file"
            ? String(parsedInput.path ?? "")
            : cmdToCheck;
        const approved = options.onApprovalRequired
          ? await options.onApprovalRequired({ tool: toolName, reason, detail })
          : false;
        if (!approved) {
          toolResults.push(
            `BLOCKED (${toolName}): Operation requires explicit user approval (${reason}).`,
          );
          continue;
        }
      }

      if (toolName === "write_file" || toolName === "patch_file" || toolName === "create_directory") {
        setStep("files", "running");
        emit(`Creating project files (${String(parsedInput.path ?? "")})`);
      } else if (toolName === "install_dependencies") {
        setStep("deps", "running");
        emit("Installing dependencies");
      } else if (toolName === "execute_command") {
        const cmd = String(parsedInput.command ?? "");
        if (isBuildCommand(cmd)) {
          setStep("build", "running", cmd);
          emit("Executing build");
        } else if (isTestCommand(cmd)) {
          setStep("tests", "running", cmd);
          emit("Running tests");
        } else {
          emit(`Running ${cmd.slice(0, 60)}`);
        }
      } else if (toolName === "start_dev_server") {
        setStep("preview", "running");
        emit("Starting development server");
      } else {
        emit(`Executing ${toolName}`);
      }

      const execRes = await invokeTool<Record<string, unknown>>(
        options.userId,
        projectId,
        toolName,
        parsedInput,
        `${options.sessionId}:${call.id}`,
      );

      const data = execRes.data ?? {};

      if (toolName === "create_workspace" && execRes.ok) {
        const rec = data.record as { sandboxId?: string | null } | undefined;
        if (rec?.sandboxId) sandboxId = rec.sandboxId;
        workspaceReady = true;
        setStep("workspace", "done");
      }

      if (toolName === "write_file" && execRes.ok) {
        const filePath = String(parsedInput.path ?? "");
        const fileContent = String(parsedInput.content ?? "");
        if (filePath) {
          changedFiles.add(filePath);
          fileContents.set(filePath, fileContent);
          if (filePath === "package.json") hasPackageJson = true;
          if (filePath === "requirements.txt") hasRequirements = true;
          // Real-time Chat -> IDE sync (protects unsaved editor drafts).
          syncCloudFilesToLocalProject(
            options.userId,
            projectId,
            projectDisplayName,
            [{ path: filePath, content: fileContent }],
          );
        }
        setStep("files", "done", `${changedFiles.size} file(s)`);
      }

      if (toolName === "patch_file" && execRes.ok) {
        const filePath = String(parsedInput.path ?? "");
        if (filePath) {
          changedFiles.add(filePath);
          let updatedContent: string | undefined;
          const prev = fileContents.get(filePath);
          if (prev !== undefined && typeof parsedInput.before === "string" && typeof parsedInput.after === "string") {
            updatedContent = prev.replace(parsedInput.before, parsedInput.after);
            fileContents.set(filePath, updatedContent);
          } else {
            const readRes = await invokeTool<{ content?: string }>(
              options.userId,
              projectId,
              "read_file",
              { path: filePath, encoding: "utf8" },
            );
            if (readRes.ok && typeof readRes.data?.content === "string") {
              updatedContent = readRes.data.content;
              fileContents.set(filePath, updatedContent);
            }
          }
          if (updatedContent !== undefined) {
            syncCloudFilesToLocalProject(
              options.userId,
              projectId,
              projectDisplayName,
              [{ path: filePath, content: updatedContent }],
            );
          }
          if (errorRetriesUsed > 0) {
            setStep("fix", "running", `Patched ${filePath}`);
            emit(`Fixing errors (${filePath})`);
          }
        }
      }

      if (toolName === "install_dependencies") {
        commandsExecuted += 1;
        const out = data.output as CloudExecutionOutput | undefined;
        if (out) {
          logEntries.push({
            id: makeId("log"),
            command: out.command,
            cwd: out.cwd,
            stdout: out.stdout,
            stderr: out.stderr,
            exitCode: out.exitCode,
            durationMs: out.durationMs,
            timedOut: out.timedOut,
            cancelled: out.cancelled,
            timestamp: Date.now(),
          });
        }
        if (execRes.ok) {
          depsInstalled = true;
          setStep("deps", "done", data.skipped ? "Already installed" : "Installed");
        } else {
          errorRetriesUsed += 1;
          setStep("deps", "failed", execRes.error?.message ?? "Install failed");
          setStep("fix", "running", "Resolving dependency error");
        }
      }

      if (toolName === "execute_command") {
        commandsExecuted += 1;
        const out = data as unknown as CloudExecutionOutput;
        const cmd = String(out.command ?? parsedInput.command ?? "");
        const exitCode = typeof out.exitCode === "number" ? out.exitCode : execRes.ok ? 0 : 1;
        const entry: TerminalLogEntry = {
          id: makeId("log"),
          command: cmd,
          cwd: String(out.cwd ?? "/home/user/workspace"),
          stdout: String(out.stdout ?? ""),
          stderr: String(out.stderr ?? ""),
          exitCode,
          durationMs: Number(out.durationMs ?? execRes.durationMs ?? 0),
          timedOut: Boolean(out.timedOut),
          cancelled: Boolean(out.cancelled),
          timestamp: Date.now(),
        };
        logEntries.push(entry);

        if (isBuildCommand(cmd)) {
          buildReport = {
            command: cmd,
            success: exitCode === 0,
            exitCode,
            stdout: entry.stdout,
            stderr: entry.stderr,
            durationMs: entry.durationMs,
            timestamp: entry.timestamp,
          };
          if (exitCode === 0) {
            buildSucceeded = true;
            selfHeal = markSelfHealRetest(selfHeal, true, true);
            setStep("build", "done", `Exit 0 · ${entry.durationMs}ms`);
            if (timeline.find((s) => s.id === "fix")?.status === "running") {
              setStep("fix", "done", "Resolved");
            }
          } else {
            errorRetriesUsed += 1;
            const diag = classifyError(entry.stderr || entry.stdout || cmd, cmd);
            const healCheck = recordFailureAndCheckLoop(selfHeal, diag);
            selfHeal = healCheck.next;
            lastHealReason = healCheck.reason ?? planRepair(diag, diag.frames[0]?.path ?? "").steps[1];
            setStep("build", "failed", `Exit ${exitCode}`);
            setStep("fix", "running", diag.category);
          }
        } else if (isTestCommand(cmd)) {
          testReport = {
            command: cmd,
            success: exitCode === 0,
            exitCode,
            stdout: entry.stdout,
            stderr: entry.stderr,
            durationMs: entry.durationMs,
            timestamp: entry.timestamp,
          };
          setStep("tests", exitCode === 0 ? "done" : "failed", `Exit ${exitCode}`);
          if (exitCode !== 0) {
            errorRetriesUsed += 1;
            setStep("fix", "running", "Analyzing test error");
          }
        } else if (exitCode !== 0) {
          errorRetriesUsed += 1;
          setStep("fix", "running", `Command failed (exit ${exitCode})`);
        }
      }

      if (toolName === "start_dev_server") {
        const url = typeof data.previewUrl === "string" ? data.previewUrl : null;
        const cfg = data.config as { port?: number; framework?: string } | undefined;
        const ready = Boolean(data.ready) && isValidE2BPreviewUrl(url);
        if (ready && url) {
          previewUrl = url;
          previewPort = cfg?.port ?? null;
          previewFramework = cfg?.framework;
          previewReady = true;
          setStep("preview", "done", previewPort ? `Port ${previewPort}` : "Live");
          emit("Live preview ready");
        } else {
          errorRetriesUsed += 1;
          setStep("preview", "failed", execRes.error?.message ?? "Preview not reachable");
        }
      }

      if (toolName === "get_preview_url" && execRes.ok) {
        const url = typeof data.previewUrl === "string" ? data.previewUrl : null;
        if (url && isValidE2BPreviewUrl(url) && data.ready) {
          previewUrl = url;
          previewPort = typeof data.port === "number" ? data.port : previewPort;
          previewReady = true;
          setStep("preview", "done");
        }
      }

      if ((toolName === "create_checkpoint" || toolName === "save_workspace") && execRes.ok) {
        if (typeof data.checkpointId === "string") checkpointId = data.checkpointId;
      }

      if (!execRes.ok && errorRetriesUsed > maxErrorRetries) {
        const suffix = lastHealReason ? ` (${lastHealReason})` : "";
        throw new Error(
          `Execution stopped after ${maxErrorRetries} recovery attempts. Last error (${toolName}): ${execRes.error?.message ?? "Command failed."}${suffix}`,
        );
      }

      const compactData = (() => {
        try {
          return JSON.stringify(data).slice(0, 3500);
        } catch {
          return "";
        }
      })();
      toolResults.push(
        `[${toolName}] ${execRes.ok ? `OK ${compactData}` : `ERROR (${execRes.error?.category ?? "failed"}): ${execRes.error?.message ?? "Failed"} ${compactData}`}`,
      );
    }

    if (toolResults.length > 0) {
      messages.push({
        role: "user",
        content: `[TOOL_RESULTS]\n${toolResults.join("\n")}\n[/TOOL_RESULTS]\nContinue with the next required step, fix any errors, or summarize only once build and live preview are verified ready.`,
      });
    }
  }

  // Honest verification checks — never report success without real execution!
  if (changedFiles.size === 0) {
    const actionErrDetail = lastActionErrors.length
      ? ` Action validation error(s): ${lastActionErrors.join("; ")}`
      : "";
    throw new Error(
      lastText
        ? `The Agent did not create any project files: ${lastText.slice(0, 240)}${actionErrDetail}`
        : `No project files were created inside the cloud workspace.${actionErrDetail}`,
    );
  }
  if (commandsExecuted === 0) {
    throw new Error(
      "Files were created, but no build or verification commands were executed in the cloud runtime. Refusing to report success.",
    );
  }
  if (hasPackageJson && !buildSucceeded) {
    throw new Error(
      buildReport
        ? `Production build failed (exit ${buildReport.exitCode ?? "?"}). Refusing to report success. Error: ${(buildReport.stderr || buildReport.stdout).slice(0, 300)}`
        : "Project has package.json, but `npm run build` did not complete with exit code 0. Refusing to report success.",
    );
  }

  // Mark tests as skipped if no explicit test command was run.
  const testStep = timeline.find((s) => s.id === "tests");
  if (testStep && testStep.status === "pending") {
    setStep("tests", "skipped", "No test suite executed");
  }

  setStep("verify", "done", buildSucceeded ? "Build verified" : `${commandsExecuted} cmd(s) run`);

  // Save a final checkpoint if one wasn't created yet.
  if (!checkpointId) {
    const saveRes = await invokeTool<{ checkpointId?: string }>(
      options.userId,
      projectId,
      "create_checkpoint",
      { label: "Chat build snapshot" },
      `${options.sessionId}:final_chk`,
    );
    if (saveRes.ok && typeof saveRes.data?.checkpointId === "string") {
      checkpointId = saveRes.data.checkpointId;
    }
  }

  // Final authoritative sync to shared SandboxFilesystem / IDE with checkpoint.
  if (fileContents.size > 0) {
    syncCloudFilesToLocalProject(
      options.userId,
      projectId,
      projectDisplayName,
      Array.from(fileContents.entries()).map(([path, content]) => ({ path, content })),
      { checkpointLabel: "Chat build snapshot" },
    );
  }

  const now = Date.now();
  const artifacts: ChatArtifact[] = [];

  // Preview artifact
  const previewArtifact: PreviewArtifact = {
    id: makeId("art_prev"),
    kind: "preview",
    conversationId: options.conversationId,
    projectId,
    sandboxId,
    title: "Live Application Preview",
    previewUrl: previewReady && previewUrl ? previewUrl : null,
    port: previewPort,
    framework: previewFramework,
    status: previewReady && previewUrl ? "running" : buildSucceeded ? "stopped" : "failed",
    checkpointId,
    error: !previewReady ? "Development server preview did not respond." : undefined,
    createdAt: now,
    updatedAt: now,
  };
  artifacts.push(previewArtifact);

  // Source files artifact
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
    sandboxId,
    title: `Project Files (${changedFiles.size})`,
    files: filesArr.slice(0, 80),
    totalFiles: changedFiles.size,
    createdAt: now,
    updatedAt: now,
  };
  artifacts.push(filesArtifact);

  // Terminal artifact
  const terminalArtifact: TerminalArtifact = {
    id: makeId("art_term"),
    kind: "terminal",
    conversationId: options.conversationId,
    projectId,
    sandboxId,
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
      sandboxId,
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
      sandboxId,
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
      ? `Built and verified ${changedFiles.size} file(s) with ${commandsExecuted} command(s). Live preview is ready below.`
      : `Created ${changedFiles.size} file(s) and executed ${commandsExecuted} command(s). Preview status: ${previewArtifact.status}.`);

  return {
    text: finalSummary,
    projectId,
    sandboxId,
    previewUrl,
    modelUsed: lastModelUsed,
    artifacts,
    timeline,
    commandsExecuted,
    changedFiles: Array.from(changedFiles),
  };
}

/**
 * Generates a downloadable ZIP archive from a SourceFilesArtifact
 * using the repository's existing `buildZipBlob` helper.
 */
export function buildProjectArchiveFromArtifact(
  artifact: SourceFilesArtifact,
): Blob {
  const files: ProjectFile[] = artifact.files.map((f) => ({
    path: f.path,
    content: f.content,
    updatedAt: artifact.updatedAt,
  }));
  return buildZipBlob(files);
}

/**
 * Stops a running E2B preview dev server directly from chat controls.
 */
export async function stopChatPreview(
  userId: string,
  projectId: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await invokeCloudRuntimeTool(userId, projectId, "stop_dev_server", {});
  return res.ok ? { ok: true } : { ok: false, error: res.error?.message ?? "Failed to stop app." };
}

/**
 * Restores an expired/stopped chat workspace from its latest durable checkpoint
 * and restarts the dev server to bring back the live preview.
 */
export async function restoreChatPreview(
  userId: string,
  projectId: string,
  port?: number,
): Promise<{ ok: boolean; previewUrl?: string; sandboxId?: string | null; error?: string }> {
  const ws = await invokeCloudRuntimeTool<{ record?: { sandboxId?: string | null } }>(
    userId,
    projectId,
    "create_workspace",
    { restoreLatest: true },
  );
  if (!ws.ok) {
    return { ok: false, error: ws.error?.message ?? "Unable to restore cloud workspace." };
  }
  const srv = await invokeCloudRuntimeTool<{ previewUrl?: string; ready?: boolean }>(
    userId,
    projectId,
    "start_dev_server",
    { ...(port ? { port } : {}), waitForReadyMs: 25_000 },
  );
  if (!srv.ok || !srv.data?.ready || !isValidE2BPreviewUrl(srv.data.previewUrl)) {
    return {
      ok: false,
      sandboxId: ws.data?.record?.sandboxId ?? null,
      error: srv.error?.message ?? "Workspace restored, but preview server is not ready.",
    };
  }
  return {
    ok: true,
    sandboxId: ws.data?.record?.sandboxId ?? null,
    previewUrl: srv.data.previewUrl,
  };
}

/**
 * Restores a project checkpoint inside the E2B cloud workspace from Chat.
 */
export async function rollbackChatCheckpoint(
  userId: string,
  projectId: string,
  checkpointId: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await invokeCloudRuntimeTool(userId, projectId, "restore_checkpoint", {
    checkpointId,
  });
  return res.ok
    ? { ok: true }
    : { ok: false, error: res.error?.message ?? "Failed to restore checkpoint." };
}

/**
 * Fetches live process logs from the running E2B sandbox.
 */
export async function fetchChatTerminalLogs(
  userId: string,
  projectId: string,
  tailLines = 150,
): Promise<string> {
  const res = await invokeCloudRuntimeTool<{ logs?: string }>(
    userId,
    projectId,
    "get_process_logs",
    { tailLines },
  );
  return res.ok && typeof res.data?.logs === "string" ? res.data.logs : "";
}
