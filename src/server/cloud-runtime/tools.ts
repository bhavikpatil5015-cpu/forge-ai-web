/**
 * Orivelo AI — Phase 6.1 Cloud Runtime Tool Contracts
 *
 * Implements all 21 genuine E2B-backed tools prepared for Phase 6.3 custom
 * Orivelo Agent orchestration. Every tool enforces:
 * - Strict Zod input validation
 * - Authenticated user ownership & project isolation
 * - Structured results with operation IDs & duration
 * - Error classification & secret redaction
 * - Idempotency cache for retryable operations
 */

import {
  CLOUD_RUNTIME_STATUS_LABELS,
  cloudRuntimeToolSchemas,
  type CloudRuntimeState,
  type CloudRuntimeToolName,
  type CloudRuntimeUiStatus,
  type CloudToolResult,
} from "../../lib/cloud-runtime/types.ts";
import { redactRuntimeSecrets } from "../../lib/engine/unified-runtime.ts";
import { buildE2BPreviewUrl, E2BError } from "./e2b-adapter.ts";
import { CloudRuntimeManager, type RuntimeContext } from "./cloud-runtime-manager.ts";
import { recordAuditEvent } from "./persistence.ts";
import { probePreviewReady } from "./preview.ts";

const idempotentCache = new Map<string, CloudToolResult>();

function uiStatusFor(
  tool: CloudRuntimeToolName,
  state: CloudRuntimeState,
  errorCategory?: string,
): CloudRuntimeUiStatus {
  if (errorCategory === "quota_exceeded" || errorCategory === "capacity_exhausted") {
    return "Usage Limit Reached";
  }
  if (tool === "install_dependencies" && state === "executing") {
    return "Installing Dependencies";
  }
  return (CLOUD_RUNTIME_STATUS_LABELS[state] ?? "Cloud Runtime Ready") as CloudRuntimeUiStatus;
}

export async function executeCloudRuntimeTool(
  manager: CloudRuntimeManager,
  ctx: RuntimeContext,
  tool: CloudRuntimeToolName,
  rawInput: unknown,
  options?: { idempotencyKey?: string },
): Promise<CloudToolResult> {
  const startedAt = Date.now();
  const operationId = `op_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;

  if (options?.idempotencyKey) {
    const cacheKey = `${ctx.userId}:${tool}:${options.idempotencyKey}`;
    const cached = idempotentCache.get(cacheKey);
    if (cached) return cached;
  }

  let currentState: CloudRuntimeState = "idle";

  const finalize = async (
    result: Omit<CloudToolResult, "operationId" | "tool" | "durationMs" | "statusLabel">,
  ): Promise<CloudToolResult> => {
    const full: CloudToolResult = {
      ...result,
      operationId,
      tool,
      durationMs: Date.now() - startedAt,
      statusLabel: uiStatusFor(tool, result.state, result.error?.category),
    };
    if (options?.idempotencyKey && full.ok) {
      const cacheKey = `${ctx.userId}:${tool}:${options.idempotencyKey}`;
      idempotentCache.set(cacheKey, full);
      if (idempotentCache.size > 300) {
        const oldest = idempotentCache.keys().next().value;
        if (oldest) idempotentCache.delete(oldest);
      }
    }
    await recordAuditEvent(ctx.supabase, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      operationId,
      tool,
      ok: full.ok,
      durationMs: full.durationMs,
      errorCategory: full.error?.category,
    });
    return full;
  };

  try {
    switch (tool) {
      case "create_workspace": {
        const input = cloudRuntimeToolSchemas.create_workspace.parse(rawInput);
        const res = await manager.ensureWorkspace(ctx, {
          template: input.template,
          restoreLatest: input.restoreLatest,
        });
        currentState = res.record.state;
        return finalize({ ok: true, state: currentState, data: res });
      }
      case "get_workspace_status": {
        const input = cloudRuntimeToolSchemas.get_workspace_status.parse(rawInput);
        const res = await manager.getStatus(ctx, input.verifyCapabilities);
        currentState = res.record?.state ?? "idle";
        return finalize({ ok: true, state: currentState, data: res });
      }
      case "list_files": {
        const input = cloudRuntimeToolSchemas.list_files.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const files = await manager.fs!.listFiles(
          handle,
          input.path ?? "",
          input.recursive,
          input.maxEntries,
        );
        return finalize({ ok: true, state: currentState, data: { files } });
      }
      case "read_file": {
        const input = cloudRuntimeToolSchemas.read_file.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const file = await manager.fs!.readFile(
          handle,
          input.path,
          input.encoding,
          input.maxBytes,
        );
        return finalize({
          ok: true,
          state: currentState,
          data: {
            ...file,
            content: input.encoding === "utf8" ? redactRuntimeSecrets(file.content) : file.content,
          },
        });
      }
      case "write_file": {
        const input = cloudRuntimeToolSchemas.write_file.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const written = await manager.fs!.writeFile(
          handle,
          input.path,
          input.content,
          input.encoding,
          input.expectedRevision,
        );
        return finalize({ ok: true, state: currentState, data: written });
      }
      case "patch_file": {
        const input = cloudRuntimeToolSchemas.patch_file.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const patched = await manager.fs!.patchFile(
          handle,
          input.path,
          input.before,
          input.after,
          input.expectedRevision,
        );
        return finalize({ ok: true, state: currentState, data: patched });
      }
      case "create_directory": {
        const input = cloudRuntimeToolSchemas.create_directory.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const created = await manager.fs!.createDirectory(handle, input.path);
        return finalize({ ok: true, state: currentState, data: created });
      }
      case "move_file": {
        const input = cloudRuntimeToolSchemas.move_file.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const moved = await manager.fs!.moveFile(handle, input.from, input.to);
        return finalize({ ok: true, state: currentState, data: moved });
      }
      case "delete_file": {
        const input = cloudRuntimeToolSchemas.delete_file.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const deleted = await manager.fs!.deleteFile(
          handle,
          input.path,
          input.recursive,
          input.authorized,
        );
        return finalize({ ok: true, state: currentState, data: deleted });
      }
      case "search_files": {
        const input = cloudRuntimeToolSchemas.search_files.parse(rawInput);
        const { record, handle } = await manager.getActiveHandle(ctx);
        currentState = record.state;
        const matches = await manager.fs!.searchFiles(
          handle,
          input.query,
          input.path ?? "",
          input.maxMatches,
        );
        return finalize({ ok: true, state: currentState, data: { matches } });
      }
      case "execute_command": {
        const input = cloudRuntimeToolSchemas.execute_command.parse(rawInput);
        const output = await manager.executeCommand(ctx, {
          command: input.command,
          cwd: input.cwd,
          env: input.env,
          timeoutMs: input.timeoutMs,
          background: input.background,
          authorized: input.authorized,
        });
        currentState = "ready";
        return finalize({
          ok: output.exitCode === 0 || (input.background && !output.timedOut && !output.cancelled),
          state: currentState,
          data: output,
          ...(output.exitCode !== 0 && !input.background
            ? {
                error: {
                  category: output.timedOut ? "timeout" : "command_failed",
                  message: output.stderr || `Command exited with code ${output.exitCode}.`,
                  retryable: false,
                },
              }
            : {}),
        });
      }
      case "install_dependencies": {
        const input = cloudRuntimeToolSchemas.install_dependencies.parse(rawInput);
        const res = await manager.installDependencies(ctx, {
          force: input.force,
          packageManager: input.packageManager,
          authorized: input.authorized,
        });
        currentState = "ready";
        const ok = res.skipped || res.output?.exitCode === 0;
        return finalize({
          ok,
          state: currentState,
          data: res,
          ...(!ok
            ? {
                error: {
                  category: "command_failed",
                  message:
                    res.output?.stderr ||
                    `Dependency installation failed (exit ${res.output?.exitCode ?? "?"}).`,
                  retryable: false,
                },
              }
            : {}),
        });
      }
      case "start_dev_server": {
        const input = cloudRuntimeToolSchemas.start_dev_server.parse(rawInput);
        const res = await manager.startDevServer(ctx, {
          command: input.command,
          port: input.port,
          waitForReadyMs: input.waitForReadyMs,
        });
        currentState = res.ready ? "preview_running" : "ready";
        return finalize({
          ok: res.ready,
          state: currentState,
          data: res,
          ...(!res.ready
            ? {
                error: {
                  category: "timeout",
                  message: `Dev server started on port ${res.config.port}, but preview URL did not respond (${res.statusCode ?? "timeout"}).`,
                  retryable: true,
                },
              }
            : {}),
        });
      }
      case "stop_dev_server": {
        cloudRuntimeToolSchemas.stop_dev_server.parse(rawInput);
        const res = await manager.stopDevServer(ctx);
        currentState = "ready";
        return finalize({ ok: true, state: currentState, data: res });
      }
      case "get_preview_url": {
        const input = cloudRuntimeToolSchemas.get_preview_url.parse(rawInput);
        const status = await manager.getStatus(ctx, false);
        const record = status.record;
        if (!record?.sandboxId) {
          return finalize({
            ok: false,
            state: "expired",
            error: {
              category: "session_expired",
              message: "No active sandbox preview available.",
              retryable: true,
            },
          });
        }
        const port = input.port ?? record.previewPort ?? 3000;
        const previewUrl =
          record.previewUrl && !input.port
            ? record.previewUrl
            : buildE2BPreviewUrl(record.sandboxId, port, record.domain ?? undefined);
        const probe = input.verifyReady
          ? await probePreviewReady(previewUrl, 3000)
          : { ready: Boolean(record.previewUrl), statusCode: null };
        currentState = probe.ready ? "preview_running" : record.state;
        return finalize({
          ok: probe.ready,
          state: currentState,
          data: { previewUrl, port, ...probe },
        });
      }
      case "get_process_logs": {
        const input = cloudRuntimeToolSchemas.get_process_logs.parse(rawInput);
        const res = await manager.getProcessLogs(ctx, {
          pid: input.pid,
          tailLines: input.tailLines,
        });
        return finalize({ ok: true, state: "ready", data: res });
      }
      case "cancel_process": {
        const input = cloudRuntimeToolSchemas.cancel_process.parse(rawInput);
        const res = await manager.cancelProcess(ctx, input.pid, input.signal);
        return finalize({ ok: res.cancelled, state: "ready", data: res });
      }
      case "create_checkpoint": {
        const input = cloudRuntimeToolSchemas.create_checkpoint.parse(rawInput);
        const saved = await manager.saveWorkspace(ctx, input.label);
        return finalize({ ok: true, state: "ready", data: saved });
      }
      case "restore_checkpoint": {
        const input = cloudRuntimeToolSchemas.restore_checkpoint.parse(rawInput);
        const restored = await manager.restoreCheckpoint(ctx, input.checkpointId);
        return finalize({ ok: true, state: "ready", data: restored });
      }
      case "save_workspace": {
        const input = cloudRuntimeToolSchemas.save_workspace.parse(rawInput);
        const saved = await manager.saveWorkspace(ctx, input.label ?? "Workspace saved");
        return finalize({ ok: true, state: "ready", data: saved });
      }
      case "terminate_workspace": {
        const input = cloudRuntimeToolSchemas.terminate_workspace.parse(rawInput);
        const terminated = await manager.terminateWorkspace(ctx, input.saveBeforeTerminate);
        return finalize({ ok: true, state: "terminated", data: terminated });
      }
    }
  } catch (err) {
    if (err instanceof E2BError) {
      return finalize({ ok: false, state: currentState === "idle" ? "failed" : currentState, error: err.details });
    }
    const isZod = err instanceof Error && err.name === "ZodError";
    return finalize({
      ok: false,
      state: currentState,
      error: {
        category: isZod ? "validation" : "internal",
        message: isZod
          ? "Invalid tool input parameters."
          : redactRuntimeSecrets(err instanceof Error ? err.message : "Cloud runtime error."),
        retryable: false,
      },
    });
  }
}
