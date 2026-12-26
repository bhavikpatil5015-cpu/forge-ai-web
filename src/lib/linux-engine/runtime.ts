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
  buildGuestWriteCommands,
  shellQuote,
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
import { mergeLinuxFiles } from "./ide-sync.ts";
import { AlpineDiskStore } from "./disk.ts";
import { AlpineGuest, alpinePackageNames } from "./alpine.ts";
import { OriveloRelayNetworkAdapter } from "./network-adapter.ts";
import { disabledLinuxNetworkAdapter } from "./networking.ts";
import { computeFileSyncDelta, createLinuxPersistenceStore, utf8ByteLength } from "./persistence.ts";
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
  type VirtualFileEntry,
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

  private readonly alpine: AlpineGuest;
  private readonly alpineRecipe: LinuxVirtualFilesystem;
  private diskWaiters = new Map<number, (data?: ArrayBuffer, error?: string) => void>();
  private artifactId = 0;
  private artifactWaiters = new Map<number, (error?: string) => void>();
  private relayAbort: AbortController | null = null;
  private readonly ideBaseline: LinuxVirtualFilesystem;
  private guestHashes = new Map<string, string>();
  private internalOutput = false;
  private queuedOperations = 0;
  private commandListeners = new Set<(chunk: string) => void>();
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
    this.ideBaseline = new LinuxVirtualFilesystem(createLinuxPersistenceStore(
      { userId: config.userId, projectId: config.projectId, namespace: "ide-baseline" }, store.backend,
    ));
    this.alpineRecipe = new LinuxVirtualFilesystem(createLinuxPersistenceStore(
      { userId: config.userId, projectId: config.projectId, namespace: "alpine-packages" }, store.backend,
    ));
    const relay = new OriveloRelayNetworkAdapter("/api/linux/net", config.userId);
    const disk = new AlpineDiskStore(config.userId, config.projectId);
    this.alpine = new AlpineGuest({
      exec: command => this.quietExec(command, 180_000),
      stage: data => this.stageArtifact(data),
      fetch: url => relay.fetchAllowed(url, { signal: this.relayAbort?.signal }),
      fetchArtifact: url => relay.fetchArtifact(url, this.relayAbort?.signal),
      read: (offset, length) => this.readDisk(offset, length),
      loadDisk: () => disk.snapshot(),
      saveDisk: (bytes, read) => disk.saveChunks(bytes, read, this.relayAbort?.signal),
    }, undefined, this.capabilities.isMobile && (this.capabilities.deviceMemoryGb ?? 4) <= 4 ? 32 * 1024 * 1024 : undefined);
    this.lifecycle = new LinuxLifecycleTracker(
      this.sessionKey,
      this.allocatedMemoryMb,
      store.backend,
    );
    this.outputBatcher = new TerminalOutputBatcher({
      onFlush: (chunk) => {
        for (const listener of this.commandListeners) listener(chunk);
        if (this.internalOutput) return;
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
    await this.ideBaseline.init();
    this.guestHashes.clear();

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
        bootTimeMs: totalBootMs,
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

      // A new VM has no files, regardless of the persisted storage delta.
      const prepared = await this.quietExec(`mkdir -p ${GUEST_WORKSPACE_ROOT} && cd ${GUEST_WORKSPACE_ROOT}`);
      if (prepared.exitCode !== 0) throw new Error("Linux shell is not ready.");
      for (const file of this.fs.listFiles()) {
        await this.writeGuestFile(file.path, file.content);
      }
      if (options?.projectFiles) {
        const sync = await this.syncFilesToGuest(options.projectFiles);
        if (!sync.ok) {
          this.lifecycle.transition("ready", sync.error ?? "Some IDE files could not be synchronized.");
        }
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
      case "disk-read":
        this.diskWaiters.get(event.id)?.(event.data, event.error);
        break;
      case "artifact-staged":
        this.artifactWaiters.get(event.id)?.(event.error);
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
    // emulator-ready means WASM initialization, not a usable Linux shell.
    // Accumulate split serial chunks and wait for an actual BusyBox prompt.
    await new Promise<void>((resolve, reject) => {
      let tail = "";
      const cleanup = () => {
        unsub();
        clearTimeout(timer);
        clearInterval(nudge);
      };
      const unsub = this.onOutput((chunk) => {
        tail = (tail + chunk).slice(-512);
        if (/(?:^|\r?\n)[^\r\n]*[#$%] $/.test(tail)) {
          cleanup();
          resolve();
        }
      });
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for Linux shell prompt."));
      }, LINUX_LIMITS.bootTimeoutMs);
      const nudge = setInterval(() => this.sendInput("\n"), 2_000);
      this.sendInput("\n");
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

  sendInteractiveInput(data: string): boolean {
    if (this.bootPromise || this.internalOutput || this.queuedOperations || this.lifecycle.getSnapshot().state !== "ready") return false;
    return this.sendInput(data);
  }

  /**
   * Sends real Ctrl+C (`0x03` / SIGINT) to interrupt the active foreground command
   * and immediately settles any pending framed `exec()` call with exit code 130
   * (since BusyBox ash aborts the trailing marker line on SIGINT).
   */
  interrupt(): boolean {
    if (!this.worker) return false;
    this.relayAbort?.abort();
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
    this.queuedOperations++;
    const task = this.execQueue.then(async () => {
      const result = /^alpine(?:\s|$)/.test(command.trim())
        ? await this.execAlpine(command.trim(), options)
        : await this.execInternal(command, options);
      if (result.exitCode !== null && !result.interrupted && !result.timedOut) {
        try {
          await this.snapshotGuest();
        } catch (error) {
          return { ...result, ok: false, error: `Command completed; workspace save failed: ${error instanceof Error ? error.message : String(error)}` };
        }
      }
      return result;
    });
    const settled = task.finally(() => { this.queuedOperations--; });
    this.execQueue = settled.catch(() => undefined);
    return settled;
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
      ? `cd ${shellQuote(options.cwd)} && ${command}`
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

    if (!this.internalOutput) this.lifecycle.transition("running", `Executing: ${command.slice(0, 60)}`);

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
        this.worker?.postMessage({ type: "interrupt" } satisfies LinuxWorkerRequest);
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

      const listener = (chunk: string) => {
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
      };
      this.commandListeners.add(listener);
      const unsub = () => { this.commandListeners.delete(listener); };

      this.sendInput(tokens.wrappedCommand);
    });

    if (!this.internalOutput) this.lifecycle.recordCommandLatency(result.durationMs);
    if (!this.internalOutput && !this.disposed && this.worker) {
      this.lifecycle.transition("ready", "Orivelo Linux ready.");
    }
    return result;
  }

  private async readDisk(offset: number, length: number): Promise<ArrayBuffer> {
    const worker = this.worker;
    if (!worker) throw new Error("Linux is stopped.");
    const id = ++this.artifactId;
    return new Promise((resolve, reject) => {
      const finish = (data?: ArrayBuffer, error?: string) => {
        clearTimeout(timer);
        this.diskWaiters.delete(id);
        if (!data || error) reject(new Error(error ?? "Disk read failed.")); else resolve(data);
      };
      const timer = setTimeout(() => finish(undefined, "Disk read timed out."), 30_000);
      this.diskWaiters.set(id, finish);
      try { worker.postMessage({ type: "read-disk", id, offset, length } satisfies LinuxWorkerRequest); }
      catch { finish(undefined, "Disk read failed."); }
    });
  }

  private async stageArtifact(data: ArrayBuffer): Promise<void> {
    if (!this.worker || this.relayAbort?.signal.aborted) throw new Error("Artifact transfer cancelled or runtime stopped.");
    const worker = this.worker;
    const id = ++this.artifactId;
    // The caller owns this disposable chunk, so transfer without another copy.
    const buffer = data;
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: string) => {
        clearTimeout(timer);
        this.artifactWaiters.delete(id);
        if (error) reject(new Error(error)); else resolve();
      };
      const timer = setTimeout(() => finish("Guest artifact transfer timed out."), 20_000);
      this.artifactWaiters.set(id, finish);
      try { worker.postMessage({ type: "stage-artifact", id, data: buffer } satisfies LinuxWorkerRequest, [buffer]); }
      catch { finish("Guest artifact transfer failed."); }
    });
  }

  private async execAlpine(command: string, options?: LinuxExecOptions): Promise<LinuxExecResult> {
    const start = performance.now();
    const base = { stdout: "", stderr: "", cwd: this.getSnapshot().cwd, interrupted: false, timedOut: false, truncated: false };
    if (!this.worker || this.getSnapshot().state !== "ready") return { ...base, ok: false, exitCode: null, durationMs: 0, error: "Start local Linux first." };
    if (requiresExecutionConfirmation(command) && !options?.approved) return { ...base, ok: false, exitCode: null, durationMs: 0, error: "Confirmation required." };
    const controller = new AbortController();
    const abort = () => controller.abort();
    this.relayAbort = controller;
    options?.signal?.addEventListener("abort", abort, { once: true });
    if (options?.signal?.aborted) abort();
    this.lifecycle.transition("running", "Working in Alpine userspace…");
    try {
      if (controller.signal.aborted) throw new Error("Cancelled.");
      const [, action, ...args] = command.split(/\s+/);
      let output: string;
      if (action === "setup" && !args.length) output = await this.alpine.setup();
      else if (action === "save" && !args.length) output = await this.alpine.save();
      else if (action === "add") {
        const names = alpinePackageNames(args);
        await this.alpineRecipe.init();
        const saved = JSON.parse(this.alpineRecipe.getFile("packages.json")?.content ?? "[]") as string[];
        const merged = [...new Set([...saved, ...names])];
        if (merged.length > 36) throw new Error("Package recipe limit (36 names) reached.");
        output = await this.alpine.add(names);
        const persisted = await this.alpineRecipe.syncFromProject([{ path: "packages.json", content: JSON.stringify(merged) }]);
        if (persisted.rejected.length) throw new Error("Packages installed; recipe save failed.");
      } else if (action === "restore" && !args.length) {
        await this.alpineRecipe.init();
        const saved = JSON.parse(this.alpineRecipe.getFile("packages.json")?.content ?? "[]") as string[];
        const lines = [await this.alpine.setup()];
        for (let i = 0; i < saved.length; i += 12) lines.push(await this.alpine.add(saved.slice(i, i + 12)));
        output = lines.join("\n");
      } else if (action === "fetch" && args.length >= 1 && args.length <= 2) output = await this.alpine.fetch(args[0], args[1]);
      else if (action === "run" && args.length) {
        const result = await this.alpine.run(command.replace(/^alpine\s+run\s+/, ""));
        options?.onStdout?.(result.stdout);
        for (const listener of this.rawSerialListeners) listener(result.stdout + "\r\n");
        return result;
      } else throw new Error("Use alpine setup | alpine add <packages> | alpine restore | alpine save | alpine run <command> | alpine fetch <HTTPS URL> [filename].");
      if (controller.signal.aborted) throw new Error("Cancelled.");
      options?.onStdout?.(output);
      for (const listener of this.rawSerialListeners) listener(output + "\r\n");
      return { ...base, stdout: output, ok: true, exitCode: 0, durationMs: Math.round(performance.now() - start) };
    } catch (error) {
      return { ...base, ok: false, exitCode: controller.signal.aborted ? 130 : 1, interrupted: controller.signal.aborted, durationMs: Math.round(performance.now() - start), error: error instanceof Error ? error.message : String(error) };
    } finally {
      options?.signal?.removeEventListener("abort", abort);
      this.relayAbort = null;
      if (this.worker && !this.disposed) this.lifecycle.transition("ready", "Orivelo Linux ready.");
    }
  }

  private async quietExec(command: string, timeoutMs = 15_000): Promise<LinuxExecResult> {
    this.internalOutput = true;
    try {
      if (this.relayAbort?.signal.aborted) throw new Error("Alpine operation cancelled.");
      return await this.execInternal(command, { timeoutMs, skipConfirmation: true, signal: this.relayAbort?.signal });
    } finally {
      this.internalOutput = false;
    }
  }

  private async writeGuestFile(path: string, content: string): Promise<void> {
    if (utf8ByteLength(content) > 4096 && validateVirtualPath(path) === path) {
      const destination = GUEST_WORKSPACE_ROOT + "/" + path;
      const data = new TextEncoder().encode(content);
      await this.stageArtifact(data.buffer);
      const result = await this.quietExec(`mkdir -p ${shellQuote(destination.slice(0, destination.lastIndexOf("/")))} && cp /mnt/orivelo-transfer ${shellQuote(destination + ".orivelo_tmp")} && mv -f ${shellQuote(destination + ".orivelo_tmp")} ${shellQuote(destination)} && rm -f /mnt/orivelo-transfer`);
      if (result.exitCode !== 0) throw new Error(`Could not restore ${path}.`);
      return;
    }
    const commands = buildGuestWriteCommands(path, content);
    if (!commands) throw new Error("Invalid workspace path.");
    // Keep each physical serial line bounded (BusyBox's TTY line buffer).
    const result = await this.quietExec(commands.join(" &&\n"));
    if (result.exitCode !== 0) throw new Error(`Could not restore ${path}.`);
  }

  private async snapshotGuest(): Promise<void> {
    const listing = await this.quietExec("find /workspace -type f -exec sha256sum {} +");
    if (listing.exitCode !== 0 || listing.truncated) throw new Error("Could not enumerate workspace.");
    const nextHashes = new Map<string, string>();
    const files: Array<{ path: string; content: string }> = [];
    let bytes = 0;
    for (const line of listing.stdout.trim().split(/\r?\n/).filter(Boolean)) {
      const match = /^([a-f0-9]{64})  \/workspace\/(.+)$/.exec(line);
      const path = match && validateVirtualPath(match[2]);
      if (!match || !path || path !== match[2] || nextHashes.has(path)) throw new Error("Unsupported workspace filename.");
      if (files.length >= LINUX_LIMITS.maxFiles) throw new Error("Workspace file limit reached.");
      const prior = this.fs.getFile(path);
      let content = prior?.content;
      if (content === undefined || this.guestHashes.get(path) !== match[1]) {
        const sizeResult = await this.quietExec(`wc -c < ${shellQuote("/workspace/" + path)}`);
        const size = Number(sizeResult.stdout.trim());
        if (sizeResult.exitCode !== 0 || !Number.isSafeInteger(size) || size < 0 || size > LINUX_LIMITS.maxFileBytes) {
          throw new Error(`Unsupported workspace file size: ${path}.`);
        }
        const raw = new Uint8Array(size);
        let offset = 0;
        for (let part = 0; offset < size; part++) {
          const result = await this.quietExec(`dd if=${shellQuote("/workspace/" + path)} bs=49152 count=1 skip=${part} 2>/dev/null | base64`);
          if (result.exitCode !== 0 || result.truncated) throw new Error(`Could not read ${path}.`);
          const chunk = Uint8Array.from(atob(result.stdout.replace(/\s+/g, "")), c => c.charCodeAt(0));
          if (!chunk.length || chunk.length > size - offset) throw new Error(`Incomplete read: ${path}.`);
          raw.set(chunk, offset);
          offset += chunk.length;
        }
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)), b => b.toString(16).padStart(2, "0")).join("");
        if (digest !== match[1]) throw new Error(`File changed during snapshot: ${path}.`);
        content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
        if (content.includes("\0")) throw new Error(`Binary file not supported: ${path}.`);
      }
      bytes += utf8ByteLength(content);
      if (bytes > LINUX_LIMITS.maxWorkspaceBytes) throw new Error("Workspace storage quota exceeded.");
      files.push({ path, content });
      nextHashes.set(path, match[1]);
    }
    const saved = await this.fs.syncFromProject(files);
    if (saved.rejected.length) throw new Error("Workspace snapshot rejected.");
    this.guestHashes = nextHashes;
  }

  /** Reconcile IDE changes against the last imported IDE revision, without
   * overwriting independently edited or newly created guest files. */
  async syncFilesToGuest(
    files: ReadonlyArray<{ path: string; content: string; updatedAt?: number }>,
  ): Promise<{ ok: boolean; synced: string[]; skipped: string[]; error?: string }> {
    this.queuedOperations++;
    const task = this.execQueue.then(async () => {
      const synced: string[] = [];
      const skipped: string[] = [];
      try {
        if (!this.worker || this.lifecycle.getSnapshot().state !== "ready") throw new Error("Linux runtime is not ready.");
        await this.snapshotGuest();
        const { delta, rejected } = computeFileSyncDelta(this.ideBaseline.listMap(), files, validateVirtualPath);
        if (rejected.length) return { ok: false, synced, skipped: rejected.map(r => r.path), error: "Invalid or oversized IDE files." };
        const updates: Array<{ path: string; entry?: VirtualFileEntry }> = [
          ...delta.upserted.map(entry => ({ path: entry.path, entry })),
          ...delta.deleted.map(path => ({ path })),
        ];
        for (const { path, entry } of updates) {
          const previous = this.ideBaseline.getFile(path)?.content;
          const current = this.fs.getFile(path)?.content;
          if (current !== previous && current !== entry?.content) {
            skipped.push(path);
            continue;
          }
          if (entry) {
            if (current !== entry.content) await this.writeGuestFile(path, entry.content);
          } else if (current !== undefined) {
            const command = buildGuestDeleteCommand(path);
            if (!command || (await this.quietExec(command)).exitCode !== 0) throw new Error(`Could not delete ${path}.`);
          }
          synced.push(path);
        }
        await this.snapshotGuest();
        // Advance baseline only for successful paths, so conflicts remain visible.
        for (const { path, entry } of updates) {
          if (!synced.includes(path)) continue;
          if (entry) {
            const saved = await this.ideBaseline.writeFile(path, entry.content);
            if (!saved.ok) throw new Error(saved.error ?? "Could not save IDE baseline.");
          } else await this.ideBaseline.deleteFile(path);
        }
        return { ok: !skipped.length, synced, skipped, error: skipped.length ? `IDE/Linux edit conflict: ${skipped.join(", ")}` : undefined };
      } catch (err) {
        return { ok: false, synced: [], skipped, error: err instanceof Error ? err.message : String(err) };
      }
    });
    const settled = task.finally(() => { this.queuedOperations--; });
    this.execQueue = settled.catch(() => undefined);
    return settled;
  }

  async pullWorkspace(files: ReadonlyArray<{ path: string; content: string; updatedAt: number }>) {
    this.queuedOperations++;
    const task = this.execQueue.then(async () => {
      if (!this.worker || this.lifecycle.getSnapshot().state !== "ready") throw new Error("Linux runtime is not ready.");
      await this.snapshotGuest();
      const merged = mergeLinuxFiles(
        this.ideBaseline.listFiles(), files, this.fs.listFiles(),
      );
      const { rejected } = computeFileSyncDelta(new Map(), merged.files, validateVirtualPath);
      if (rejected.length) throw new Error("Merged workspace exceeds file limits.");
      return merged;
    });
    const settled = task.finally(() => { this.queuedOperations--; });
    this.execQueue = settled.catch(() => undefined);
    return settled;
  }

  /**
   * Reads a file back from guest Linux `/workspace` into host IDE format.
   */
  async readFileFromGuest(
    relativePath: string,
  ): Promise<{ ok: boolean; content?: string; error?: string }> {
    const clean = validateVirtualPath(relativePath);
    if (!clean) return { ok: false, error: "Invalid or unsafe file path." };
    this.queuedOperations++;
    const task = this.execQueue.then(async () => {
      try {
        if (!this.worker || this.lifecycle.getSnapshot().state !== "ready") throw new Error("Linux runtime is not ready.");
        await this.snapshotGuest();
        const entry = this.fs.getFile(clean);
        return entry ? { ok: true, content: entry.content } : { ok: false, error: `File not found: ${clean}` };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    });
    const settled = task.finally(() => { this.queuedOperations--; });
    this.execQueue = settled.catch(() => undefined);
    return settled;
  }

  async stop(): Promise<void> {
    this.queuedOperations++;
    const task = this.execQueue.then(() => this.stopQueued());
    const settled = task.finally(() => { this.queuedOperations--; });
    this.execQueue = settled.catch(() => undefined);
    return settled;
  }

  private async stopQueued(): Promise<void> {
    if (this.worker && this.lifecycle.getSnapshot().state === "ready") {
      try { await this.snapshotGuest(); if (this.alpine.active) await this.alpine.save(); }
      catch (err) {
        this.lifecycle.transition("ready", "Linux disk or workspace save failed; Linux remains running.", { error: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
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
    if (this.worker) return { ok: false, error: "Restart blocked because workspace could not be saved." };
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
    this.ideBaseline.dispose();
    this.alpineRecipe.dispose();
    this.lifecycle.clearListeners();
    this.rawSerialListeners.clear();
    unregisterActiveSession(this.sessionKey);
  }

  private terminateWorker(): void {
    this.alpine.reset();
    this.relayAbort?.abort();
    for (const finish of this.diskWaiters.values()) finish(undefined, "Linux worker stopped.");
    for (const finish of this.artifactWaiters.values()) finish("Linux worker stopped.");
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
