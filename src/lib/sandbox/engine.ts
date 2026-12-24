/**
 * Orivelo AI — Phase 5.4.1 Unified Sandbox Engine
 *
 * Single authoritative execution layer unifying:
 * - Persistent virtual filesystem (`SandboxFilesystem` — OPFS / IndexedDB / memory)
 * - Existing browser runtimes (`RuntimeManager` — QuickJS JS/TS + lazy Pyodide Python)
 * - Existing `buildLivePreview()` multi-file preview compiler
 * - Existing `self-heal.ts` error classification & diagnostics
 * - Existing `UnifiedRuntimeController` (monotonic events, dedupe, cancellation, checkpoints)
 * - Sequential, idempotent, permission-checked execution of all 13 Sandbox tools
 */

import { transform } from "sucrase";
import { analyzeProject } from "../cortex.ts";
import { buildLivePreview, type LivePreviewResult } from "../preview.ts";
import { RuntimeManager } from "../runtime-manager.ts";
import { classifyError } from "../engine/self-heal.ts";
import {
  UnifiedRuntimeController,
  redactRuntimeSecrets,
} from "../engine/unified-runtime.ts";
import {
  SandboxFilesystem,
  getSharedSandboxFilesystem,
} from "./filesystem.ts";
import {
  sandboxToolInputSchemas,
  type SandboxDiagnostics,
  type SandboxEventType,
  type SandboxExecutionEvent,
  type SandboxToolName,
  type SandboxToolRequest,
  type SandboxToolResponse,
} from "./types.ts";

export interface SandboxEngineOptions {
  userId: string;
  filesystem?: SandboxFilesystem;
  runtime?: UnifiedRuntimeController;
  executionManager?: RuntimeManager;
  onEvent?: (event: SandboxExecutionEvent) => void;
  onProjectActivated?: (projectId: string) => void;
}

function makeEventId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function transpileWithSucrase(code: string, path: string): string {
  const isTsx = /\.(?:tsx)$/i.test(path);
  const isJsx = /\.(?:jsx)$/i.test(path);
  const isTs = /\.(?:ts)$/i.test(path);
  if (!isTs && !isTsx && !isJsx) return code;
  const transforms: Array<"typescript" | "jsx"> = [];
  if (isTs || isTsx) transforms.push("typescript");
  if (isJsx || isTsx) transforms.push("jsx");
  return transform(code, { transforms, filePath: path }).code;
}

export class SandboxEngine {
  readonly userId: string;
  readonly fs: SandboxFilesystem;
  readonly runtime: UnifiedRuntimeController;
  readonly executionManager: RuntimeManager;
  private readonly onEvent?: (event: SandboxExecutionEvent) => void;
  private readonly onProjectActivated?: (projectId: string) => void;
  private readonly eventLog: SandboxExecutionEvent[] = [];
  private readonly idempotentResults = new Map<string, SandboxToolResponse>();
  private queue: Promise<unknown> = Promise.resolve();
  private initialized = false;
  private lastPreview: LivePreviewResult | null = null;
  private lastDiagnostics: SandboxDiagnostics | null = null;

  constructor(options: SandboxEngineOptions) {
    this.userId = options.userId;
    this.fs = options.filesystem ?? getSharedSandboxFilesystem(options.userId);
    this.runtime =
      options.runtime ??
      new UnifiedRuntimeController({ userId: options.userId, engine: "cline" });
    this.executionManager = options.executionManager ?? new RuntimeManager();
    this.onEvent = options.onEvent;
    this.onProjectActivated = options.onProjectActivated;
  }

  async initialize(): Promise<{
    backend: string;
    projectCount: number;
    activeProjectId: string | null;
  }> {
    if (this.initialized) {
      return {
        backend: this.fs.getBackend(),
        projectCount: this.fs.listProjects().length,
        activeProjectId: this.fs.getActiveProjectId(),
      };
    }
    const fsInfo = await this.fs.initialize();
    this.runtime.initialize();
    this.initialized = true;
    this.emit("sandbox_initialized", `Sandbox initialized (${fsInfo.backend})`, {
      data: { backend: fsInfo.backend, projectCount: fsInfo.projectCount },
    });
    return {
      backend: fsInfo.backend,
      projectCount: fsInfo.projectCount,
      activeProjectId: this.fs.getActiveProjectId(),
    };
  }

  getEvents(): SandboxExecutionEvent[] {
    return [...this.eventLog];
  }

  getLastPreview(): LivePreviewResult | null {
    return this.lastPreview;
  }

  getLastDiagnostics(): SandboxDiagnostics | null {
    return this.lastDiagnostics;
  }

  /**
   * Executes a typed Sandbox tool request sequentially with idempotency,
   * schema validation, secret redaction, cancellation, and real diagnostics.
   */
  executeTool(
    request: SandboxToolRequest,
    signal?: AbortSignal,
  ): Promise<SandboxToolResponse> {
    const task = this.queue.then(() => this.runToolInternal(request, signal));
    // Keep the sequential chain moving even if one call throws.
    this.queue = task.catch(() => {});
    return task;
  }

  cancelActiveExecution() {
    this.executionManager.cancel();
  }

  compileProject(projectId?: string | null): SandboxDiagnostics {
    const project = this.fs.getProject(projectId);
    if (!project) {
      return {
        ok: false,
        errors: [
          {
            path: "",
            category: "missing_project",
            message: "No active project found.",
          },
        ],
        warnings: [],
        missingAssets: [],
        compiledFiles: [],
        hasPreview: false,
      };
    }
    const errors: SandboxDiagnostics["errors"] = [];
    const warnings: string[] = [];
    const compiledFiles: string[] = [];
    let missingAssets: string[] = [];
    let hasPreview = false;

    for (const file of project.files) {
      if (/\.(?:ts|tsx|jsx)$/i.test(file.path)) {
        try {
          transpileWithSucrase(file.content, file.path);
          compiledFiles.push(file.path);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const classified = classifyError(msg, file.path);
          errors.push({
            path: file.path,
            line: classified.frames[0]?.line,
            category: classified.category,
            message: redactRuntimeSecrets(msg),
          });
        }
      } else if (/\.(?:js|mjs)$/i.test(file.path)) {
        try {
          // Syntax check without executing untrusted code.
          new Function(file.content);
          compiledFiles.push(file.path);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const classified = classifyError(msg, file.path);
          errors.push({
            path: file.path,
            line: classified.frames[0]?.line,
            category: classified.category,
            message: redactRuntimeSecrets(msg),
          });
        }
      } else if (file.path.endsWith(".json")) {
        try {
          JSON.parse(file.content);
          compiledFiles.push(file.path);
        } catch (err) {
          errors.push({
            path: file.path,
            category: "json_syntax",
            message: err instanceof Error ? err.message : "Invalid JSON",
          });
        }
      }
    }

    const analysis = analyzeProject(project.files);
    for (const finding of analysis.findings) {
      if (/syntax|error|invalid|broken/i.test(finding.message)) {
        warnings.push(`${finding.path}: ${finding.message}`);
      }
    }

    if (project.files.some((f) => f.path.endsWith(".html"))) {
      try {
        const previewRes = buildLivePreview(project.files, {
          transpile: transpileWithSucrase,
        });
        this.lastPreview = previewRes;
        hasPreview = true;
        missingAssets = previewRes.missing;
        warnings.push(...previewRes.warnings);
        for (const asset of previewRes.missing) {
          errors.push({
            path: previewRes.entryPath,
            category: "missing_asset",
            message: `Missing referenced asset: ${asset}`,
          });
        }
      } catch (err) {
        errors.push({
          path: "index.html",
          category: "preview_error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const diagnostics: SandboxDiagnostics = {
      ok: errors.length === 0,
      errors,
      warnings,
      missingAssets,
      compiledFiles,
      hasPreview,
    };
    this.lastDiagnostics = diagnostics;
    this.emit("compile_completed", `Compiled ${compiledFiles.length} file(s)`, {
      projectId: project.id,
      data: { ok: diagnostics.ok, errorCount: errors.length, hasPreview },
    });
    return diagnostics;
  }

  buildPreview(projectId?: string | null): LivePreviewResult {
    const project = this.fs.getProject(projectId);
    if (!project) {
      throw new Error("No active project found.");
    }
    const result = buildLivePreview(project.files, {
      transpile: transpileWithSucrase,
    });
    this.lastPreview = result;
    this.emit("preview_updated", `Preview updated (${result.entryPath})`, {
      projectId: project.id,
      data: { missingCount: result.missing.length, hasJS: result.hasJS },
    });
    return result;
  }

  dispose() {
    this.executionManager.cancel();
    this.runtime.dispose();
  }

  private async runToolInternal(
    request: SandboxToolRequest,
    signal?: AbortSignal,
  ): Promise<SandboxToolResponse> {
    const startedAt = Date.now();
    const idempotencyKey = request.idempotencyKey ?? `${request.sessionId}:${request.callId}`;
    const cached = this.idempotentResults.get(idempotencyKey);
    if (cached) {
      return cached;
    }
    if (signal?.aborted) {
      return {
        callId: request.callId,
        sessionId: request.sessionId,
        tool: request.tool,
        ok: false,
        output: "",
        error: "Tool execution cancelled.",
        durationMs: Date.now() - startedAt,
      };
    }

    await this.initialize();
    this.emit("tool_requested", `Running ${request.tool}`, {
      projectId: request.projectId ?? this.fs.getActiveProjectId() ?? undefined,
      tool: request.tool,
    });

    const finalize = (res: SandboxToolResponse): SandboxToolResponse => {
      const done = { ...res, durationMs: Date.now() - startedAt };
      this.idempotentResults.set(idempotencyKey, done);
      if (this.idempotentResults.size > 300) {
        const oldest = this.idempotentResults.keys().next().value;
        if (oldest) this.idempotentResults.delete(oldest);
      }
      this.emit(done.ok ? "tool_executed" : "error_detected", `${done.tool}: ${done.ok ? "ok" : done.error}`, {
        projectId: done.projectId ?? this.fs.getActiveProjectId() ?? undefined,
        tool: done.tool,
        data: { ok: done.ok, durationMs: done.durationMs },
      });
      return done;
    };

    try {
      const projectId = request.projectId ?? undefined;
      switch (request.tool) {
        case "create_project": {
          const parsed = sandboxToolInputSchemas.create_project.parse(request.input);
          const created = this.fs.createProject(parsed.name, parsed.template);
          this.onProjectActivated?.(created.id);
          this.emit("project_created", `Created project "${created.name}"`, {
            projectId: created.id,
            tool: "create_project",
            data: { name: created.name, template: created.template, files: created.files.map((f) => f.path) },
          });
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: created.id,
            changedPaths: created.files.map((f) => f.path),
            output: JSON.stringify({
              projectId: created.id,
              name: created.name,
              template: created.template,
              files: created.files.map((f) => f.path),
            }),
          });
        }
        case "list_files": {
          const parsed = sandboxToolInputSchemas.list_files.parse(request.input);
          const files = this.fs.listFiles(projectId, parsed.prefix);
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: JSON.stringify(files),
          });
        }
        case "read_file": {
          const parsed = sandboxToolInputSchemas.read_file.parse(request.input);
          const file = this.fs.readFile(parsed.path, projectId);
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: redactRuntimeSecrets(file.content),
          });
        }
        case "create_file": {
          const parsed = sandboxToolInputSchemas.create_file.parse(request.input);
          const res = this.fs.createFile(parsed.path, parsed.content, projectId);
          this.emit(
            res.action === "created" ? "file_created" : "file_modified",
            `${res.action === "created" ? "Created" : "Updated"} ${res.path}`,
            { projectId: this.fs.getActiveProjectId() ?? undefined, path: res.path, tool: "create_file" },
          );
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            changedPaths: [res.path],
            output: `${res.action === "created" ? "Created" : "Updated"} ${res.path} (rev ${res.revision})`,
          });
        }
        case "write_file": {
          const parsed = sandboxToolInputSchemas.write_file.parse(request.input);
          const res = this.fs.writeFile(parsed.path, parsed.content, projectId);
          this.emit(
            res.action === "created" ? "file_created" : "file_modified",
            `${res.action === "created" ? "Created" : "Wrote"} ${res.path}`,
            { projectId: this.fs.getActiveProjectId() ?? undefined, path: res.path, tool: "write_file" },
          );
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            changedPaths: [res.path],
            output: `${res.action === "created" ? "Created" : "Updated"} ${res.path} (rev ${res.revision})`,
          });
        }
        case "patch_file": {
          const parsed = sandboxToolInputSchemas.patch_file.parse(request.input);
          const res = this.fs.patchFile(parsed.path, parsed.before, parsed.content, projectId);
          this.emit("file_modified", `Patched ${res.path}`, {
            projectId: this.fs.getActiveProjectId() ?? undefined,
            path: res.path,
            tool: "patch_file",
          });
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            changedPaths: [res.path],
            output: `Patched ${res.path} (rev ${res.revision})`,
          });
        }
        case "search_code": {
          const parsed = sandboxToolInputSchemas.search_code.parse(request.input);
          const matches = this.fs.searchCode(parsed.query, projectId, parsed.maxMatches);
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: JSON.stringify(matches),
          });
        }
        case "execute_script": {
          const parsed = sandboxToolInputSchemas.execute_script.parse(request.input);
          const file = this.fs.readFile(parsed.path, projectId);
          const onAbort = () => this.executionManager.cancel();
          signal?.addEventListener("abort", onAbort, { once: true });
          try {
            const exec = await this.executionManager.execute(
              { path: file.path, content: file.content, updatedAt: file.updatedAt },
              parsed.stdin ?? "",
              (line) => {
                this.emit("runtime_output", redactRuntimeSecrets(line), {
                  projectId: this.fs.getActiveProjectId() ?? undefined,
                  path: file.path,
                });
              },
            );
            return finalize({
              callId: request.callId,
              sessionId: request.sessionId,
              tool: request.tool,
              ok: exec.exitCode === 0,
              projectId: this.fs.getActiveProjectId() ?? undefined,
              output: redactRuntimeSecrets(
                JSON.stringify({
                  exitCode: exec.exitCode,
                  stdout: exec.stdout,
                  stderr: exec.stderr,
                  durationMs: exec.durationMs,
                  truncated: exec.truncated,
                }),
              ),
              ...(exec.exitCode !== 0 && exec.stderr
                ? { error: redactRuntimeSecrets(exec.stderr.slice(0, 1000)) }
                : {}),
            });
          } finally {
            signal?.removeEventListener("abort", onAbort);
          }
        }
        case "compile_project": {
          sandboxToolInputSchemas.compile_project.parse(request.input);
          const diag = this.compileProject(projectId);
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: diag.ok,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: JSON.stringify(diag),
            ...(diag.ok ? {} : { error: diag.errors.map((e) => `${e.path}: ${e.message}`).join("; ") }),
          });
        }
        case "preview_project": {
          sandboxToolInputSchemas.preview_project.parse(request.input);
          const prev = this.buildPreview(projectId);
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: prev.missing.length === 0,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: JSON.stringify({
              entryPath: prev.entryPath,
              hasJS: prev.hasJS,
              missing: prev.missing,
              warnings: prev.warnings,
            }),
            ...(prev.missing.length > 0
              ? { error: `Missing preview resources: ${prev.missing.join(", ")}` }
              : {}),
          });
        }
        case "validate_project": {
          sandboxToolInputSchemas.validate_project.parse(request.input);
          const diag = this.compileProject(projectId);
          this.emit(
            "validation_completed",
            diag.ok
              ? `Validation passed (${diag.compiledFiles.length} compiled)`
              : `Validation found ${diag.errors.length} error(s)`,
            {
              projectId: this.fs.getActiveProjectId() ?? undefined,
              tool: "validate_project",
              data: { ok: diag.ok, errorCount: diag.errors.length },
            },
          );
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: diag.ok,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: JSON.stringify(diag),
            ...(diag.ok ? {} : { error: diag.errors.map((e) => `${e.path}: ${e.message}`).join("; ") }),
          });
        }
        case "create_checkpoint": {
          const parsed = sandboxToolInputSchemas.create_checkpoint.parse(request.input);
          const cp = this.fs.createCheckpoint(parsed.label, projectId);
          this.emit("checkpoint_created", `Checkpoint saved: ${cp.label}`, {
            projectId: this.fs.getActiveProjectId() ?? undefined,
            tool: "create_checkpoint",
            data: { checkpointId: cp.id },
          });
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            output: JSON.stringify({ checkpointId: cp.id, label: cp.label }),
          });
        }
        case "rollback_checkpoint": {
          const parsed = sandboxToolInputSchemas.rollback_checkpoint.parse(request.input);
          const res = this.fs.rollbackCheckpoint(parsed.checkpointId, projectId);
          this.emit("checkpoint_restored", `Rolled back to checkpoint`, {
            projectId: this.fs.getActiveProjectId() ?? undefined,
            tool: "rollback_checkpoint",
            data: { restoredFiles: res.restoredFiles.length },
          });
          return finalize({
            callId: request.callId,
            sessionId: request.sessionId,
            tool: request.tool,
            ok: true,
            projectId: this.fs.getActiveProjectId() ?? undefined,
            changedPaths: res.restoredFiles,
            output: JSON.stringify(res),
          });
        }
      }
    } catch (err) {
      return finalize({
        callId: request.callId,
        sessionId: request.sessionId,
        tool: request.tool,
        ok: false,
        output: "",
        error: redactRuntimeSecrets(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  private emit(
    type: SandboxEventType,
    message: string,
    extra?: {
      projectId?: string;
      path?: string;
      tool?: SandboxToolName;
      data?: Record<string, unknown>;
    },
  ) {
    const evt: SandboxExecutionEvent = {
      id: makeEventId(),
      type,
      timestamp: Date.now(),
      message: redactRuntimeSecrets(message),
      ...extra,
    };
    this.eventLog.push(evt);
    if (this.eventLog.length > 250) {
      this.eventLog.splice(0, this.eventLog.length - 250);
    }
    this.onEvent?.(evt);
  }
}

const engineRegistry = new Map<string, SandboxEngine>();

export function getSharedSandboxEngine(userId: string): SandboxEngine {
  const existing = engineRegistry.get(userId);
  if (existing) return existing;
  const engine = new SandboxEngine({ userId });
  engineRegistry.set(userId, engine);
  return engine;
}
