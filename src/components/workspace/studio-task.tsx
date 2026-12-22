import { useState, useEffect } from "react";
import {
  readTask,
  interrupted,
  stopTask,
  retryTask,
  runTask,
} from "@/lib/studio-task";
import { applyReviewed, repair } from "@/lib/changes";
import type { DevProject, ProjectFile } from "@/lib/dev-workspace";
export function TaskPanel({
  user,
  project,
  file,
  update,
}: {
  user: string;
  project?: DevProject;
  file?: ProjectFile | null;
  update?: (p: DevProject) => boolean;
}) {
  const [task, set] = useState(() => readTask(user)),
    [stdin, input] = useState(""),
    [request, ask] = useState(""),
    [error, fail] = useState("");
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
  async function attempt(action: () => Promise<void>) {
    try {
      fail("");
      await action();
    } catch (e) {
      fail(String(e));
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
      <summary>
        Local development · browser only{" "}
        {task && " · " + (interrupted(task) ? "interrupted" : task.state)}
      </summary>
      {project && (
        <>
          <input
            className="field"
            placeholder="Review focus or requirement"
            maxLength={500}
            value={request}
            onChange={(e) => ask(e.target.value)}
          />
          <input
            className="field"
            placeholder="stdin (global string)"
            maxLength={4096}
            value={stdin}
            onChange={(e) => input(e.target.value)}
          />
          <button
            className="studio-tab"
            disabled={!!busy || !file?.path.endsWith(".js")}
            onClick={() =>
              file &&
              attempt(() => runTask(user, project, file.path, request, stdin))
            }
          >
            Run JS
          </button>
          <button
            className="studio-tab"
            disabled={!!busy}
            onClick={() =>
              attempt(() => runTask(user, project, "", request, stdin))
            }
          >
            Review + run up to 5 standalone tests
          </button>
          {fixed && file && update && (
            <details>
              <summary>Review suggested fix</summary>
              <pre>{fixed}</pre>
              <button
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
        </>
      )}
      {busy && (
        <button className="studio-tab" onClick={() => stopTask(user)}>
          Stop task
        </button>
      )}
      {task && (
        <>
          <small>
            {task.id} · attempt {task.attempt} · {task.request}
          </small>
          {(interrupted(task) ||
            ["cancelled", "failed"].includes(task.state)) &&
            task.attempt < 3 && (
              <button
                className="studio-tab"
                onClick={() => attempt(() => retryTask(user, task, stdin))}
              >
                Resume with current stdin
              </button>
            )}
          {task.events.map((e, i) => (
            <details key={i} open={i >= task.events.length - 3}>
              <summary>{e.split("\n")[0].slice(0, 90)}</summary>
              <pre>{e}</pre>
            </details>
          ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
