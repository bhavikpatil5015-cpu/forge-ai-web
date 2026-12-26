/**
 * Orivelo Linux Engine — Main Browser-Native Linux Runtime Orchestrator
 *
 * Strictly zero-simulation architecture:
 * - Uses v86 WebAssembly x86 emulator inside a dedicated Web Worker.
 * - Lazily probes and downloads static assets ONLY when `start()` is called.
 * - If static assets are absent or WebAssembly is unavailable, reports honest
 *   `unavailable` / `error` status without fabricating output.
 * - Incrementally persists `/workspace` files in OPFS or IndexedDB.
 */

import {
  DEFAULT_LINUX_ASSET_MANIFEST,
  loadLinuxBinaryAssets,
  probeLinuxAssets,
  resolveLinuxAssetManifest,
} from "./assets.ts";
import { detectLinuxCapabilities, readJsMemoryPressure } from "./capabilities.ts";
import {
  GUEST_WORKSPACE_ROOT,
  LinuxVirtualFilesystem,
  buildGuestDeleteCommand,
  buildGuestReadCommand,
  buildGuestWriteCommands,
  decodeBase64Utf8,
  validateVirtualPath,
} from "./filesystem.ts";
import {
  LinuxLifecycleTracker,
  enforceSingleActiveSession,
  getActiveSession,
  makeSessionKey,
  registerActiveSession,
  unregisterActiveSession,
  type DisposableRuntime,
} from "./lifecycle.ts";
import { disabledLinuxNetworkAdapter } from "./networking.ts";
import { createLinuxPersistenceStore } from "./persistence.ts";
import {
  CommandFrameParser,
  TerminalOutputBatcher,
  frameShellCommand,
  requiresExecutionConfirmation,
} from "./terminal.ts";
import {
  LINUX_LIMITS,
  type LinuxAssetManifest,
  type LinuxAssetProgress,
  type LinuxCapabilities,
  type LinuxExecOptions,
  type LinuxExecResult,
  type LinuxNetworkAdapter,
  type LinuxRuntimeConfig,
  type LinuxRuntimeSnapshot,
  type LinuxWorkerEvent,
  type LinuxWorkerRequest,
} from "./types.ts";

const DEFAULT_KERNEL_CMDLINE =
  "tsc=reliable mitigations=off random.trust_cpu=on console=ttyS0";

function formatBytesMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export class OriveloLinuxRuntime implements DisposableRuntime {
  readonly sessionKey: string;
  readonly userId: string;
  readonly projectId: string;
  readonly capabilities: LinuxCapabilities;
  readonly fs: LinuxVirtualFilesystem;
  readonly network: LinuxNetworkAdapter;

  private readonly lifecycle: LinuxLifecycleTracker;
  private readonly manifestOverride?: LinuxAssetManifest;
  private readonly allocatedMemoryMb: number;
  private worker: Worker | null = null;
  private bootPromise: Promise<{ ok: boolean; error?: string }> | null = null;
  private execQueue: Promise<unknown> = Promise.resolve();
  private rawSerialListeners = new Set<(chunk: string) => void>();
  private outputBatcher: TerminalOutputBatcher;
  private textDecoder = new TextDecoder("utf-8", { fatal: false });
  private bootWaiters = new Set<(ev: { ok: boolean; bootTimeMs?: number; error?: string }) => void>();
  private activeExecAbort: (() => void) | null = null;
  private memoryTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(config: LinuxRuntimeConfig) {
    this.userId = config.userId;
    this.projectId = config.projectId;
    this.sessionKey = makeSessionKey(config.userId, config.projectId);
    this.capabilities = detectLinuxCapabilities(config.memoryMb);
    this.allocatedMemoryMb = Math.max(
      LINUX_LIMITS.minMemoryMb,
      Math.min(
        this.capabilities.maxMemoryMb,
        config.memoryMb ?? this.capabilities.recommendedMemoryMb,
      ),
    );
    this.manifestOverride = config.manifest;
    this.network = config.networkAdapter ?? disabledLinuxNetworkAdapter;

    const store = createLinuxPersistenceStore(
      { userId: config.userId, projectId: config.projectId },
      config.storageBackend ?? this.capabilities.storageBackend,
    );
    this.fs = new LinuxVirtualFilesystem(store);
    this.lifecycle = new LinuxLifecycleTracker(
      this.sessionKey,
      this.allocatedMemoryMb,
      store.backend,
    );
    this.outputBatcher = new TerminalOutputBatcher({
      onFlush: (chunk) => {
        for (const listener of this.rawSerialListeners) {
          try {
            listener(chunk);
          } catch {
            // Isolate listener errors
          }
        }
      },
    });
  }

  getSnapshot(): LinuxRuntimeSnapshot {
    return this.lifecycle.getSnapshot();
  }

  subscribe(listener: (snapshot: LinuxRuntimeSnapshot) => void): () => void {
    return this.lifecycle.subscribe(listener);
  }

  /**
   * Subscribes to batched raw serial TTY output from the running Linux guest.
   */
  onOutput(listener: (chunk: string) => void): () => void {
    this.rawSerialListeners.add(listener);
    return () => {
      this.rawSerialListeners.delete(listener);
    };
  }

  /**
   * Lightweight asset check that never downloads kernels or allocates WASM RAM.
   */
  async probeAssets() {
    const manifest = this.manifestOverride ?? (await resolveLinuxAssetManifest());
    const probe = await probeLinuxAssets(manifest);
    if (!probe.available) {
      this.lifecycle.transition(
        "unavailable",
        probe.reason ?? "Linux runtime assets are not installed.",
        { assetsAvailable: false, error: probe.reason },
      );
    } else if (this.lifecycle.getSnapshot().state === "uninitialized") {
      this.lifecycle.transition(
        "stopped",
        `Ready to boot ${manifest.distribution} (~${formatBytesMb(probe.totalBytes)}).`,
        { assetsAvailable: true, error: null },
      );
    }
    return probe;
  }

  /**
   * Lazily initializes persistence, verifies/caches v86 assets, boots real
   * Linux inside a dedicated Web Worker, and syncs project files into `/workspace`.
   */
  async start(options?: {
    onAssetProgress?: (progress: LinuxAssetProgress) => void;
    projectFiles?: ReadonlyArray<{ path: string; content: string; updatedAt?: number }>;
  }): Promise<{ ok: boolean; error?: string }> {
    if (this.disposed) {
      return { ok: false, error: "Linux runtime instance has been disposed." };
    }
    const current = this.lifecycle.getSnapshot().state;
    if (current === "ready" || current === "running") {
      return { ok: true };
    }
    if (this.bootPromise) {
      return this.bootPromise;
    }

    this.bootPromise = this.performStart(options).finally(() => {
      this.bootPromise = null;
    });
    return this.bootPromise;
  }

  private async performStart(options?: {
    onAssetProgress?: (progress: LinuxAssetProgress) => void;
    projectFiles?: ReadonlyArray<{ path: string; content: string; updatedAt?: number }>;
  }): Promise<{ ok: boolean; error?: string }> {
    if (!this.capabilities.supported) {
      const msg =
        this.capabilities.unsupportedReason ??
        "WebAssembly is required to run browser-native Linux.";
      this.lifecycle.transition("unavailable", msg, {
        error: msg,
        assetsAvailable: false,
      });
      return { ok: false, error: msg };
    }
    if (!this.capabilities.webWorker) {
      const msg = "Web Worker support is required for non-blocking Linux execution.";
      this.lifecycle.transition("unavailable", msg, {
        error: msg,
        assetsAvailable: false,
      });
      return { ok: false, error: msg };
    }

    // Keep at most one live VM per browser tab/session for Android RAM safety.
    await enforceSingleActiveSession(this.sessionKey);
    registerActiveSession(this);

    const startWall = performance.now();
    this.lifecycle.transition("checking", "Checking browser capabilities & Linux assets…");

    // Initialize persistent store before booting so workspace is ready immediately.
    await this.fs.init();
    if (options?.projectFiles) {
      await this.fs.syncFromProject(options.projectFiles);
    }

    const manifest =
      this.manifestOverride ??
      (await resolveLinuxAssetManifest(DEFAULT_LINUX_ASSET_MANIFEST));
    const probe = await probeLinuxAssets(manifest);
    if (!probe.available) {
      const msg =
        probe.reason ??
        "Linux runtime assets are missing. Run scripts/fetch-linux-assets.mjs.";
      this.lifecycle.transition("unavailable", msg, {
        assetsAvailable: false,
        error: msg,
      });
      return { ok: false, error: msg };
    }

    this.lifecycle.transition(
      "loading-assets",
      `Loading ${manifest.distribution} (${formatBytesMb(probe.totalBytes)})…`,
      { assetsAvailable: true },
    );

    let binaryAssets: Awaited<ReturnType<typeof loadLinuxBinaryAssets>>;
    try {
      binaryAssets = await loadLinuxBinaryAssets(manifest, (progress) => {
        options?.onAssetProgress?.(progress);
        const pct =
          progress.totalBytes > 0
            ? Math.min(100, Math.round((progress.loadedBytes / progress.totalBytes) * 100))
            : 0;
        const source = progress.cached ? "cached" : `${pct}%`;
        this.lifecycle.transition(
          "loading-assets",
          `Loading ${progress.file} (${progress.completedAssets}/${progress.totalAssets} · ${source})…`,
          { assetsAvailable: true },
        );
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to load Linux runtime assets.";
      this.lifecycle.transition("error", msg, { error: msg });
      return { ok: false, error: msg };
    }

    this.lifecycle.transition(
      "booting",
      `Booting Linux kernel (${this.allocatedMemoryMb} MB RAM)…`,
    );

    try {
      this.spawnWorker();
      const worker = this.worker!;
      const bootResult = await new Promise<{
        ok: boolean;
        bootTimeMs?: number;
        error?: string;
      }>((resolve) => {
        const timer = setTimeout(() => {
          this.bootWaiters.delete(onDone);
          resolve({
            ok: false,
            error: `Linux boot timed out after ${LINUX_LIMITS.bootTimeoutMs}ms.`,
          });
        }, LINUX_LIMITS.bootTimeoutMs);

        const onDone = (ev: { ok: boolean; bootTimeMs?: number; error?: string }) => {
          clearTimeout(timer);
          this.bootWaiters.delete(onDone);
          resolve(ev);
        };
        this.bootWaiters.add(onDone);

        const msg: LinuxWorkerRequest = {
          type: "boot",
          memoryMb: this.allocatedMemoryMb,
          loaderUrl: binaryAssets.loaderUrl,
          assets: {
            wasm: binaryAssets.wasm,
            bios: binaryAssets.bios,
            vgabios: binaryAssets.vgabios,
            kernel: binaryAssets.kernel,
          },
          cmdline: DEFAULT_KERNEL_CMDLINE,
        };
        // Transfer ArrayBuffers zero-copy into the Worker to halve peak RAM.
        worker.postMessage(msg, [
          binaryAssets.wasm,
          binaryAssets.bios,
          binaryAssets.vgabios,
          binaryAssets.kernel,
        ]);
      });

      if (!bootResult.ok) {
        this.terminateWorker();
        const errMsg = bootResult.error ?? "Linux kernel failed to boot.";
        this.lifecycle.transition("error", errMsg, { error: errMsg });
        return { ok: false, error: errMsg };
      }

      // Wait briefly for serial console readiness, then prepare /workspace.
      await this.waitForInitialPrompt();
      const totalBootMs = Math.round(performance.now() - startWall);
      this.lifecycle.recordBootMetrics({
        bootTimeMs: bootResult.bootTimeMs ?? totalBootMs,
        assetDownloadBytes: binaryAssets.downloadBytes,
        assetCacheHits: binaryAssets.cacheHits,
        allocatedMemoryMb: this.allocatedMemoryMb,
      });
      this.lifecycle.transition(
        "ready",
        `Orivelo Linux ready (${this.allocatedMemoryMb} MB RAM · booted in ${(totalBootMs / 1000).toFixed(1)}s).`,
        { error: null, assetsAvailable: true },
      );

      this.startMemoryMonitor();

      // Prepare /workspace and incrementally sync persisted files into guest.
      await this.execInternal(`mkdir -p ${GUEST_WORKSPACE_ROOT} && cd ${GUEST_WORKSPACE_ROOT}`, {
        timeoutMs: 10_000,
        skipConfirmation: true,
      });
      const files = this.fs.listFiles();
      if (files.length > 0) {
        await this.syncFilesToGuest(
          files.map((f) => ({ path: f.path, content: f.content })),
        );
      }

      return { ok: true };
    } catch (err) {
      this.terminateWorker();
      const msg = err instanceof Error ? err.message : "Failed to initialize Linux worker.";
      this.lifecycle.transition("error", msg, { error: msg });
      return { ok: false, error: msg };
    }
  }

  private spawnWorker(): void {
    this.terminateWorker();
    const worker = new Worker(
      new URL("../../workers/linux.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = (event: MessageEvent<LinuxWorkerEvent>) => {
      this.handleWorkerEvent(event.data);
    };
    worker.onerror = (err) => {
      const msg = err.message || "Linux worker crashed unexpectedly.";
      this.resolveBootWaiters({ ok: false, error: msg });
      if (this.lifecycle.canAutoRecover() && !this.disposed) {
        void this.recover(msg);
      } else {
        this.lifecycle.transition("error", msg, { error: msg });
      }
    };
    this.worker = worker;
  }

  private handleWorkerEvent(event: LinuxWorkerEvent): void {
    switch (event.type) {
      case "state":
        if (event.state === "booting") {
          this.lifecycle.transition("booting", event.detail);
        } else if (event.state === "stopped") {
          this.lifecycle.transition("stopped", event.detail);
        } else if (event.state === "error") {
          this.lifecycle.transition("error", event.detail, { error: event.detail });
        }
        break;
      case "boot-complete":
        this.resolveBootWaiters({ ok: true, bootTimeMs: event.bootTimeMs });
        break;
      case "serial-output": {
        const text = this.textDecoder.decode(event.bytes, { stream: true });
        if (text) this.outputBatcher.push(text);
        break;
      }
      case "memory":
        this.lifecycle.recordMemoryReading(event.heapUsedMb, event.heapLimitMb);
        break;
      case "error":
        this.resolveBootWaiters({ ok: false, error: event.message });
        if (event.recoverable && this.lifecycle.canAutoRecover() && !this.disposed) {
          void this.recover(event.message);
        } else {
          this.lifecycle.transition("error", event.message, { error: event.message });
        }
        break;
    }
  }

  private resolveBootWaiters(ev: { ok: boolean; bootTimeMs?: number; error?: string }): void {
    for (const waiter of Array.from(this.bootWaiters)) {
      waiter(ev);
    }
  }

  private async waitForInitialPrompt(): Promise<void> {
    // Nudge BusyBox / Linux serial console with a newline to surface prompt.
    this.sendInput("\n");
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        unsub();
        clearTimeout(timer);
        resolve();
      };
      const unsub = this.onOutput((chunk) => {
        if (/[#$%]\s*$|login:\s*$/m.test(chunk)) {
          done();
        }
      });
      const timer = setTimeout(done, 4_000);
    });
  }

  /**
   * Sends raw interactive keyboard input directly to the Linux serial TTY.
   */
  sendInput(data: string): boolean {
    if (!this.worker || !data) return false;
    const msg: LinuxWorkerRequest = { type: "serial-send", data };
    this.worker.postMessage(msg);
    return true;
  }

  /**
   * Sends real Ctrl+C (`0x03` / SIGINT) to interrupt the active foreground command
   * and immediately settles any pending framed `exec()` call with exit code 130
   * (since BusyBox ash aborts the trailing marker line on SIGINT).
   */
  interrupt(): boolean {
    if (!this.worker) return false;
    const msg: LinuxWorkerRequest = { type: "interrupt" };
    this.worker.postMessage(msg);
    if (this.activeExecAbort) {
      const abort = this.activeExecAbort;
      this.activeExecAbort = null;
      abort();
    }
    return true;
  }

  /**
   * Executes a real shell command inside Linux with deterministic framing,
   * live stdout callback, exact exit code, working directory tracking,
   * timeout guard, and destructive command confirmation check.
   */
  exec(command: string, options?: LinuxExecOptions): Promise<LinuxExecResult> {
    const task = this.execQueue.then(() => this.execInternal(command, options));
    this.execQueue = task.catch(() => undefined);
    return task;
  }

  private async execInternal(
    command: string,
    options?: LinuxExecOptions & { skipConfirmation?: boolean },
  ): Promise<LinuxExecResult> {
    const started = performance.now();
    const cwd = this.lifecycle.getSnapshot().cwd;

    if (!command.trim()) {
      return {
        ok: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        durationMs: 0,
        cwd,
        interrupted: false,
        timedOut: false,
        truncated: false,
      };
    }

    if (!options?.skipConfirmation && !options?.approved && requiresExecutionConfirmation(command)) {
      return {
        ok: false,
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: 0,
        cwd,
        interrupted: false,
        timedOut: false,
        truncated: false,
        error: "Confirmation required before executing a potentially destructive command.",
      };
    }

    const state = this.lifecycle.getSnapshot().state;
    if (!this.worker || (state !== "ready" && state !== "running")) {
      return {
        ok: false,
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: 0,
        cwd,
        interrupted: false,
        timedOut: false,
        truncated: false,
        error: `Linux runtime is not ready (current state: ${state}).`,
      };
    }

    const effectiveCommand = options?.cwd
      ? `cd ${options.cwd.replace(/'/g, "'\\''")} && ${command}`
      : command;
    const timeoutMs = Math.max(
      1_000,
      Math.min(
        LINUX_LIMITS.maxTimeoutMs,
        options?.timeoutMs ?? LINUX_LIMITS.defaultTimeoutMs,
      ),
    );
    const tokens = frameShellCommand(effectiveCommand);
    const parser = new CommandFrameParser(tokens, LINUX_LIMITS.maxOutputBytes);
    let capturedStdout = "";
    let interrupted = false;
    let timedOut = false;

    this.lifecycle.transition("running", `Executing: ${command.slice(0, 60)}`);

    const result = await new Promise<LinuxExecResult>((resolve) => {
      let settled = false;
      const finish = (res: LinuxExecResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsub();
        this.activeExecAbort = null;
        options?.signal?.removeEventListener("abort", onAbort);
        resolve(res);
      };

      const cancelAsInterrupted = () => {
        interrupted = true;
        finish({
          ok: false,
          exitCode: 130,
          stdout: capturedStdout,
          stderr: "",
          durationMs: Math.round(performance.now() - started),
          cwd: this.lifecycle.getSnapshot().cwd,
          interrupted: true,
          timedOut: false,
          truncated: false,
          error: "Command interrupted by user (SIGINT).",
        });
      };

      this.activeExecAbort = cancelAsInterrupted;

      const onAbort = () => {
        this.interrupt();
        cancelAsInterrupted();
      };

      const timer = setTimeout(() => {
        timedOut = true;
        this.interrupt();
        finish({
          ok: false,
          exitCode: 124,
          stdout: capturedStdout,
          stderr: "",
          durationMs: Math.round(performance.now() - started),
          cwd: this.lifecycle.getSnapshot().cwd,
          interrupted: true,
          timedOut: true,
          truncated: false,
          error: `Command timed out after ${timeoutMs}ms.`,
        });
      }, timeoutMs);

      options?.signal?.addEventListener("abort", onAbort, { once: true });

      const unsub = this.onOutput((chunk) => {
        const parsed = parser.feed(chunk);
        if (parsed.delta) {
          capturedStdout += parsed.delta;
          options?.onStdout?.(parsed.delta);
        }
        if (parsed.finished) {
          if (parsed.finished.cwd) this.lifecycle.setCwd(parsed.finished.cwd);
          finish({
            ok: true,
            exitCode: parsed.finished.exitCode,
            stdout: capturedStdout,
            stderr: "",
            durationMs: Math.round(performance.now() - started),
            cwd: this.lifecycle.getSnapshot().cwd,
            interrupted,
            timedOut,
            truncated: parsed.finished.truncated,
          });
        }
      });

      this.sendInput(tokens.wrappedCommand);
    });

    this.lifecycle.recordCommandLatency(result.durationMs);
    if (!this.disposed && this.worker) {
      this.lifecycle.transition("ready", "Orivelo Linux ready.");
    }
    return result;
  }

  /**
   * Incrementally synchronizes project files into persistent storage AND the
   * live guest Linux `/workspace` directory.
   */
  async syncFilesToGuest(
    files: ReadonlyArray<{ path: string; content: string; updatedAt?: number }>,
  ): Promise<{ ok: boolean; synced: string[]; skipped: string[]; error?: string }> {
    const { delta, rejected } = await this.fs.syncFromProject(files);
    const synced: string[] = [];
    const skipped: string[] = rejected.map((r) => r.path);

    const state = this.lifecycle.getSnapshot().state;
    if (!this.worker || (state !== "ready" && state !== "running")) {
      return {
        ok: true,
        synced: delta.upserted.map((u) => u.path),
        skipped,
      };
    }

    for (const delPath of delta.deleted) {
      const cmd = buildGuestDeleteCommand(delPath);
      if (cmd) {
        await this.execInternal(cmd, { timeoutMs: 10_000, skipConfirmation: true });
      }
    }

    for (const entry of delta.upserted) {
      const cmds = buildGuestWriteCommands(entry.path, entry.content);
      if (!cmds) {
        skipped.push(entry.path);
        continue;
      }
      const res = await this.execInternal(cmds.join(" && "), {
        timeoutMs: 15_000,
        skipConfirmation: true,
      });
      if (res.ok && (res.exitCode === 0 || res.exitCode === null)) {
        synced.push(entry.path);
      } else {
        skipped.push(entry.path);
      }
    }

    return { ok: true, synced, skipped };
  }

  /**
   * Reads a file back from guest Linux `/workspace` into host IDE format.
   */
  async readFileFromGuest(
    relativePath: string,
  ): Promise<{ ok: boolean; content?: string; error?: string }> {
    const clean = validateVirtualPath(relativePath);
    if (!clean) return { ok: false, error: "Invalid or unsafe file path." };
    const cmd = buildGuestReadCommand(clean);
    if (!cmd) return { ok: false, error: "Could not build read command." };

    const res = await this.execInternal(cmd, { timeoutMs: 10_000, skipConfirmation: true });
    if (!res.ok || res.exitCode !== 0) {
      return { ok: false, error: res.error ?? `Failed to read ${clean} from guest.` };
    }
    try {
      return { ok: true, content: decodeBase64Utf8(res.stdout) };
    } catch {
      return { ok: false, error: `Failed to decode guest file ${clean}.` };
    }
  }

  async stop(): Promise<void> {
    this.stopMemoryMonitor();
    this.lifecycle.transition("stopping", "Stopping Orivelo Linux runtime…");
    if (this.worker) {
      try {
        this.worker.postMessage({ type: "stop" } satisfies LinuxWorkerRequest);
      } catch {
        // Ignore postMessage failure during shutdown
      }
    }
    this.terminateWorker();
    this.lifecycle.transition("stopped", "Orivelo Linux stopped. Files remain persisted.");
  }

  async restart(): Promise<{ ok: boolean; error?: string }> {
    await this.stop();
    this.lifecycle.resetRecovery();
    return this.start();
  }

  async recover(reason: string): Promise<void> {
    const backoffMs = this.lifecycle.nextRecoveryBackoffMs();
    this.lifecycle.transition(
      "recovering",
      `Recovering Linux runtime after issue (${reason}) in ${Math.round(backoffMs / 1000)}s…`,
    );
    this.terminateWorker();
    await new Promise((r) => setTimeout(r, backoffMs));
    if (this.disposed) return;
    await this.start();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.stopMemoryMonitor();
    this.terminateWorker();
    this.outputBatcher.dispose();
    this.fs.dispose();
    this.lifecycle.clearListeners();
    this.rawSerialListeners.clear();
    unregisterActiveSession(this.sessionKey);
  }

  private terminateWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Already terminated
      }
      this.worker = null;
    }
  }

  private startMemoryMonitor(): void {
    this.stopMemoryMonitor();
    this.memoryTimer = setInterval(() => {
      const reading = readJsMemoryPressure();
      this.lifecycle.recordMemoryReading(reading.heapUsedMb, reading.heapLimitMb);
      if (reading.level === "critical" && this.worker) {
        this.worker.postMessage({ type: "memory-check" } satisfies LinuxWorkerRequest);
      }
    }, 10_000);
  }

  private stopMemoryMonitor(): void {
    if (this.memoryTimer !== null) {
      clearInterval(this.memoryTimer);
      this.memoryTimer = null;
    }
  }
}

/**
 * Returns the singleton `OriveloLinuxRuntime` for this (userId, projectId).
 * Never boots automatically — call `.start()` only on explicit user intent.
 */
export function getOrCreateLinuxRuntime(
  config: LinuxRuntimeConfig,
): OriveloLinuxRuntime {
  const key = makeSessionKey(config.userId, config.projectId);
  const existing = getActiveSession<OriveloLinuxRuntime>(key);
  if (existing) return existing;
  const created = new OriveloLinuxRuntime(config);
  registerActiveSession(created);
  return created;
}
