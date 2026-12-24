/**
 * Orivelo AI — Phase 5.2.2 Lazy-Loaded Browser Python Execution Engine
 *
 * Uses version-pinned Pyodide loaded strictly inside an isolated Web Worker on
 * demand — ZERO bytes added to the Cloudflare Worker bundle.
 * Never exposes application credentials, tokens, or DOM state to Python code.
 */

import type { ExecutionResult } from "../../server/execution-runtime.ts";

export const PYODIDE_VERSION = "0.27.5";
export const PYODIDE_CDN_BASE = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

export interface PythonRunnerOptions {
  code: string;
  stdin?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  signal?: AbortSignal;
  onOutput?: (channel: "stdout" | "stderr", line: string) => void;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_BYTES = 65_536;

/**
 * Module-scoped reusable Pyodide worker so consecutive Python executions reuse
 * the already-loaded WASM runtime instead of re-downloading/re-compiling.
 * Terminated immediately on cancellation, timeout, worker error, or explicit dispose.
 */
let sharedWorker: Worker | null = null;
let sharedWorkerUrl: string | null = null;
let activePythonRun = false;

export function isPythonBrowserRuntimeAvailable(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof WebAssembly !== "undefined"
  );
}

/**
 * Explicitly terminate and release the cached Pyodide Web Worker.
 */
export function disposePythonRuntime(): void {
  if (sharedWorker) {
    try {
      sharedWorker.terminate();
    } catch {
      // Ignore termination errors during teardown.
    }
    sharedWorker = null;
  }
  if (sharedWorkerUrl) {
    try {
      URL.revokeObjectURL(sharedWorkerUrl);
    } catch {
      // Ignore revoke errors during teardown.
    }
    sharedWorkerUrl = null;
  }
  activePythonRun = false;
}

function getOrCreatePyodideWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  const blob = new Blob([buildPyodideWorkerSource(PYODIDE_CDN_BASE)], {
    type: "text/javascript",
  });
  sharedWorkerUrl = URL.createObjectURL(blob);
  sharedWorker = new Worker(sharedWorkerUrl);
  return sharedWorker;
}

/**
 * Generates an isolated Blob Web Worker script that lazy-loads pinned Pyodide
 * only when Python execution is explicitly requested.
 */
function buildPyodideWorkerSource(cdnBase: string): string {
  return `
"use strict";
let pyodideReady = null;
async function ensurePyodide() {
  if (!pyodideReady) {
    importScripts(${JSON.stringify(cdnBase + "pyodide.js")});
    pyodideReady = loadPyodide({ indexURL: ${JSON.stringify(cdnBase)} });
  }
  return pyodideReady;
}
self.onmessage = async (event) => {
  const { code, stdin, maxOutputBytes } = event.data || {};
  const start = performance.now();
  let remaining = typeof maxOutputBytes === "number" ? maxOutputBytes : 65536;
  let stdout = "";
  let stderr = "";
  let truncated = false;
  const emit = (channel, text) => {
    const str = String(text ?? "") + "\\n";
    if (remaining <= 0) { truncated = true; return; }
    const slice = str.slice(0, remaining);
    remaining -= slice.length;
    if (slice.length < str.length) truncated = true;
    if (channel === "stdout") stdout += slice;
    else stderr += slice;
    self.postMessage({ type: "output", channel, line: slice });
  };
  try {
    const pyodide = await ensurePyodide();
    pyodide.setStdout({ batched: (line) => emit("stdout", line) });
    pyodide.setStderr({ batched: (line) => emit("stderr", line) });
    pyodide.globals.set("__ORIVELO_STDIN__", String(stdin ?? ""));
    await pyodide.runPythonAsync(String(code ?? ""));
    self.postMessage({
      type: "done",
      result: {
        stdout,
        stderr,
        exitCode: 0,
        durationMs: Math.round(performance.now() - start),
        truncated,
      },
    });
  } catch (err) {
    emit("stderr", err && err.message ? err.message : String(err));
    self.postMessage({
      type: "done",
      result: {
        stdout,
        stderr,
        exitCode: 1,
        durationMs: Math.round(performance.now() - start),
        truncated,
      },
    });
  }
};
`;
}

/**
 * Execute Python code inside a lazy-loaded, reusable, isolated Pyodide Web Worker.
 * Requires network access to the pinned Pyodide CDN on first run (reused thereafter).
 * Terminates and resets the worker only on cancellation, timeout, or fatal worker error.
 */
export async function executePythonInBrowser(
  options: PythonRunnerOptions,
): Promise<ExecutionResult> {
  if (!isPythonBrowserRuntimeAvailable()) {
    throw Error(
      "Python WASM runtime requires a browser environment with Web Workers and WebAssembly.",
    );
  }
  if (activePythonRun) {
    throw Error("Python runtime is already busy executing another script.");
  }
  activePythonRun = true;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const worker = getOrCreatePyodideWorker();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let mustReset = false;

  let rejectOnAbort: (() => void) | undefined;
  const onAbort = () => {
    mustReset = true;
    disposePythonRuntime();
    rejectOnAbort?.();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    return await new Promise<ExecutionResult>((resolve, reject) => {
      if (options.signal?.aborted) {
        mustReset = true;
        reject(Error("Python execution cancelled"));
        return;
      }
      rejectOnAbort = () => reject(Error("Python execution cancelled"));
      timer = setTimeout(() => {
        mustReset = true;
        disposePythonRuntime();
        reject(Error("Python execution timed out"));
      }, timeoutMs);

      const handleError = () => {
        mustReset = true;
        reject(
          Error(
            "Failed to initialize Python WASM runtime (Pyodide CDN may be blocked or offline).",
          ),
        );
      };

      const handleMessage = ({ data }: MessageEvent) => {
        if (!data) return;
        if (data.type === "output") {
          options.onOutput?.(data.channel, data.line);
        } else if (data.type === "done") {
          resolve(data.result as ExecutionResult);
        }
      };

      worker.addEventListener("error", handleError, { once: true });
      worker.addEventListener("message", handleMessage);

      const origFinally = () => {
        worker.removeEventListener("error", handleError);
        worker.removeEventListener("message", handleMessage);
      };
      const wrapResolve = resolve;
      resolve = (v) => {
        origFinally();
        wrapResolve(v);
      };
      const wrapReject = reject;
      reject = (e) => {
        origFinally();
        wrapReject(e);
      };

      worker.postMessage({
        code: options.code,
        stdin: options.stdin ?? "",
        maxOutputBytes,
      });
    });
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
    if (mustReset) {
      disposePythonRuntime();
    } else {
      activePythonRun = false;
    }
  }
}
