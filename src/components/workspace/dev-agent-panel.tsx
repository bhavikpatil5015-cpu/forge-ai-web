"use client";

import { invoke, names, type Request } from "@/lib/engine/registry";
import { useEffect, useState, useRef } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Code2,
  FileCode2,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  XCircle,
} from "lucide-react";
import {
  cancelDevAgentRun,
  devAgentEventName,
  readDevAgentRun,
  rollbackDevAgentRun,
  runDevAgentWorkflow,
  type DevAgentRun,
} from "@/lib/dev-agent";
import {
  createProject,
  loadProjects,
  saveProjects,
  type DevProject,
} from "@/lib/dev-workspace";

const WORKFLOW_STAGES = [
  "understand",
  "inspect",
  "plan",
  "implement",
  "validate",
  "debug",
  "review",
  "complete",
] as const;

export function DevAgentPanel({
  userId,
  onOpenStudio,
  onContext,
}: {
  userId: string;
  onContext?: (value: string) => void;
  onOpenStudio?: () => void;
}) {
  const storageKey = "forge:dev-projects:" + userId;
  const [projects, setProjects] = useState<DevProject[]>(() =>
    typeof localStorage === "undefined" ? [] : loadProjects(storageKey),
  );
  const [selectedId, setSelectedId] = useState<string>(
    () => projects[0]?.id ?? "",
  );
  const [taskInput, setTaskInput] = useState("");
  const [run, setRun] = useState<DevAgentRun | null>(() =>
    readDevAgentRun(userId),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const refreshRun = () => setRun(readDevAgentRun(userId));
    const refreshProjects = () => {
      const next = loadProjects(storageKey);
      setProjects(next);
      setSelectedId((prev) =>
        next.some((p) => p.id === prev) ? prev : (next[0]?.id ?? ""),
      );
    };
    const ev = devAgentEventName(userId);
    window.addEventListener(ev, refreshRun);
    window.addEventListener("storage", refreshProjects);
    window.addEventListener(storageKey, refreshProjects);
    return () => {
      window.removeEventListener(ev, refreshRun);
      window.removeEventListener("storage", refreshProjects);
      window.removeEventListener(storageKey, refreshProjects);
    };
  }, [userId, storageKey]);

  const activeProject =
    projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;

  const expected = useRef(projects);
  function persistProject(updated: DevProject) {
    const current = loadProjects(storageKey);
    if (
      JSON.stringify(expected.current.find((p) => p.id === updated.id)) !==
      JSON.stringify(current.find((p) => p.id === updated.id))
    )
      throw Error("Project changed. Reload before continuing.");
    const exists = current.some((p) => p.id === updated.id);
    const next = exists
      ? current.map((p) => (p.id === updated.id ? updated : p))
      : [updated, ...current];
    if (!saveProjects(storageKey, next)) throw Error("Project storage full");
    expected.current = next;
    setProjects(next);
    setSelectedId(updated.id);
  }

  const [output, setOutput] = useState("");
  const [context, setContext] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function handleStart() {
    const prompt = taskInput.trim();
    if (!prompt || busy) return;
    setError("");
    expected.current = projects;
    setBusy(true);
    try {
      const target =
        activeProject ?? createProject("Orivelo Web Project", "web");
      setOutput("");
      setContext("");
      if (prompt.startsWith("/")) {
        const [, name, raw] = prompt.match(/^\/(\w+)(?:\s+([\s\S]*))?$/) ?? [];
        if (
          !activeProject &&
          name !== "create_project" &&
          name !== "runtime_status"
        )
          throw Error("Create or select a Studio project first");
        const args = raw?.startsWith("{")
          ? JSON.parse(raw)
          : { query: raw ?? "" };
        controller.current = new AbortController();
        const result = await invoke(
          {
            user: userId,
            project: target,
            signal: controller.current.signal,
            approve: (r) =>
              window.confirm(
                "Approve " +
                  r.tool +
                  " for " +
                  target.name +
                  "? Review all inputs before allowing external access or changes.\n" +
                  prompt,
              ),
            save: persistProject,
          },
          { ...args, tool: name } as Request,
        );
        if (!result.ok) throw Error(result.error);
        const text = JSON.stringify(result.data, null, 2) ?? "No result";
        setOutput(text.slice(0, 12000));
        if (name === "get_relevant_context" && text.length < 8500)
          setContext(text);
        return;
      }
      const result = await runDevAgentWorkflow(userId, target, prompt, {
        onUpdate: (r, p) => {
          setRun({ ...r });
          persistProject(p);
        },
      });
      setRun(result.run);
      persistProject(result.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  async function handleResume() {
    if (!run || !activeProject || busy) return;
    setError("");
    expected.current = projects;
    setBusy(true);
    try {
      const result = await runDevAgentWorkflow(
        userId,
        activeProject,
        run.request,
        {
          onUpdate: (r, p) => {
            setRun({ ...r });
            persistProject(p);
          },
        },
        run,
      );
      setRun(result.run);
      persistProject(result.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(approved: boolean) {
    if (!run || !activeProject || busy) return;
    setError("");
    expected.current = projects;
    setBusy(true);
    try {
      const result = await runDevAgentWorkflow(
        userId,
        activeProject,
        run.request,
        {
          onUpdate: (r, p) => {
            setRun({ ...r });
            persistProject(p);
          },
        },
        run,
        { approved },
      );
      setRun(result.run);
      persistProject(result.project);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleRollback() {
    if (!run || !activeProject || busy) return;
    expected.current = projects;
    if (!window.confirm("Restore the pre-run snapshot?")) return;
    const res = rollbackDevAgentRun(userId, activeProject, run);
    if (!res.ok) {
      setError(res.error ?? "Rollback failed.");
      return;
    }
    try {
      persistProject(res.project);
    } catch (e) {
      setError(String(e));
      return;
    }
    setRun(res.run);
  }

  const isRunning =
    busy ||
    (run !== null &&
      !["complete", "cancelled", "failed", "awaiting_confirmation"].includes(
        run.stage,
      ));

  return (
    <section
      className="card"
      aria-label="Development Agent"
      style={{ display: "grid", gap: 10, padding: 14, marginBottom: 12 }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Bot size={15} />
          <strong style={{ fontSize: 13 }}>Development Agent</strong>
          {run && (
            <span className="pill">
              {run.activeRole} · {run.stage}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {projects.length > 0 && (
            <select
              aria-label="Target Studio Project"
              value={selectedId}
              disabled={busy}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setOutput("");
                setContext("");
              }}
              className="pill"
              style={{ maxWidth: 180 }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.files.length})
                </option>
              ))}
            </select>
          )}
          {onOpenStudio && (
            <button
              type="button"
              className="pill"
              onClick={onOpenStudio}
              title="Open Orivelo Studio"
            >
              <Code2 size={12} /> Studio
            </button>
          )}
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input
          type="text"
          value={taskInput}
          onChange={(e) => setTaskInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void handleStart();
          }}
          placeholder="Describe a multi-file website, edit, bug fix, or review in Studio…"
          aria-label="Development task"
          className="field"
          style={{ flex: "1 1 220px", minHeight: 36 }}
        />
        {isRunning ? (
          <button
            type="button"
            className="pill"
            onClick={() =>
              controller.current
                ? controller.current.abort()
                : cancelDevAgentRun(userId)
            }
          >
            <Square size={12} /> Stop
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={!taskInput.trim()}
            onClick={() => void handleStart()}
            style={{ minHeight: 36, padding: "0 14px" }}
          >
            <Play size={12} /> Run
          </button>
        )}
      </div>

      <details>
        <summary>Developer tools</summary>
        <p>
          Enter /find_symbol MyComponent, /research npm react@19.0.0 or
          /run_script {'{"path":"test.js"}'}
        </p>
        <small>{names.join(" · ")}</small>
      </details>
      {output && (
        <pre
          style={{ maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap" }}
        >
          {output}
        </pre>
      )}
      {context && onContext && (
        <button className="pill" onClick={() => onContext(context)}>
          Add reviewed snippets to chat draft
        </button>
      )}
      {error && (
        <p
          className="muted"
          role="alert"
          style={{ color: "var(--danger)", fontSize: 12 }}
        >
          {error}
        </p>
      )}

      {run && (
        <div style={{ display: "grid", gap: 8 }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 4,
              fontSize: 11,
            }}
            aria-label="Workflow stages"
          >
            {WORKFLOW_STAGES.map((st) => {
              const active = run.stage === st;
              return (
                <span
                  key={st}
                  className="pill"
                  style={{
                    opacity: active ? 1 : 0.55,
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {st}
                </span>
              );
            })}
          </div>

          <p className="muted" style={{ fontSize: 12, margin: 0 }}>
            {run.providerNotice}
          </p>

          {run.pendingConfirmation && (
            <div
              className="card"
              role="alertdialog"
              aria-label="Confirm destructive action"
              style={{ padding: 10, display: "grid", gap: 8 }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12,
                }}
              >
                <ShieldAlert size={14} />
                <span>{run.pendingConfirmation.reason}</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleConfirm(true)}
                  style={{ minHeight: 32, padding: "0 12px" }}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="pill"
                  onClick={() => void handleConfirm(false)}
                >
                  Deny
                </button>
              </div>
            </div>
          )}

          {run.summary && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
              }}
            >
              <CheckCircle2 size={14} />
              <span>{run.summary}</span>
            </div>
          )}

          {run.error && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                color: "var(--danger)",
              }}
            >
              <XCircle size={14} />
              <span>{run.error}</span>
            </div>
          )}

          {run.changes.length > 0 && (
            <details className="run-log">
              <summary>
                <FileCode2
                  size={12}
                  style={{ display: "inline", marginRight: 6 }}
                />
                Changes · {run.changes.length} file(s)
              </summary>
              <div style={{ display: "grid", gap: 8, marginTop: 6 }}>
                {run.changes.map((c) => (
                  <details key={c.path}>
                    <summary style={{ fontSize: 12 }}>
                      {c.path} ({c.action} · +{c.added} / -{c.removed})
                    </summary>
                    <pre
                      style={{
                        fontSize: 11,
                        overflowX: "auto",
                        margin: "4px 0 0",
                        padding: 8,
                        borderRadius: 6,
                        background: "var(--bg)",
                      }}
                    >
                      {c.diff
                        .filter((d) => d.type !== "equal")
                        .slice(0, 60)
                        .map((d) => `${d.type === "add" ? "+" : "-"} ${d.text}`)
                        .join("\n") || "(no line diff)"}
                    </pre>
                  </details>
                ))}
              </div>
            </details>
          )}

          {run.validation.length > 0 && (
            <details className="run-log">
              <summary>Validation · {run.validation.length} check(s)</summary>
              <ul>
                {run.validation.map((v, idx) => (
                  <li key={idx} style={{ fontSize: 12 }}>
                    {v.ok ? "PASS" : "FAIL"} [{v.kind}] {v.target}: {v.summary}
                    {v.stdout ? ` | stdout: ${v.stdout.slice(0, 140)}` : ""}
                    {v.stderr ? ` | stderr: ${v.stderr.slice(0, 140)}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {run.history.length > 0 && (
            <details className="run-log">
              <summary>Execution Log · {run.history.length} step(s)</summary>
              <ol>
                {run.history.map((h, i) => (
                  <li key={i} style={{ fontSize: 12 }}>
                    {h}
                  </li>
                ))}
              </ol>
            </details>
          )}

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {(run.stage === "cancelled" || run.stage === "failed") &&
              run.attempt < run.maxAttempts && (
                <button
                  type="button"
                  className="pill"
                  onClick={() => void handleResume()}
                >
                  <Play size={12} /> Resume ({run.attempt}/{run.maxAttempts})
                </button>
              )}
            {run.preRunCheckpointId && activeProject && (
              <button type="button" className="pill" onClick={handleRollback}>
                <RotateCcw size={12} /> Rollback Checkpoint
              </button>
            )}
            {run.stage === "failed" && (
              <span
                className="muted"
                style={{
                  fontSize: 11,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <AlertTriangle size={12} /> Fix or rollback before retrying.
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
