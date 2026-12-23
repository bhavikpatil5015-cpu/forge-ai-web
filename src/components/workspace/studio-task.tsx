import {LocalPlan} from "./local-plan";
import type {projectMemory} from "@/lib/project-memory";
import { useState, useEffect } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  Terminal,
  Wrench,
  XCircle,
  Clock,
} from "lucide-react";
import {
  readTask,
  interrupted,
  stopTask,
  retryTask,
  runTask,
} from "@/lib/studio-task";
import { applyReviewed, repair } from "@/lib/changes";
import type { DevProject, ProjectFile } from "@/lib/dev-workspace";

function taskTone(state: string) {
  if (state === "done" || state === "completed") return "pill-success";
  if (state === "failed" || state === "interrupted") return "pill-danger";
  if (state === "cancelled") return "pill-warning";
  if (state === "running" || state === "queued") return "pill-accent";
  return "";
}

function StatusIcon({ state }: { state: string }) {
  if (state === "done" || state === "completed")
    return <CheckCircle2 size={13} style={{ color: "var(--success)" }} />;
  if (state === "failed" || state === "interrupted")
    return <XCircle size={13} style={{ color: "var(--danger)" }} />;
  if (state === "running" || state === "queued")
    return <Clock size={13} style={{ color: "var(--accent)" }} />;
  return <Terminal size={13} style={{ color: "var(--muted)" }} />;
}

export function TaskPanel({
  user,
  memory,
  project,
  file,
  update,
}: {
  user: string;
  memory?:ReturnType<typeof projectMemory>;
  project?: DevProject;
  file?: ProjectFile | null;
  update?: (p: DevProject) => boolean;
}) {
  const [latest, set] = useState(() => readTask(user)),
    [stdin, input] = useState(""),
    [request, ask] = useState(""),
    [error, fail] = useState(""),
    [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const task=project && latest?.project!==project.id?null:latest
  useEffect(() => {
    const refresh = () => set(readTask(user));
    const key = "forge:studio-task:" + user;
    window.addEventListener(key, refresh);
    window.addEventListener("storage", refresh);
    const timer = setInterval(() => {
      if (task && ["running", "queued"].includes(task.state)) refresh();
    }, 2000);
    return () => {
      clearInterval(timer);
      window.removeEventListener(key, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [user, task]);

  const busy =
    task && !interrupted(task) && ["running", "queued"].includes(task.state);
  const displayState = task
    ? interrupted(task)
      ? "interrupted"
      : task.state
    : "idle";

  async function attempt(action: () => Promise<void>) {
    try {
      fail("");
      await action();
    } catch (e) {
      fail(String(e));
    }
  }

  async function copyText(text: string, idx: number) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1400);
    } catch {
      setCopiedIdx(null);
    }
  }

  if (!project && !task) return null;

  const fixed =
    file &&
    repair(
      file.path,
      file.content,
      task?.project === project?.id &&
        task?.revision === project?.updatedAt &&
        task?.path === file.path
        ? (task.error ?? "")
        : "",
    );

  return (
    <details open className="task-console">
      <summary className="task-console-summary">
        <span className="task-console-title">
          <StatusIcon state={displayState} />
          <span>Local development · browser only</span>
        </span>
        {task && (
          <span className={`pill ${taskTone(displayState)}`}>
            {displayState}
          </span>
        )}
      </summary>

      <div className="task-console-body">
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          QuickJS WASM worker · synchronous standalone <code>.js or .ts</code> only.
          Shell, Node.js, filesystem, and network access are unavailable.
        </p>

        {project && (
          <div className="task-console-controls">
            <div className="task-input-grid">
              <input
                className="field side-search-input"
                placeholder="Review focus or requirement"
                aria-label="Review focus or requirement"
                maxLength={500}
                value={request}
                onChange={(e) => ask(e.target.value)}
              />
              <input
                className="field side-search-input"
                placeholder="stdin (global string)"
                aria-label="Standard input"
                maxLength={4096}
                value={stdin}
                onChange={(e) => input(e.target.value)}
              />
            </div>

            {memory && <LocalPlan key={JSON.stringify([user,project.id])} user={user} project={project} request={request} memory={memory} />}
            <div className="task-btn-row">
              <button
                type="button"
                className="btn btn-sm btn-accent"
                disabled={!!busy || !file || !/\.[jt]s$/.test(file.path)}
                onClick={() =>
                  file &&
                  attempt(() => runTask(user, project, file.path, request, stdin))
                }
              >
                <Play size={12} /> Run {file?.path.endsWith(".ts")?"TS":"JS"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!!busy}
                onClick={() =>
                  attempt(() => runTask(user, project, "", request, stdin))
                }
              >
                <Terminal size={12} /> Review + run up to 5 standalone tests
              </button>
              {busy && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => stopTask(user)}
                >
                  <Square size={11} /> Stop task
                </button>
              )}
              {task &&
                (interrupted(task) ||
                  ["cancelled", "failed"].includes(task.state)) &&
                task.attempt < 3 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => attempt(() => retryTask(user, task, stdin))}
                  >
                    <RotateCcw size={12} /> Resume with current stdin
                  </button>
                )}
            </div>

            {fixed && file && update && (
              <details className="task-fix-card" open>
                <summary className="task-fix-summary">
                  <Wrench size={13} style={{ color: "var(--accent)" }} />
                  <span>Review suggested fix for {file.path}</span>
                </summary>
                <pre className="task-output-pre">{fixed}</pre>
                <button
                  type="button"
                  className="btn btn-sm btn-accent"
                  disabled={!!busy}
                  onClick={() =>
                    attempt(async () => {
                      const next = applyReviewed(project, {
                        tool: "write",
                        path: file.path,
                        before: file.content,
                        content: fixed,
                      });
                      if (update(next) && file.path.endsWith(".js"))
                        await runTask(user, next, file.path, request, stdin);
                    })
                  }
                >
                  Apply with checkpoint{" "}
                  {file.path.endsWith(".js") ? "and rerun" : ""}
                </button>
              </details>
            )}
          </div>
        )}

        {!project && busy && (
          <div className="task-btn-row">
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => stopTask(user)}
            >
              <Square size={11} /> Stop task
            </button>
          </div>
        )}

        {task && (
          <div className="task-events-wrap">
            <div className="task-meta-line">
              <code>{task.id}</code>
              <span>· attempt {task.attempt}</span>
              {task.request && <span>· {task.request}</span>}
            </div>
            <div className="task-events-list">
              {task.events.map((e, i) => {
                const heading = e.split("\n")[0].slice(0, 90);
                return (
                  <details
                    key={i}
                    className="task-event-card"
                    open={i >= task.events.length - 3}
                  >
                    <summary className="task-event-summary">
                      <span className="task-event-label">
                        <ChevronRight size={12} className="chev-closed" />
                        <ChevronDown size={12} className="chev-open" />
                        <span>{heading}</span>
                      </span>
                      <button
                        type="button"
                        className="iconbtn task-copy-btn"
                        aria-label="Copy output"
                        title="Copy output"
                        onClick={(ev) => {
                          ev.preventDefault();
                          ev.stopPropagation();
                          void copyText(e, i);
                        }}
                      >
                        {copiedIdx === i ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                    </summary>
                    <pre className="task-output-pre">{e}</pre>
                  </details>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="task-error-bar">
            <ShieldAlert size={13} />
            <span>{error}</span>
          </div>
        )}
      </div>
    </details>
  );
}
