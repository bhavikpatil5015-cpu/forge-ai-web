import { RuntimeManager } from "../runtime-manager.ts";
import { readTask, runTask, stopTask } from "../studio-task.ts";
import {
  getExecutionRuntimeStatus,
  DEFAULT_EXECUTION_LIMITS,
  type ExecutionResult,
} from "../../server/execution-runtime.ts";
import type { DevProject } from "../dev-workspace.ts";

export const remoteOnly = [
  "execute_command",
  "install_dependencies",
  "build_project",
  "start_preview",
] as const;
type Scope = { user: string; project: string; session: string };
export interface IsolatedAdapter {
  health(
    signal: AbortSignal,
  ): Promise<ReturnType<typeof getExecutionRuntimeStatus>>;
  connect(
    scope: Scope,
    limits: typeof DEFAULT_EXECUTION_LIMITS,
    signal: AbortSignal,
  ): Promise<void>;
  execute(
    scope: Scope,
    operation: (typeof remoteOnly)[number] | "run_script" | "run_tests",
    args: readonly string[],
    signal: AbortSignal,
    output: (channel: "stdout" | "stderr", text: string) => void,
  ): Promise<ExecutionResult>;
  terminate(scope: Scope, processId?: string): Promise<void>;
}
export function capabilities() {
  const { available } = new RuntimeManager().health();
  return {
    browser: {
      available,
      languages: available ? ["js", "ts"] : [],
      standalone: true,
    },
    remote: getExecutionRuntimeStatus(),
  };
}
export async function runtimeTool(
  user: string,
  p: DevProject,
  name: string,
  path: string,
  signal: AbortSignal,
) {
  const key = JSON.stringify(["runtime", user, p.id]);
  const task = readTask(user);
  const current = task?.project === p.id ? task : null;
  const session = localStorage.getItem(key);
  if (name === "runtime_status")
    return { ...capabilities(), session, task: current?.state };
  if (name === "get_execution_logs") return current;
  if (name === "stop_process" || name === "terminate_session") {
    if (current && ["queued", "running"].includes(current.state))
      stopTask(user);
    if (name === "terminate_session") localStorage.removeItem(key);
    return { terminationRequested: !!current };
  }
  if (remoteOnly.some((x) => x === name))
    throw Error(getExecutionRuntimeStatus().reason);
  if (!capabilities().browser.available)
    throw Error("QuickJS worker unavailable");
  const id = session ?? crypto.randomUUID();
  localStorage.setItem(key, id);
  if (name === "create_session") return { session: id };
  if (
    name === "run_tests" &&
    !p.files.some((f) => /(?:^|[./_-])(?:spec|test)\.js$/i.test(f.path))
  )
    throw Error("No standalone JS tests");
  const stop = () => stopTask(user);
  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await runTask(user, p, name === "run_tests" ? "" : path, name);
    const result = readTask(user);
    if (result?.project !== p.id || !result.results?.length)
      throw Error(result?.state ?? "Execution interrupted");
    return result;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
