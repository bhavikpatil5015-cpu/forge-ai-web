import type { DevProject } from "../dev-workspace.ts";
export const graphKey = (user: string, id: string) =>
  JSON.stringify(["codegraph-v2", user, id]);
export function lookup(
  user: string,
  p: DevProject,
  tool: string,
  q = "",
  budget = 1500,
  signal?: AbortSignal,
  progress?: (s: string) => void,
) {
  return new Promise<unknown>((resolve, reject) => {
    signal?.throwIfAborted();
    const w = new Worker(new URL("./index.worker.ts", import.meta.url));
    const abort = () => finish("Index cancelled");
    const timer = setTimeout(() => finish("Index timed out"), 30000);
    function finish(error?: string, value?: unknown) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      w.terminate();
      if (error) reject(Error(error));
      else resolve(value);
    }
    signal?.addEventListener("abort", abort, { once: true });
    w.onerror = () => finish("Index worker unavailable");
    w.onmessage = ({ data }) =>
      data.progress
        ? progress?.(data.progress)
        : finish(data.error, data.result);
    w.postMessage({
      key: graphKey(user, p.id),
      files: p.files,
      tool,
      q,
      budget,
    });
  });
}
