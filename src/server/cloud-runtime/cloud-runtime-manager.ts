/**
 * Orivelo AI — Phase 6.1 Centralized CloudRuntimeManager
 *
 * Orchestrates the complete E2B Cloud Linux sandbox lifecycle:
 *   idle -> provisioning -> initializing -> restoring -> ready ->
 *   executing -> preview_running -> saving -> disconnected ->
 *   expired -> failed -> terminated
 *
 * Key guarantees:
 * - Persistent Supabase coordination & atomic ownership checks (never relies
 *   exclusively on Cloudflare isolate-local memory).
 * - Strict E2B Hobby plan resource & usage budget enforcement.
 * - Automatic reconnect, restore from durable checkpoint, save-before-expire,
 *   and idle shutdown.
 * - Never exposes `E2B_API_KEY` or `envdAccessToken` to callers or browsers.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EMPTY_SANDBOX_CAPABILITIES,
  type CloudBudgetConfig,
  type CloudBudgetStatus,
  type CloudExecutionOutput,
  type CloudRuntimeState,
  type CloudSandboxRecord,
  type DetectedDependencies,
  type DetectedPreviewConfig,
} from "../../lib/cloud-runtime/types.ts";
import {
  buildE2BPreviewUrl,
  E2BAdapter,
  E2BError,
  getE2BConfig,
  shellQuote,
} from "./e2b-adapter.ts";
import {
  evaluateBudgetStatus,
  estimateComputeSeconds,
  getCloudBudgetConfig,
  isApproachingExpiry,
  isIdlePastThreshold,
} from "./budget.ts";
import { CloudFilesystemEngine, type SandboxHandle } from "./filesystem.ts";
import { detectDependencies, isHighRiskCommand } from "./dependencies.ts";
import { detectPreviewConfig, probePreviewReady } from "./preview.ts";
import {
  acquireSandboxSlot,
  checkAndRecordUsage,
  getActiveSandboxCounts,
  getSandboxRecord,
  loadCloudCheckpoint,
  saveCloudCheckpoint,
  transitionSandboxState,
} from "./persistence.ts";

export interface RuntimeContext {
  userId: string;
  projectId: string;
  supabase: SupabaseClient | null;
  /** Server-only service_role client for privileged atomic RPCs (acquire, transition, usage). */
  adminSupabase?: SupabaseClient | null;
}

export class CloudRuntimeManager {
  private readonly adapter: E2BAdapter | null;
  readonly fs: CloudFilesystemEngine | null;
  readonly budgetConfig: CloudBudgetConfig;
  // In-isolate token cache only (never serialized to browser or DB).
  private readonly envdTokens = new Map<string, string>();
  private readonly lockfileHashes = new Map<string, string>();
  private readonly processLogs = new Map<string, string>();

  constructor(options?: {
    adapter?: E2BAdapter | null;
    budgetConfig?: CloudBudgetConfig;
  }) {
    if (options && "adapter" in options) {
      this.adapter = options.adapter ?? null;
    } else {
      const cfg = getE2BConfig();
      this.adapter = cfg ? new E2BAdapter({ config: cfg }) : null;
    }
    this.fs = this.adapter ? new CloudFilesystemEngine(this.adapter) : null;
    this.budgetConfig = options?.budgetConfig ?? getCloudBudgetConfig();
  }

  get configured(): boolean {
    return this.adapter !== null;
  }

  private requireAdapter(): { adapter: E2BAdapter; fs: CloudFilesystemEngine } {
    if (!this.adapter || !this.fs) {
      throw new E2BError({
        category: "unconfigured",
        message: "E2B_API_KEY is not configured in this server environment.",
        retryable: false,
      });
    }
    return { adapter: this.adapter, fs: this.fs };
  }

  private buildHandle(record: CloudSandboxRecord): SandboxHandle {
    if (!record.sandboxId) {
      throw new E2BError({
        category: "session_expired",
        message: "No active cloud sandbox is attached to this workspace.",
        retryable: true,
      });
    }
    return {
      sandboxId: record.sandboxId,
      domain: record.domain,
      envdAccessToken: this.envdTokens.get(record.sandboxId),
      workspaceRoot: record.workspaceRoot || "/home/user/workspace",
    };
  }

  async getBudgetStatus(ctx: RuntimeContext): Promise<CloudBudgetStatus> {
    const rpcClient = ctx.adminSupabase ?? null;
    const counts = await getActiveSandboxCounts(rpcClient ?? ctx.supabase, ctx.userId);
    const usage = await checkAndRecordUsage(rpcClient, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      sandboxId: null,
      computeSeconds: 0,
      operation: "status_check",
      dailyLimitSeconds: this.budgetConfig.dailyComputeLimitSeconds,
      monthlyLimitSeconds: this.budgetConfig.monthlyComputeLimitSeconds,
    });
    return evaluateBudgetStatus({
      config: this.budgetConfig,
      dailyUsedSeconds: usage.dailyUsed,
      monthlyUsedSeconds: usage.monthlyUsed,
      activeGlobalCount: counts.global,
      activeUserCount: counts.user,
    });
  }

  async getStatus(
    ctx: RuntimeContext,
    verifyCapabilities = false,
  ): Promise<{
    configured: boolean;
    record: CloudSandboxRecord | null;
    budget: CloudBudgetStatus;
    persistenceMode: "supabase" | "memory-only";
  }> {
    const [{ record, persistenceMode }, budget] = await Promise.all([
      getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId),
      this.getBudgetStatus(ctx),
    ]);

    if (record && record.sandboxId && verifyCapabilities && this.adapter) {
      try {
        if (!this.envdTokens.has(record.sandboxId)) {
          const live = await this.adapter.getSandbox(record.sandboxId);
          if (live.envdAccessToken) {
            this.envdTokens.set(live.sandboxId, live.envdAccessToken);
          }
        }
        const handle = this.buildHandle(record);
        const caps = await this.adapter.verifyCapabilities(handle);
        await transitionSandboxState(ctx.adminSupabase ?? null, {
          userId: ctx.userId,
          projectId: ctx.projectId,
          state: record.state,
          capabilities: caps,
        });
        record.capabilities = caps;
      } catch {
        // Keep existing capabilities honestly if probe fails.
      }
    }

    return { configured: this.configured, record, budget, persistenceMode };
  }

  /**
   * Ensures a real, authenticated, initialized E2B sandbox exists for this
   * user's project. Automatically reconnects, restores checkpoints, or
   * provisions a new sandbox while enforcing Hobby plan limits.
   */
  async ensureWorkspace(
    ctx: RuntimeContext,
    options: { template?: string; restoreLatest?: boolean } = {},
  ): Promise<{ record: CloudSandboxRecord; created: boolean; restoredFiles: number }> {
    const { adapter, fs } = this.requireAdapter();
    const { record: existing } = await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId);

    // 1. Check if existing sandbox is still alive and can be reused.
    if (existing?.sandboxId) {
      if (isIdlePastThreshold(existing.lastActivityAt, this.budgetConfig.idleShutdownSeconds)) {
        await this.terminateWorkspace(ctx, true);
      } else if (isApproachingExpiry(existing.expiresAt)) {
        await this.saveWorkspace(ctx, "Auto-checkpoint before session expiry");
        await transitionSandboxState(ctx.adminSupabase ?? null, {
          userId: ctx.userId,
          projectId: ctx.projectId,
          state: "expired",
        });
      } else {
        try {
          const live = await adapter.getSandbox(existing.sandboxId);
          if (live.state === "running") {
            if (live.envdAccessToken) {
              this.envdTokens.set(live.sandboxId, live.envdAccessToken);
            }
            const nextState: CloudRuntimeState =
              existing.previewUrl ? "preview_running" : "ready";
            await transitionSandboxState(ctx.adminSupabase ?? null, {
              userId: ctx.userId,
              projectId: ctx.projectId,
              state: nextState,
              domain: live.domain,
            });
            const updated = (await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId)).record ?? existing;
            return { record: updated, created: false, restoredFiles: 0 };
          }
        } catch (err) {
          if (err instanceof E2BError && err.details.category === "not_found") {
            await transitionSandboxState(ctx.adminSupabase ?? null, {
              userId: ctx.userId,
              projectId: ctx.projectId,
              state: "expired",
            });
          } else {
            await transitionSandboxState(ctx.adminSupabase ?? null, {
              userId: ctx.userId,
              projectId: ctx.projectId,
              state: "disconnected",
            });
          }
        }
      }
    }

    // 2. Enforce daily/monthly budget before provisioning.
    const budget = await this.getBudgetStatus(ctx);
    if (budget.budgetExceeded) {
      throw new E2BError({
        category: "quota_exceeded",
        message: budget.reason ?? "Usage budget limit reached. Provisioning paused.",
        retryable: false,
      });
    }

    // 3. Atomic slot acquisition (prevents duplicate provisioning & honors concurrency caps).
    const templateId = options.template || this.budgetConfig.defaultTemplate;
    const slot = await acquireSandboxSlot(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      templateId,
      maxGlobal: this.budgetConfig.maxConcurrentGlobal,
      maxPerUser: this.budgetConfig.maxConcurrentPerUser,
    });

    if (!slot.acquired) {
      if (slot.reason === "already_active" && slot.sandboxId) {
        const current = (await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId)).record;
        if (current) {
          return { record: current, created: false, restoredFiles: 0 };
        }
      }
      throw new E2BError({
        category: "capacity_exhausted",
        message:
          slot.reason === "global_capacity_exhausted"
            ? `All ${this.budgetConfig.maxConcurrentGlobal} concurrent cloud sandboxes are currently in use. Please wait and retry.`
            : `Your account already has ${this.budgetConfig.maxConcurrentPerUser} active cloud sandbox.`,
        retryable: true,
      });
    }

    // 4. Provision real E2B sandbox.
    const provisionStartedAt = Date.now();
    let createdSandboxId: string | null = null;
    try {
      const info = await adapter.createSandbox({
        templateId,
        timeoutSeconds: this.budgetConfig.maxSessionSeconds,
        metadata: {
          orivelo_user: ctx.userId.slice(0, 36),
          orivelo_project: ctx.projectId.slice(0, 64),
        },
      });
      createdSandboxId = info.sandboxId;
      if (info.envdAccessToken) {
        this.envdTokens.set(info.sandboxId, info.envdAccessToken);
      }

      const startedAtMs = info.startedAt ? Date.parse(info.startedAt) : Date.now();
      const expiresAtMs = info.endAt
        ? Date.parse(info.endAt)
        : startedAtMs + this.budgetConfig.maxSessionSeconds * 1000;

      await transitionSandboxState(ctx.adminSupabase ?? null, {
        userId: ctx.userId,
        projectId: ctx.projectId,
        state: "initializing",
        sandboxId: info.sandboxId,
        domain: info.domain,
        startedAt: startedAtMs,
        expiresAt: expiresAtMs,
      });

      const handle: SandboxHandle = {
        sandboxId: info.sandboxId,
        domain: info.domain,
        envdAccessToken: info.envdAccessToken,
        workspaceRoot: "/home/user/workspace",
      };

      const ready = await adapter.waitForReady(handle, 20_000);
      if (!ready) {
        throw new E2BError({
          category: "timeout",
          message: `Cloud sandbox ${info.sandboxId} started, but execution daemon (envd) did not become ready within 20s.`,
          retryable: true,
        });
      }

      await fs.ensureWorkspace(handle);
      const capabilities = await adapter.verifyCapabilities(handle);

      // 5. Restore latest durable checkpoint when requested.
      let restoredFiles = 0;
      if (options.restoreLatest !== false) {
        await transitionSandboxState(ctx.adminSupabase ?? null, {
          userId: ctx.userId,
          projectId: ctx.projectId,
          state: "restoring",
          capabilities,
        });
        const checkpoint = await loadCloudCheckpoint(ctx.supabase, ctx.userId, ctx.projectId);
        if (checkpoint && Object.keys(checkpoint.files).length > 0) {
          const restored = await fs.restoreFromSnapshot(handle, checkpoint.files);
          restoredFiles = restored.length;
        }
      }

      await transitionSandboxState(ctx.adminSupabase ?? null, {
        userId: ctx.userId,
        projectId: ctx.projectId,
        state: "ready",
        capabilities,
      });

      await checkAndRecordUsage(ctx.adminSupabase ?? null, {
        userId: ctx.userId,
        projectId: ctx.projectId,
        sandboxId: info.sandboxId,
        computeSeconds: estimateComputeSeconds(Date.now() - provisionStartedAt),
        operation: "provision",
        dailyLimitSeconds: this.budgetConfig.dailyComputeLimitSeconds,
        monthlyLimitSeconds: this.budgetConfig.monthlyComputeLimitSeconds,
      });

      const finalRecord = (await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId)).record;
      return {
        record: finalRecord ?? {
          id: crypto.randomUUID(),
          userId: ctx.userId,
          projectId: ctx.projectId,
          sandboxId: info.sandboxId,
          templateId,
          state: "ready",
          domain: info.domain,
          workspaceRoot: "/home/user/workspace",
          previewPort: null,
          previewUrl: null,
          previewPid: null,
          startedAt: startedAtMs,
          expiresAt: expiresAtMs,
          lastActivityAt: Date.now(),
          lastSavedAt: null,
          lastCheckpointId: null,
          capabilities: capabilities ?? { ...EMPTY_SANDBOX_CAPABILITIES },
          estimatedComputeSeconds: 0,
          error: null,
          revision: slot.revision,
        },
        created: true,
        restoredFiles,
      };
    } catch (err) {
      // Clean up partially initialized sandboxes immediately to avoid leaking compute.
      if (createdSandboxId) {
        await adapter.killSandbox(createdSandboxId).catch(() => {});
        this.envdTokens.delete(createdSandboxId);
      }
      const msg = err instanceof Error ? err.message : "Failed to provision cloud sandbox.";
      await transitionSandboxState(ctx.adminSupabase ?? null, {
        userId: ctx.userId,
        projectId: ctx.projectId,
        state: "failed",
        previewUrl: null,
        previewPid: null,
        error: msg,
      });
      throw err;
    }
  }

  async executeCommand(
    ctx: RuntimeContext,
    params: {
      command: string;
      cwd?: string;
      env?: Record<string, string>;
      timeoutMs?: number;
      background?: boolean;
      authorized?: boolean;
    },
  ): Promise<CloudExecutionOutput> {
    const risk = isHighRiskCommand(params.command);
    if (risk.risk && !params.authorized) {
      throw new E2BError({
        category: "forbidden",
        message: risk.reason ?? "Command requires explicit user authorization.",
        retryable: false,
      });
    }

    const { adapter } = this.requireAdapter();
    const { record } = await this.ensureWorkspace(ctx);
    const handle = this.buildHandle(record);

    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: "executing",
    });

    const cwd = params.cwd
      ? `${handle.workspaceRoot}/${params.cwd.replace(/^\/+/, "")}`
      : handle.workspaceRoot;

    const finalCmd = params.background
      ? `nohup bash -lc ${shellQuote(params.command)} > /tmp/orivelo-bg.log 2>&1 & echo $!`
      : params.command;

    const output = await adapter.runCommand(handle, {
      command: finalCmd,
      cwd,
      env: params.env,
      timeoutMs: params.timeoutMs,
    });

    if (output.pid) {
      const key = `${ctx.userId}:${ctx.projectId}:${output.pid}`;
      this.processLogs.set(key, `${output.stdout}\n${output.stderr}`.trim());
    }

    await checkAndRecordUsage(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      sandboxId: record.sandboxId,
      computeSeconds: estimateComputeSeconds(output.durationMs),
      operation: "execute_command",
      dailyLimitSeconds: this.budgetConfig.dailyComputeLimitSeconds,
      monthlyLimitSeconds: this.budgetConfig.monthlyComputeLimitSeconds,
    });

    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: record.previewUrl ? "preview_running" : "ready",
    });

    return output;
  }

  private async readManifestsForDetection(
    fs: CloudFilesystemEngine,
    handle: SandboxHandle,
  ): Promise<Array<{ path: string; content: string }>> {
    const manifestSet = new Set([
      "package.json",
      "pnpm-lock.yaml",
      "package-lock.json",
      "yarn.lock",
      "requirements.txt",
      "pyproject.toml",
      "index.html",
      "vite.config.js",
      "vite.config.ts",
      "next.config.js",
      "next.config.ts",
      "next.config.mjs",
      "app.py",
      "main.py",
      "server.js",
      "index.js",
    ]);
    const entries = await fs.listFiles(handle, "", false, 60);
    const out: Array<{ path: string; content: string }> = [];
    for (const entry of entries) {
      if (entry.type !== "file" || !manifestSet.has(entry.name)) continue;
      try {
        const file = await fs.readFile(handle, entry.name, "utf8", 256 * 1024);
        out.push({ path: entry.name, content: file.content });
      } catch {
        // Skip unreadable manifest.
      }
    }
    return out;
  }

  async installDependencies(
    ctx: RuntimeContext,
    options: { force?: boolean; packageManager?: "npm" | "pnpm" | "yarn" | "pip"; authorized?: boolean } = {},
  ): Promise<{
    detected: DetectedDependencies;
    skipped: boolean;
    output?: CloudExecutionOutput;
  }> {
    const { fs } = this.requireAdapter();
    const { record } = await this.ensureWorkspace(ctx);
    const handle = this.buildHandle(record);
    const files = await this.readManifestsForDetection(fs, handle);
    const detected = await detectDependencies(files, options.packageManager);

    if (!detected.installCommand || !detected.lockfileHash) {
      return { detected, skipped: true };
    }

    const cacheKey = `${ctx.userId}:${ctx.projectId}`;
    if (!options.force && this.lockfileHashes.get(cacheKey) === detected.lockfileHash) {
      return { detected, skipped: true };
    }

    const output = await this.executeCommand(ctx, {
      command: detected.installCommand,
      timeoutMs: 180_000,
      authorized: options.authorized,
    });

    if (output.exitCode === 0) {
      this.lockfileHashes.set(cacheKey, detected.lockfileHash);
    }

    return { detected, skipped: false, output };
  }

  async startDevServer(
    ctx: RuntimeContext,
    options: { command?: string; port?: number; waitForReadyMs?: number } = {},
  ): Promise<{
    config: DetectedPreviewConfig;
    previewUrl: string;
    pid: number | null;
    ready: boolean;
    statusCode: number | null;
  }> {
    const { fs, adapter } = this.requireAdapter();
    const { record } = await this.ensureWorkspace(ctx);
    const handle = this.buildHandle(record);
    const files = await this.readManifestsForDetection(fs, handle);
    const config = detectPreviewConfig(files, {
      command: options.command,
      port: options.port,
    });

    // Stop prior preview server cleanly if one is running.
    if (record.previewPid) {
      await adapter.sendSignal(handle, record.previewPid, "SIGTERM").catch(() => {});
    }

    const logFile = "/tmp/orivelo-dev-server.log";
    const startCmd = `nohup bash -lc ${shellQuote(config.command)} > ${logFile} 2>&1 & echo $!`;
    const launch = await adapter.runCommand(handle, {
      command: startCmd,
      cwd: handle.workspaceRoot,
      timeoutMs: 15_000,
    });
    const pidVal = Number(launch.stdout.trim().split("\n").pop());
    const pid = Number.isFinite(pidVal) && pidVal > 0 ? pidVal : null;

    const previewUrl = buildE2BPreviewUrl(
      handle.sandboxId,
      config.port,
      handle.domain ?? adapter.domain,
    );

    const maxWait = Math.min(options.waitForReadyMs ?? 12_000, 20_000);
    const deadline = Date.now() + maxWait;
    let ready = false;
    let statusCode: number | null = null;
    let probeAttempts = 0;

    while (Date.now() < deadline && probeAttempts < 8) {
      probeAttempts++;
      const probe = await probePreviewReady(previewUrl, 2500);
      if (probe.ready) {
        ready = true;
        statusCode = probe.statusCode;
        break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: ready ? "preview_running" : "ready",
      previewPort: config.port,
      previewUrl: ready ? previewUrl : null,
      previewPid: pid,
    });

    return { config, previewUrl, pid, ready, statusCode };
  }

  async stopDevServer(ctx: RuntimeContext): Promise<{ stopped: boolean }> {
    const { adapter } = this.requireAdapter();
    const { record } = await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId);
    if (!record?.sandboxId) return { stopped: false };
    const handle = this.buildHandle(record);
    if (record.previewPid) {
      await adapter.sendSignal(handle, record.previewPid, "SIGTERM").catch(() => {});
    }
    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: "ready",
      previewUrl: null,
      previewPid: null,
    });
    return { stopped: true };
  }

  async getProcessLogs(
    ctx: RuntimeContext,
    options: { pid?: number; tailLines?: number } = {},
  ): Promise<{ logs: string }> {
    const { adapter } = this.requireAdapter();
    const { record } = await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId);
    if (!record?.sandboxId) {
      return { logs: "" };
    }
    if (options.pid) {
      const cached = this.processLogs.get(`${ctx.userId}:${ctx.projectId}:${options.pid}`);
      if (cached) return { logs: cached };
    }
    const lines = Math.max(1, Math.min(options.tailLines ?? 100, 1000));
    const handle = this.buildHandle(record);
    const out = await adapter.runCommand(handle, {
      command: `tail -n ${lines} /tmp/orivelo-dev-server.log /tmp/orivelo-bg.log 2>/dev/null || true`,
      cwd: handle.workspaceRoot,
      timeoutMs: 10_000,
    });
    return { logs: out.stdout };
  }

  async cancelProcess(
    ctx: RuntimeContext,
    pid: number,
    signal: "SIGINT" | "SIGTERM" | "SIGKILL" = "SIGTERM",
  ): Promise<{ cancelled: boolean }> {
    const { adapter } = this.requireAdapter();
    const { record } = await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId);
    if (!record?.sandboxId) return { cancelled: false };
    const handle = this.buildHandle(record);
    const ok = await adapter.sendSignal(handle, pid, signal);
    return { cancelled: ok };
  }

  async saveWorkspace(
    ctx: RuntimeContext,
    label = "Autosave checkpoint",
  ): Promise<{ checkpointId: string; fileCount: number; totalBytes: number; persistenceMode: string }> {
    const { fs } = this.requireAdapter();
    const { record } = await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId);
    if (!record?.sandboxId) {
      throw new E2BError({
        category: "session_expired",
        message: "No active cloud sandbox to save.",
        retryable: false,
      });
    }
    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: "saving",
    });
    const handle = this.buildHandle(record);
    const files = await fs.snapshotForPersistence(handle);
    const saved = await saveCloudCheckpoint(ctx.supabase, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      label,
      files,
      revision: record.revision,
    });
    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: record.previewUrl ? "preview_running" : "ready",
      lastCheckpointId: saved.checkpointId,
    });
    return saved;
  }

  async restoreCheckpoint(
    ctx: RuntimeContext,
    checkpointId: string,
  ): Promise<{ restoredFiles: string[] }> {
    const checkpoint = await loadCloudCheckpoint(
      ctx.supabase,
      ctx.userId,
      ctx.projectId,
      checkpointId,
    );
    if (!checkpoint) {
      throw new E2BError({
        category: "not_found",
        message: `Checkpoint not found: ${checkpointId}`,
        retryable: false,
      });
    }
    const { fs } = this.requireAdapter();
    const { record } = await this.ensureWorkspace(ctx, { restoreLatest: false });
    const handle = this.buildHandle(record);
    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: "restoring",
    });
    const restoredFiles = await fs.restoreFromSnapshot(handle, checkpoint.files);
    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: "ready",
      lastCheckpointId: checkpoint.id,
    });
    return { restoredFiles };
  }

  async terminateWorkspace(
    ctx: RuntimeContext,
    saveBeforeTerminate = true,
  ): Promise<{ terminated: boolean; savedCheckpointId: string | null }> {
    const { record } = await getSandboxRecord(ctx.supabase, ctx.userId, ctx.projectId);
    if (!record?.sandboxId) {
      return { terminated: true, savedCheckpointId: null };
    }
    let savedCheckpointId: string | null = null;
    if (saveBeforeTerminate && this.fs) {
      try {
        const saved = await this.saveWorkspace(ctx, "Saved before terminate");
        savedCheckpointId = saved.checkpointId;
      } catch {
        // Proceed to terminate cleanly even if sandbox is already unresponsive.
      }
    }
    if (this.adapter) {
      await this.adapter.killSandbox(record.sandboxId).catch(() => {});
    }
    this.envdTokens.delete(record.sandboxId);
    await transitionSandboxState(ctx.adminSupabase ?? null, {
      userId: ctx.userId,
      projectId: ctx.projectId,
      state: "terminated",
      previewUrl: null,
      previewPid: null,
      lastCheckpointId: savedCheckpointId ?? record.lastCheckpointId,
    });
    return { terminated: true, savedCheckpointId };
  }

  async getActiveHandle(ctx: RuntimeContext): Promise<{ record: CloudSandboxRecord; handle: SandboxHandle }> {
    const { record } = await this.ensureWorkspace(ctx);
    return { record, handle: this.buildHandle(record) };
  }
}

export const defaultCloudRuntimeManager = new CloudRuntimeManager();
