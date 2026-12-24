/**
 * Orivelo AI — P0 Isolate-Safe Browser Sandbox Agent Orchestrator
 *
 * Eliminates cross-isolate memory dependency on Cloudflare Workers by running
 * the genuine multi-step model -> tool_call -> SandboxEngine execution ->
 * tool_result -> continuation loop from the browser against the stateless,
 * authenticated `POST /api/runtime` (`action: "sandbox_model_turn"`) endpoint.
 *
 * Guarantees:
 * - Provider credentials NEVER leave the server.
 * - Strict Kado Managed Free server-side enforcement (zero external providers).
 * - Every tool executes against the single authoritative `SandboxEngine` /
 *   `SandboxFilesystem` (OPFS / IndexedDB).
 * - Code Studio opens automatically on project/file creation.
 * - Never claims success when 0 project files were created or modified.
 * - Honest error propagation on failures or cancellation.
 */

import { getSharedSandboxEngine } from "./engine.ts";
import { SANDBOX_TOOL_NAMES, type SandboxToolName } from "./types.ts";
import { STRUCTURED_ACTION_INSTRUCTIONS } from "./structured-actions.ts";

interface ToolDef {
  type: "function";
  function: {
    name: SandboxToolName;
    description: string;
    parameters: Record<string, unknown>;
  };
}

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

const SANDBOX_TOOLS: ToolDef[] = [
  {
    type: "function",
    function: {
      name: "create_project",
      description: "Create a new persistent project in the browser sandbox.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Project name" },
          template: {
            type: "string",
            enum: ["blank", "web", "ts-api", "python"],
            description: "Project template (use 'web' for websites/calculators/apps)",
          },
        },
        required: ["name"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List all files in the active project.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file from the active project.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_file",
      description: "Create a file in the active project.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a file in the active project.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "patch_file",
      description: "Apply a targeted search-and-replace patch to an existing file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          before: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "before", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_code",
      description: "Search text across the active project.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compile_project",
      description: "Compile and syntax-check project files.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "preview_project",
      description: "Build live interactive preview and verify missing assets.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "validate_project",
      description: "Validate compilation, assets, and preview readiness.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "create_checkpoint",
      description: "Save a named checkpoint of the active project.",
      parameters: {
        type: "object",
        properties: { label: { type: "string" } },
        required: ["label"],
      },
    },
  },
];

export interface RunClientSandboxAgentOptions {
  userId: string;
  sessionId: string;
  prompt: string;
  signal: AbortSignal;
  model?: string;
  maxIterations?: number;
  onStatus: (stage: string, steps: string[]) => void;
  onOpenStudio?: () => void;
}

export async function runClientSandboxAgent(
  options: RunClientSandboxAgentOptions,
): Promise<{
  text: string;
  projectId: string | null;
  changedFiles: string[];
  modelUsed: string | null;
}> {
  const engine = getSharedSandboxEngine(options.userId);
  await engine.initialize();
  engine.fs.syncFromStorage();

  const steps: string[] = ["Initializing browser sandbox"];
  const report = (stage: string) => {
    steps.push(stage);
    options.onStatus(stage, steps.slice(-12));
  };
  report("Agent pipeline selected");

  const messages: AgentTurnMessage[] = [
    { role: "system", content: STRUCTURED_ACTION_INSTRUCTIONS },
    { role: "user", content: options.prompt },
  ];

  const changedFiles = new Set<string>();
  const seenCallIds = new Set<string>();
  let activeProjectId = engine.fs.getActiveProjectId();
  let lastModelUsed: string | null = null;
  let lastText = "";
  const maxIter = Math.min(12, Math.max(4, options.maxIterations ?? 10));

  for (let iter = 0; iter < maxIter; iter++) {
    options.signal.throwIfAborted();
    report(iter === 0 ? "Planning project structure" : `Agent step ${iter + 1}`);

    const res = await fetch("/api/runtime", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forge-user": options.userId,
      },
      body: JSON.stringify({
        action: "sandbox_model_turn",
        sessionId: options.sessionId,
        prompt: options.prompt,
        messages,
        tools: SANDBOX_TOOLS,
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
        // Keep status message.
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
    if (!toolCalls.length && actionErrors.length > 0 && iter < maxIter - 1) {
      messages.push({ role: "assistant", content: turn.text ?? "" });
      messages.push({
        role: "user",
        content: `Invalid <orivelo_action> block(s): ${actionErrors.join("; ")}. Please re-emit valid JSON matching the exact schema.`,
      });
      continue;
    }
    if (!toolCalls.length) {
      break;
    }

    messages.push({
      role: "assistant",
      content: turn.text ?? "",
    });

    const toolResults: string[] = [];
    for (const call of toolCalls) {
      options.signal.throwIfAborted();
      if (seenCallIds.has(call.id)) continue;
      seenCallIds.add(call.id);

      const toolName = call.function?.name as SandboxToolName;
      if (!SANDBOX_TOOL_NAMES.includes(toolName)) {
        toolResults.push(`ERROR (${call.function?.name}): Unsupported tool.`);
        continue;
      }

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

      report(`Executing ${toolName}`);
      if (
        toolName === "create_project" ||
        toolName === "create_file" ||
        toolName === "write_file" ||
        toolName === "patch_file"
      ) {
        options.onOpenStudio?.();
      }

      const execRes = await engine.executeTool(
        {
          callId: call.id,
          sessionId: options.sessionId,
          idempotencyKey: `${options.sessionId}:${call.id}`,
          tool: toolName,
          input: parsedInput,
          projectId: activeProjectId ?? undefined,
          timestamp: Date.now(),
        },
        options.signal,
      );

      if (execRes.projectId) activeProjectId = execRes.projectId;
      if (execRes.changedPaths?.length) {
        for (const p of execRes.changedPaths) changedFiles.add(p);
      }
      if (toolName === "validate_project") {
        report(execRes.ok ? "Validation passed" : "Validation detected issues");
      } else if (toolName === "preview_project") {
        report(execRes.ok ? "Live preview ready" : "Preview reported missing assets");
      }

      toolResults.push(
        `[${toolName}] ${execRes.ok ? execRes.output : `ERROR: ${execRes.error ?? "Tool execution failed."}`}`,
      );
    }

    if (toolResults.length > 0) {
      messages.push({
        role: "user",
        content: `[TOOL_RESULTS]\n${toolResults.join("\n")}\n[/TOOL_RESULTS]\nContinue with the next required action, or summarize if validation passed.`,
      });
    }
  }

  await engine.fs.flushAsyncPersistence();

  if (changedFiles.size === 0) {
    throw new Error(
      lastText
        ? `The model responded without creating or modifying any project files: ${lastText.slice(0, 240)}`
        : "No project files were created or modified by the Agent runtime.",
    );
  }

  const finalSummary =
    lastText ||
    `Created/updated ${changedFiles.size} file(s): ${Array.from(changedFiles).join(", ")}.`;
  return {
    text: finalSummary,
    projectId: activeProjectId,
    changedFiles: Array.from(changedFiles),
    modelUsed: lastModelUsed,
  };
}
