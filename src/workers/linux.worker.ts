/**
 * Orivelo Linux Engine — Dedicated Web Worker (v86 x86-to-WASM Isolation)
 *
 * Runs the Linux VM strictly off the main UI thread so Android Chrome stays
 * responsive during kernel boot and CPU-bound command execution.
 *
 * Performance:
 * - Loads `libv86.js` lazily ONLY when a `boot` command arrives.
 * - Coalesces `serial0-output-byte` events into batched `Uint8Array` frames
 *   (flushed every 12ms or at 4096 bytes) instead of spamming postMessage/byte.
 * - Never accesses DOM, cookies, auth tokens, or server credentials.
 */

import type {
  LinuxWorkerEvent,
  LinuxWorkerRequest,
} from "../lib/linux-engine/types.ts";

interface V86Instance {
  add_listener(event: string, cb: (...args: unknown[]) => void): void;
  serial0_send(data: string): void;
  create_file(path: string, data: Uint8Array): Promise<void>;
  fs9p: { SearchPath(path: string): { id: number }; Read(id: number, offset: number, length: number): Promise<Uint8Array> };
  stop(): void;
  restart(): void;
  destroy(): void;
}

type V86Constructor = new (options: Record<string, unknown>) => V86Instance;

let emulator: V86Instance | null = null;
let outputBytes: number[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let allocatedMemoryMb = 0;

function emit(event: LinuxWorkerEvent, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    (self as unknown as { postMessage: (msg: unknown, transfer: Transferable[]) => void })
      .postMessage(event, transfer);
  } else {
    self.postMessage(event);
  }
}

function flushOutput(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (outputBytes.length === 0) return;
  const chunk = new Uint8Array(outputBytes);
  outputBytes = [];
  emit({ type: "serial-output", bytes: chunk }, [chunk.buffer]);
}

function queueSerialByte(byte: number): void {
  outputBytes.push(byte & 0xff);
  if (outputBytes.length >= 4096) {
    flushOutput();
    return;
  }
  if (flushTimer === null) {
    flushTimer = setTimeout(flushOutput, 12);
  }
}

function reportMemory(): void {
  const perf =
    typeof performance !== "undefined"
      ? (performance as unknown as {
          memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
        })
      : undefined;
  emit({
    type: "memory",
    heapUsedMb: perf?.memory
      ? Math.round((perf.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10
      : null,
    heapLimitMb: perf?.memory
      ? Math.round((perf.memory.jsHeapSizeLimit / (1024 * 1024)) * 10) / 10
      : null,
    allocatedMemoryMb,
  });
}

async function loadV86Constructor(loaderUrl: string): Promise<V86Constructor> {
  const scope = globalThis as unknown as {
    V86?: V86Constructor;
    V86Starter?: V86Constructor;
    importScripts?: (...urls: string[]) => void;
  };
  if (scope.V86) return scope.V86;
  if (scope.V86Starter) return scope.V86Starter;

  if (typeof scope.importScripts === "function") {
    scope.importScripts(loaderUrl);
    if (scope.V86) return scope.V86;
    if (scope.V86Starter) return scope.V86Starter;
  }

  // Module worker fallback: fetch & evaluate loader script in worker scope.
  const res = await fetch(loaderUrl, { credentials: "same-origin" });
  if (!res.ok) {
    throw new Error(`Failed to fetch v86 loader (${loaderUrl}): HTTP ${res.status}`);
  }
  const source = await res.text();
  const fn = new Function(source);
  fn.call(globalThis);
  const ctor = scope.V86 ?? scope.V86Starter;
  if (!ctor) {
    throw new Error("v86 loader did not expose V86 or V86Starter constructor.");
  }
  return ctor;
}

function destroyEmulator(): void {
  flushOutput();
  if (emulator) {
    try {
      emulator.stop();
    } catch {
      // Ignore stop errors
    }
    try {
      emulator.destroy();
    } catch {
      // Ignore destroy errors
    }
    emulator = null;
  }
}

self.onmessage = async (event: MessageEvent<LinuxWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  try {
    switch (msg.type) {
      case "boot": {
        destroyEmulator();
        allocatedMemoryMb = msg.memoryMb;
        emit({
          type: "state",
          state: "booting",
          detail: `Starting v86 (${msg.memoryMb} MB RAM)…`,
        });

        const startedAt = performance.now();
        const V86 = await loadV86Constructor(msg.loaderUrl);

        emulator = new V86({
          memory_size: msg.memoryMb * 1024 * 1024,
          vga_memory_size: 2 * 1024 * 1024,
          wasm_fn: async (env: WebAssembly.Imports) => {
            const { instance } = await WebAssembly.instantiate(msg.assets.wasm, env);
            return instance.exports;
          },
          bios: { buffer: msg.assets.bios },
          vga_bios: { buffer: msg.assets.vgabios },
          bzimage: { buffer: msg.assets.kernel },
          cmdline: msg.cmdline,
          filesystem: {}, // Private in-memory host9p mount, no browser/host filesystem access.
          autostart: true,
          disable_speaker: true,
          disable_mouse: true,
          disable_keyboard: true,
        });

        emulator.add_listener("serial0-output-byte", (byte: unknown) => {
          if (typeof byte === "number") queueSerialByte(byte);
        });

        emulator.add_listener("emulator-ready", () => {
          const bootTimeMs = Math.round(performance.now() - startedAt);
          emit({ type: "boot-complete", bootTimeMs });
          emit({
            type: "state",
            state: "ready",
            detail: `v86 emulator initialized in ${bootTimeMs}ms.`,
          });
          reportMemory();
        });
        break;
      }

      case "read-disk": {
        try {
          if (!emulator) throw new Error("Linux is stopped.");
          if (!Number.isSafeInteger(msg.offset) || msg.offset < 0 || !Number.isSafeInteger(msg.length) || msg.length < 1 || msg.length > 4 * 1024 * 1024 || msg.offset + msg.length > 256 * 1024 * 1024) throw new Error("Invalid disk chunk range.");
          const inode = emulator.fs9p.SearchPath("orivelo-disk.tar.gz").id;
          if (inode < 0) throw new Error("Disk archive missing.");
          const bytes = await emulator.fs9p.Read(inode, msg.offset, msg.length);
          if (bytes.byteLength !== msg.length) throw new Error("Incomplete disk chunk.");
          const data = new Uint8Array(bytes).buffer;
          emit({ type: "disk-read", id: msg.id, data }, [data]);
        } catch (error) {
          emit({ type: "disk-read", id: msg.id, error: error instanceof Error ? error.message : "Disk read failed." });
        }
        break;
      }
      case "stage-artifact": {
        try {
          if (!emulator || msg.data.byteLength > 8 * 1024 * 1024) throw new Error("Artifact transfer unavailable or oversized.");
          await emulator.create_file("orivelo-transfer", new Uint8Array(msg.data));
          emit({ type: "artifact-staged", id: msg.id });
        } catch (error) {
          emit({ type: "artifact-staged", id: msg.id, error: error instanceof Error ? error.message : "Artifact transfer failed." });
        }
        break;
      }
      case "serial-send":
        emulator?.serial0_send(msg.data);
        break;

      case "interrupt":
        // ASCII ETX (Ctrl+C / SIGINT)
        emulator?.serial0_send("\x03");
        break;

      case "memory-check":
        reportMemory();
        break;

      case "stop":
        destroyEmulator();
        emit({ type: "state", state: "stopped", detail: "v86 runtime stopped." });
        break;

      case "restart":
        emulator?.restart();
        break;
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unhandled error in Linux worker.";
    emit({ type: "error", message, recoverable: false });
  }
};
