import type { ExecutionResult } from "../server/execution-runtime.ts";
import {
  normalizePath,
  type ProjectFile,
  MAX_FILE_BYTES,
} from "./dev-workspace.ts";
import { executePythonInBrowser } from "./engine/python-runner.ts";

export class RuntimeManager {
  private current?: {
    worker?: Worker;
    cancel: () => void;
    start: number;
    bytes: number;
  };
  private last = -Infinity;
  health() {
    return {
      available:
        typeof Worker !== "undefined" && typeof WebAssembly !== "undefined",
      busy: !!this.current,
      elapsed: this.current ? performance.now() - this.current.start : 0,
      outputBytes: this.current?.bytes ?? 0,
    };
  }
  cancel() {
    this.current?.cancel();
  }
  async execute(
    file: ProjectFile,
    stdin = "",
    onOutput?: (s: string) => void,
  ): Promise<ExecutionResult> {
    const start = performance.now();
    const isPython = /[.]py$/i.test(file.path);
    const isJsTs = /[.][jt]s$/i.test(file.path);
    if (
      !this.health().available ||
      this.current ||
      start - this.last < 500 ||
      normalizePath(file.path) !== file.path ||
      (!isJsTs && !isPython) ||
      new TextEncoder().encode(file.content).length > MAX_FILE_BYTES ||
      stdin.length > 4096
    )
      throw Error(
        "Only one bounded .js, .ts, or .py script can run at a time. Retry after 500 ms.",
      );
    this.last = start;
    if (isPython) {
      const controller = new AbortController();
      this.current = {
        start,
        bytes: 0,
        cancel: () => controller.abort(),
      };
      try {
        return await executePythonInBrowser({
          code: file.content,
          stdin,
          signal: controller.signal,
          onOutput: (_channel, line) => {
            if (this.current) {
              this.current.bytes += new TextEncoder().encode(line).length;
            }
            onOutput?.(line);
          },
        });
      } finally {
        this.current = undefined;
      }
    }
    const worker = new Worker(new URL("./quick.worker.ts", import.meta.url));
    let timer: number | undefined;
    try {
      return await new Promise<ExecutionResult>((resolve, reject) => {
        this.current = {
          worker,
          start,
          bytes: 0,
          cancel: () => {
            worker.terminate();
            reject(Error("Cancelled"));
          },
        };
        timer = window.setTimeout(
          () => reject(Error("Sandbox timed out")),
          5000,
        );
        worker.onerror = () => reject(Error("Worker failed"));
        worker.onmessage = ({ data }) => {
          if (data.failure) reject(Error(data.failure));
          else if (data.result) resolve(data.result);
          else if (this.current?.worker === worker) {
            this.current.bytes += new TextEncoder().encode(data.line).length;
            onOutput?.(data.line);
          }
        };
        worker.postMessage({ path: file.path, content: file.content, stdin });
      });
    } finally {
      worker.terminate();
      window.clearTimeout(timer);
      this.current = undefined;
    }
  }
}
