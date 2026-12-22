import { useState } from "react";
import { Projects } from "./projects";
import { Button } from "@/components/ui/button";
import { makeId } from "@/lib/workspace";
import type { ForgeState, Update } from "@/lib/workspace";
import { Plus, Trash2 } from "lucide-react";

const members = [
  { name: "Team Leader", role: "Plans and coordinates work" },
  { name: "Architect", role: "Shapes the system approach" },
  { name: "UI/UX Designer", role: "Designs clear experiences" },
  { name: "Developer", role: "Drafts the solution" },
  { name: "Tester", role: "Checks expected behavior" },
  { name: "Debugger", role: "Identifies implementation issues" },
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
  const [newTask, setNewTask] = useState("");
  const doneCount = state.tasks.filter((t) => t.done).length;
  const pct = state.tasks.length
    ? Math.round((doneCount / state.tasks.length) * 100)
    : 0;

  function addTask() {
    const title = newTask.trim();
    if (!title) return;
    const id = makeId();
    update((s) =>
      s.tasks.some((t) => t.id === id)
        ? s
        : {
            ...s,
            tasks: [
              ...s.tasks,
              { id, title, owner: "Team Leader", done: false },
            ],
          },
    );
    setNewTask("");
  }

  return (
    <div className="module-page">
      <div className="module-header">
        <span className="eyebrow">Seven roles · Text-only planning</span>
        <h1>Forge Dev Team</h1>
        <p className="module-intro">
          Organize project tasks across seven roles and save development briefs.
          Runs produce text plans and reviews only—no code execution occurs.
        </p>
      </div>

      <div className="team-grid">
        {members.map((m, i) => (
          <div className="card team-card" key={m.name}>
            <span className="pill">0{i + 1}</span>
            <h3>{m.name}</h3>
            <p>{m.role}</p>
          </div>
        ))}
      </div>

      <div className="task-grid">
        <div className="card task-panel">
          <h3>Task assignments</h3>
          <form
            className="task-add-row"
            onSubmit={(e) => {
              e.preventDefault();
              addTask();
            }}
          >
            <input
              className="field"
              aria-label="New task title"
              placeholder="Add a task…"
              maxLength={240}
              value={newTask}
              onChange={(e) => setNewTask(e.target.value)}
            />
            <Button type="submit" size="sm" variant="accent" disabled={!newTask.trim()}>
              <Plus size={14} /> Add
            </Button>
          </form>

          <div>
            {state.tasks.map((t) => (
              <div className="task-row" key={t.id}>
                <input
                  type="checkbox"
                  checked={t.done}
                  aria-label={`Complete ${t.title}`}
                  style={{ accentColor: "var(--accent)", width: 16, height: 16 }}
                  onChange={() =>
                    update((s) => ({
                      ...s,
                      tasks: s.tasks.map((x) =>
                        x.id === t.id ? { ...x, done: !t.done } : x,
                      ),
                    }))
                  }
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      textDecoration: t.done ? "line-through" : "none",
                      color: t.done ? "var(--muted)" : "var(--ink)",
                    }}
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
                      fontSize: 11.5,
                      padding: 0,
                      marginTop: 2,
                    }}
                  >
                    {members.map((m) => (
                      <option key={m.name}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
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
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="card task-panel">
          <h3>Completion progress</h3>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 6 }}>
            <strong style={{ fontSize: 32, letterSpacing: "-0.03em" }}>{pct}%</strong>
            <span className="muted" style={{ fontSize: 13 }}>
              {doneCount} of {state.tasks.length} tasks done
            </span>
          </div>
          <div className="progress">
            <span style={{ width: `${pct}%` }} />
          </div>
          <span className="pill">Restricted runtime</span>
          <p className="muted" style={{ lineHeight: 1.6, fontSize: 13, marginTop: 10 }}>
            Dev Team brief execution requires a separately approved runtime
            beyond Kado Managed Free. Tasks and briefs remain saved and synced
            in your cloud workspace.
          </p>
        </div>
      </div>

      <Projects user={user} tasks={state.tasks} view="team" />
    </div>
  );
}
