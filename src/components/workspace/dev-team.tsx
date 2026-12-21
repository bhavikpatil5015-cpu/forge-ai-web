import { Projects } from "./projects";
import { makeId } from "@/lib/workspace";
import type { ForgeState, Update } from "@/lib/workspace";
import { Plus, Trash2 } from "lucide-react";
const members = [
  { name: "Team Leader", role: "Plans and coordinates work" },
  { name: "Architect", role: "Shapes the system approach" },
  { name: "UI/UX Designer", role: "Designs clear experiences" },
  { name: "Developer", role: "Builds the solution" },
  { name: "Tester", role: "Checks expected behavior" },
  { name: "Debugger", role: "Resolves implementation issues" },
  { name: "Code Reviewer", role: "Reviews quality and clarity" },
];
export function DevTeam({
  state,
  user,
  update,
}: {
  state: ForgeState;
  user: string;
  update: Update;
}) {
  return (
    <div className="module-page">
      <span className="eyebrow">Seven roles, one shared mission</span>
      <h1>Forge Dev Team</h1>
      <p className="muted module-intro">
        Coordinate a software project through a clear team structure. Assign
        tasks and run a sequential planning, code generation and review cycle.
      </p>
      <div className="team-grid">
        {members.map((m, i) => (
          <div className="card team-card" key={m.name}>
            <span className="pill">0{i + 1}</span>
            <h3>{m.name}</h3>
            <p className="muted">{m.role}</p>
          </div>
        ))}
      </div>
      <div className="task-grid">
        <div className="card task-panel">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <h3>Task assignments</h3>
            <button
              className="iconbtn"
              aria-label="Add task"
              onClick={() => {
                const title = window.prompt("New task");
                const id = makeId();
                if (title?.trim())
                  update((s) =>
                    s.tasks.some((t) => t.id === id)
                      ? s
                      : {
                          ...s,
                          tasks: [
                            ...s.tasks,
                            {
                              id,
                              title: title.trim(),
                              owner: "Team Leader",
                              done: false,
                            },
                          ],
                        },
                  );
              }}
            >
              <Plus size={19} />
            </button>
          </div>
          {state.tasks.map((t) => (
            <div
              className="task-row"
              key={t.id}
              style={{ display: "flex", gap: 10, alignItems: "center" }}
            >
              <input
                type="checkbox"
                checked={t.done}
                aria-label={`Complete ${t.title}`}
                onChange={() =>
                  update((s) => ({
                    ...s,
                    tasks: s.tasks.map((x) =>
                      x.id === t.id ? { ...x, done: !t.done } : x,
                    ),
                  }))
                }
              />
              <div style={{ flex: 1 }}>
                <div
                  style={{ textDecoration: t.done ? "line-through" : "none" }}
                >
                  {t.title}
                </div>
                <select
                  value={t.owner}
                  aria-label={`Assign ${t.title}`}
                  onChange={(e) => {
                    const owner = e.target.value;
                    update((s) =>
                      s.tasks.find((x) => x.id === t.id)?.owner !== t.owner
                        ? s
                        : {
                            ...s,
                            tasks: s.tasks.map((x) =>
                              x.id === t.id ? { ...x, owner } : x,
                            ),
                          },
                    );
                  }}
                  style={{
                    border: 0,
                    background: "transparent",
                    color: "var(--muted)",
                    fontSize: 11,
                  }}
                >
                  {members.map((m) => (
                    <option key={m.name}>{m.name}</option>
                  ))}
                </select>
              </div>
              <button
                className="iconbtn"
                aria-label={`Delete task ${t.title}`}
                onClick={() =>
                  update((s) =>
                    JSON.stringify(s.tasks.find((x) => x.id === t.id)) !==
                    JSON.stringify(t)
                      ? s
                      : {
                          ...s,
                          tasks: s.tasks.filter((x) => x.id !== t.id),
                        },
                  )
                }
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
        <div className="card task-panel">
          <h3>Execution progress</h3>
          <strong style={{ fontSize: 42 }}>
            {state.tasks.length
              ? Math.round(
                  (state.tasks.filter((t) => t.done).length /
                    state.tasks.length) *
                    100,
                )
              : 0}
            %
          </strong>
          <p className="muted">
            {state.tasks.filter((t) => t.done).length} of {state.tasks.length}{" "}
            tasks completed
          </p>
          <div className="progress">
            <span
              style={{
                width: `${state.tasks.length ? (state.tasks.filter((t) => t.done).length / state.tasks.length) * 100 : 0}%`,
              }}
            />
          </div>
          <h3 style={{ marginTop: 35 }}>How this works</h3>
          <p className="muted" style={{ lineHeight: 1.7, fontSize: 13 }}>
            Use this board to prepare assignments and mark progress. Runs
            generate plans, code and reviews. No code executes.
          </p>
        </div>
      </div>
      <Projects user={user} tasks={state.tasks} view="team" />{" "}
    </div>
  );
}
