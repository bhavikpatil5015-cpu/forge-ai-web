import { useSignal } from "./realtime";
import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/cloud";
import { generateText, type Progress } from "@/lib/orivelo-service";
import type { Task } from "@/lib/workspace";

type RecordItem = {
  id: string;
  title: string;
  created_at: string;
  body: {
    note?: string;
    experiment?: string;
    result?: string;
    brief?: string;
    assignments?: string;
    steps?: string[];
  };
};
type Run = { id: string; kind: string; created_at: string; status: string };
type Step = { task_id: string; step: number; label: string; result: string };

function statusPill(status: string) {
  if (status === "done") return "pill pill-success";
  if (status === "failed") return "pill pill-danger";
  if (status === "cancelled") return "pill pill-warning";
  return "pill pill-accent";
}

export function History({
  user,
  refresh = 0,
}: {
  user: string;
  refresh?: number;
}) {
  const runsRevision = useSignal(user, "runs");
  const [items, setItems] = useState<Run[]>([]);
  const [events, setEvents] = useState<Step[]>([]);
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api(user, "records?table=history&page=" + page)
      .then(([runs, steps]: [Run[], Step[]]) => {
        if (live) {
          setItems(runs);
          setEvents(steps);
        }
      })
      .catch(() => {
        if (live) setError("History unavailable.");
      });
    return () => {
      live = false;
    };
  }, [user, page, refresh, runsRevision]);

  return (
    <details className="card task-panel">
      <summary>Execution history ({items.length})</summary>
      {error && (
        <p role="alert" style={{ color: "var(--danger)", fontSize: 12.5 }}>
          {error}
        </p>
      )}
      <div style={{ margin: "10px 0" }}>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            if (
              window.confirm(
                "Erase generated execution reports? Usage counts and run statuses will remain.",
              )
            )
              try {
                await api(user, "records?table=history", "DELETE", {
                  confirm: "delete execution content",
                });
                setEvents([]);
              } catch {
                setError("Cannot erase reports.");
              }
          }}
        >
          Erase reports
        </Button>
      </div>
      <div style={{ display: "grid", gap: 6 }}>
        {items.map((item) => (
          <details
            key={item.id}
            style={{
              border: "1px solid var(--line)",
              borderRadius: "var(--r-md)",
              padding: "6px 12px",
              background: "var(--bg)",
            }}
          >
            <summary
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span className={statusPill(item.status)}>{item.status}</span>
              <span style={{ fontWeight: 500 }}>{item.kind}</span>
              <span className="muted" style={{ fontSize: 12 }}>
                {new Date(item.created_at).toLocaleString()}
              </span>
            </summary>
            {events
              .filter((event) => event.task_id === item.id)
              .sort((a, b) => a.step - b.step)
              .map((event) => (
                <div key={event.step} style={{ marginTop: 8 }}>
                  <strong style={{ fontSize: 12.5 }}>{event.label}</strong>
                  <pre>{event.result}</pre>
                </div>
              ))}
          </details>
        ))}
        {!items.length && (
          <p className="muted" style={{ fontSize: 13 }}>
            No executions on this page.
          </p>
        )}
      </div>
      <div style={{ marginTop: 10 }}>
        <Pages {...{ page, setPage, count: items.length }} />
      </div>
    </details>
  );
}

export function Pages({
  page,
  setPage,
  count,
}: {
  page: number;
  setPage: (page: number) => void;
  count: number;
}) {
  return page || count === 49 ? (
    <div style={{ display: "flex", gap: 8 }}>
      <Button
        variant="outline"
        size="sm"
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        Previous
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={count !== 49}
        onClick={() => setPage(page + 1)}
      >
        Next
      </Button>
    </div>
  ) : null;
}

export function Projects({
  user,
  view,
  tasks = [],
}: {
  user: string;
  view: "team" | "lab" | "operations";
  tasks?: Task[];
}) {
  const projectRevision = useSignal(user, view);
  const table =
    view === "team"
      ? "dev_team_projects"
      : view === "lab"
        ? "research_projects"
        : "automation_workflows";
  const [items, setItems] = useState<RecordItem[]>([]);
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<Progress>();
  const [active, setActive] = useState("");
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    let live = true;
    api(user, "records?table=" + table + "&page=" + page)
      .then((rows) => {
        if (live) setItems(rows);
      })
      .catch(() => {
        if (live) setError("Unable to load records.");
      });
    return () => {
      live = false;
    };
  }, [user, table, page, refresh, projectRevision]);

  async function save(form: HTMLFormElement) {
    const { title, note, experiment, result, brief, steps } =
      Object.fromEntries(new FormData(form));
    const body =
      view === "lab"
        ? { note, experiment, result }
        : view === "team"
          ? {
              brief,
              assignments: tasks
                .map((t) => t.owner + ": " + t.title)
                .join("\n"),
            }
          : {
              steps: String(steps)
                .split("\n")
                .map((s) => s.trim())
                .filter(Boolean),
            };
    try {
      await api(user, "records", "POST", { table, title, body });
      form.reset();
      setPage(0);
      setRefresh((r) => r + 1);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function run(item: RecordItem) {
    if (
      controller.current ||
      !window.confirm(
        "Approve this text-only run? The brief and steps will be sent to the configured runtime. No code or external actions will run.",
      )
    )
      return;
    const c = new AbortController();
    controller.current = c;
    setActive(item.id);
    setError("");
    setProgress({ stage: "Starting", content: "" });
    try {
      const content = await generateText(
        user,
        {
          kind: view === "team" ? "team" : "workflow",
          approved: true,
          project: item.id,
          prompt: [item.title, item.body.brief, item.body.assignments]
            .filter(Boolean)
            .join("\n"),
          steps: item.body.steps ?? [],
        },
        c.signal,
        setProgress,
      );
      setProgress({ stage: "Final report", content });
    } catch (err) {
      setProgress(undefined);
      setError(c.signal.aborted ? "Stopped." : (err as Error).message);
    } finally {
      controller.current = null;
      setActive("");
      setRefresh((r) => r + 1);
    }
  }

  return (
    <div className="orivelo-panel">
      <form
        className="card task-panel"
        onSubmit={(e) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        <h3>
          {view === "team"
            ? "New development brief"
            : view === "lab"
              ? "New research entry"
              : "New sequential workflow"}
        </h3>
        <input
          className="field"
          name="title"
          placeholder="Title"
          aria-label="Project title"
          maxLength={160}
          required
        />
        {view === "lab" ? (
          <>
            <textarea
              className="field"
              name="note"
              placeholder="Research notes"
              required
            />
            <textarea
              className="field"
              name="experiment"
              placeholder="Experiment record"
            />
            <textarea
              className="field"
              name="result"
              placeholder="Results and conclusions"
            />
          </>
        ) : view === "team" ? (
          <textarea
            className="field"
            name="brief"
            required
            placeholder="Describe the deliverable. Current role assignments will be attached."
          />
        ) : (
          <textarea
            className="field"
            name="steps"
            required
            placeholder="One text-only task per line, up to five steps"
          />
        )}
        <Button type="submit" size="sm" variant="accent">
          Save {view === "operations" ? "workflow" : "entry"}
        </Button>
      </form>

      {error && (
        <p role="alert" className="auth-status is-error" style={{ margin: 0 }}>
          {error}
        </p>
      )}

      {progress && (
        <div className="card task-panel">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
            }}
          >
            <strong role="status" style={{ fontSize: 13.5 }}>
              {progress.stage}
            </strong>
            {active && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => controller.current?.abort()}
              >
                Stop
              </Button>
            )}
          </div>
          {progress.content && <pre>{progress.content}</pre>}
        </div>
      )}

      {items.map((item) => (
        <article className="card task-panel" key={item.id}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 10,
              marginBottom: 8,
            }}
          >
            <div>
              <h3 style={{ margin: 0 }}>{item.title}</h3>
              <small className="muted">
                {new Date(item.created_at).toLocaleString()}
              </small>
            </div>
            <div style={{ display: "flex", gap: 6, flex: "none" }}>
              {view !== "lab" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!active}
                  onClick={() => void run(item)}
                >
                  Review &amp; run
                </Button>
              )}
              <Button
                size="sm"
                variant="danger"
                disabled={!!active}
                onClick={async () => {
                  if (window.confirm("Delete this record?"))
                    try {
                      await api(user, "records", "DELETE", {
                        table,
                        key: item.id,
                      });
                      setRefresh((r) => r + 1);
                    } catch {
                      setError("Delete failed.");
                    }
                }}
              >
                Delete
              </Button>
            </div>
          </div>
          {Object.entries(item.body).map(
            ([label, value]) =>
              value && (
                <div key={label} style={{ marginTop: 8 }}>
                  <strong
                    style={{
                      fontSize: 11.5,
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      color: "var(--muted)",
                    }}
                  >
                    {label}
                  </strong>
                  <pre>{Array.isArray(value) ? value.join("\n") : value}</pre>
                </div>
              ),
          )}
        </article>
      ))}

      <Pages {...{ page, setPage, count: items.length }} />
      {view !== "lab" && <History user={user} refresh={refresh} />}
    </div>
  );
}
