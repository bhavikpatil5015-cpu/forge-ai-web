import { RuntimeManager } from "./runtime-manager.ts";
import {reviewProject,runLocal} from "./tools.ts";
import { diagnose } from "./cortex.ts";
import { loadProjects, type DevProject } from "./dev-workspace.ts";

export type StudioTask = {
  id: string;
  project: string;
  revision: number;
  path: string;
  request: string;
  state: "queued" | "running" | "completed" | "failed" | "cancelled";
  heartbeat: number;
  events: string[];
  step: number;
  attempt: number;
  error?: string;
  results?: {path:string;exitCode:number|null;durationMs:number}[];
};
const key = (user: string) => "forge:studio-task:" + user;
const active = new Map<string, { runtime: RuntimeManager; stop: boolean }>();
export function readTask(user: string): StudioTask | null {
  try {
    return JSON.parse(localStorage.getItem(key(user)) ?? "null");
  } catch {
    return null;
  }
}
export function interrupted(t: StudioTask) {
  return (
    ["queued", "running"].includes(t.state) && Date.now() - t.heartbeat > 10000
  );
}
export function stopTask(user: string) {
  const current = active.get(user);
  if (current) {
    current.stop = true;
    current.runtime.cancel();
  } else {
    const task = readTask(user);
    if (task) localStorage.setItem(key(user) + ":stop", task.id);
  }
}
export async function runTask(
  user: string,
  project: DevProject,
  path: string,
  request: string,
  stdin = "",
  resume?: StudioTask,
) {
  if (!navigator.locks) throw Error("Browser locks unavailable");
  return navigator.locks.request(
    key(user),
    { ifAvailable: true },
    async (lock) => {
      if (!lock) throw Error("A local task is already running");
      const prior = readTask(user);
      if (prior && Date.now() - prior.heartbeat < 500)
        throw Error("Wait 500 ms before retrying");
      if (
        resume &&
        (resume.id !== prior?.id ||
          resume.revision !== project.updatedAt ||
          resume.project !== project.id ||
          resume.attempt >= 3)
      )
        throw Error("Revision or retry limit reached. Start a new run.");
      const task: StudioTask = {
        id: resume?.id ?? crypto.randomUUID(),
        project: project.id,
        revision: project.updatedAt,
        path,
        request,
        state: "queued",
        heartbeat: Date.now(),
        events: resume?.events ?? [],
        step: resume?.step ?? 0,
        attempt: (resume?.attempt ?? 0) + 1,
      };
      const state = { runtime: new RuntimeManager(), stop: false };
      const save = (event?: string) => {
        if (event)
          task.events = [...task.events, event.slice(0, 8192)].slice(-32);
        task.heartbeat = Date.now();
        localStorage.setItem(key(user), JSON.stringify(task));
        window.dispatchEvent(new Event(key(user)));
      };
      save("Queued · " + project.name);
      active.set(user, state);
      const timer = setInterval(() => {
        if (localStorage.getItem(key(user) + ":stop") === task.id)
          stopTask(user);
        save();
      }, 750);
      try {
        localStorage.removeItem(key(user) + ":stop");
        task.state = "running";
        const {info,report} = reviewProject(project.files, request);
        const files = path ? [path] : info.tests.slice(0, 5);
        save(
          "Read " +
            project.files.map((f) => f.path).join(", ") +
            "\n" +
            info.context,
        );
        save(
          "Static analysis · " +
            report.findings.length +
            " findings\n" +
            info.issues.join("\n") +
            "\n" +
            info.plan.slice(0, 7).join("\n"),
        );
        if (!files.length)
          save("Static review only · no standalone JS tests found");
        for (; task.step < files.length;) {
          if (task.step) await new Promise((r) => setTimeout(r, 510));
          if (state.stop) throw Error("Cancelled");
          const file = project.files.find((f) => f.path === files[task.step]);
          if (!file) throw Error("File missing");
          save(
            (/[.]py$/i.test(file.path) ? "Pyodide · " : "QuickJS · ") +
              file.path,
          );
          let last = 0,
            buffer = "";
          const r = await runLocal(state.runtime,file, stdin, (line) => {
            buffer += line;
            if (performance.now() - last > 120) {
              save(buffer);
              buffer = "";
              last = performance.now();
            }
          });
          if (buffer) save(buffer);
          (task.results??=[]).push({path:file.path,exitCode:r.exitCode,durationMs:r.durationMs});
          save(
            file.path +
              " · exit " +
              r.exitCode +
              " · " +
              r.durationMs +
              " ms" +
              (r.truncated ? " · output truncated" : ""),
          );
          if (r.exitCode !== 0) {
            task.error = r.stderr.slice(-4096);
            throw Error(JSON.stringify(diagnose(r.stderr)));
          }
          task.step++;
          save("Finished " + file.path);
        }
        if (task.step === 0) {
          task.state = "failed";
          task.error = "No executable scripts ran (0 completed).";
          save("No scripts executed · 0 completed");
        } else {
          task.state = "completed";
          save("Review complete · " + task.step + " scripts exited normally");
        }
      } catch (e) {
        task.state = state.stop ? "cancelled" : "failed";
        save(String(e));
      } finally {
        clearInterval(timer);
        state.runtime.cancel();
        active.delete(user);
        window.dispatchEvent(new CustomEvent("orivelo-runtime",{detail:{user,task}}));
      }
    },
  );
}
export function retryTask(user: string, t: StudioTask, stdin = "") {
  const project = loadProjects("forge:dev-projects:" + user).find(
    (p) => p.id === t.project,
  );
  if (!project) throw Error("Project missing");
  return runTask(user, project, t.path, t.request, stdin, t);
}
