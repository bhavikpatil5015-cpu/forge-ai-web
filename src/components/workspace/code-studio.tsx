"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Code2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCommitHorizontal,
  History,
  Info,
  Play,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  buildTree,
  buildZipBlob,
  computeDiff,
  createProject,
  diffStats,
  loadProjects,
  normalizePath,
  saveProjects,
  searchProject,
  type DevActivityEvent,
  type DevProject,
  type ProjectFile,
  type TreeNode,
} from "@/lib/dev-workspace";
import { analyzeProject } from "@/lib/cortex";

type StudioTab = "editor" | "search" | "diff" | "cortex" | "activity";

function nowMs() {
  return Date.now();
}

function eventId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function TreeView({
  nodes,
  activePath,
  onSelect,
  onDelete,
  depth = 0,
}: {
  nodes: TreeNode[];
  activePath: string | null;
  onSelect: (path: string) => void;
  onDelete: (path: string) => void;
  depth?: number;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <div style={{ display: "grid", gap: 1 }}>
      {nodes.map((node) => {
        if (node.kind === "folder") {
          const isOpen = open[node.path] ?? true;
          return (
            <div key={node.path}>
              <button
                type="button"
                className="studio-tree-item"
                style={{ paddingLeft: 8 + depth * 12 }}
                onClick={() =>
                  setOpen((prev) => ({ ...prev, [node.path]: !isOpen }))
                }
              >
                {isOpen ? (
                  <FolderOpen size={13} style={{ color: "var(--muted)" }} />
                ) : (
                  <Folder size={13} style={{ color: "var(--muted)" }} />
                )}
                <span className="thread-title">{node.name}</span>
              </button>
              {isOpen && node.children && (
                <TreeView
                  nodes={node.children}
                  activePath={activePath}
                  onSelect={onSelect}
                  onDelete={onDelete}
                  depth={depth + 1}
                />
              )}
            </div>
          );
        }
        const active = activePath === node.path;
        return (
          <div
            key={node.path}
            className={`studio-tree-row ${active ? "active" : ""}`}
          >
            <button
              type="button"
              className={`studio-tree-item ${active ? "active" : ""}`}
              style={{ paddingLeft: 10 + depth * 12 }}
              onClick={() => onSelect(node.path)}
              title={node.path}
            >
              <FileText
                size={13}
                style={{ color: active ? "var(--accent)" : "var(--muted)" }}
              />
              <span className="thread-title">{node.name}</span>
            </button>
            <button
              type="button"
              className="iconbtn studio-del-btn"
              aria-label={`Delete ${node.path}`}
              title={`Delete ${node.path}`}
              onClick={() => onDelete(node.path)}
            >
              <Trash2 size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function CodeStudio({ userId }: { userId: string }) {
  const storageKey = `forge:dev-projects:${userId}`;
  const [projects, setProjects] = useState<DevProject[]>(() => {
    if (typeof window === "undefined") return [];
    return loadProjects(storageKey);
  });
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const loaded = loadProjects(storageKey);
    return loaded[0]?.id ?? null;
  });
  const [activeFilePath, setActiveFilePath] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const loaded = loadProjects(storageKey);
    return loaded[0]?.files[0]?.path ?? null;
  });
  const [draftContent, setDraftContent] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    const loaded = loadProjects(storageKey);
    return loaded[0]?.files[0]?.content ?? "";
  });
  const [tab, setTab] = useState<StudioTab>("editor");
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectTemplate, setNewProjectTemplate] =
    useState<DevProject["template"]>("web");
  const [showNewProject, setShowNewProject] = useState(false);
  const [newFilePath, setNewFilePath] = useState("");
  const [showNewFile, setShowNewFile] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [checkpointLabel, setCheckpointLabel] = useState("");
  const [compareId, setCompareId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [events, setEvents] = useState<DevActivityEvent[]>([]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );
  const activeFile = useMemo(
    () =>
      activeProject?.files.find((f) => f.path === activeFilePath) ?? null,
    [activeProject, activeFilePath],
  );
  const dirty = activeFile !== null && draftContent !== activeFile.content;

  const logEvent = useCallback(
    (stage: DevActivityEvent["stage"], label: string, detail?: string) => {
      setEvents((prev) =>
        [
          { id: eventId(), timestamp: Date.now(), stage, label, detail },
          ...prev,
        ].slice(0, 60),
      );
    },
    [],
  );

  const persist = useCallback(
    (next: DevProject[]) => {
      setProjects(next);
      const ok = saveProjects(storageKey, next);
      if (!ok) setStatus("Local storage quota reached. Export your project.");
    },
    [storageKey],
  );

  const tree = useMemo(
    () => (activeProject ? buildTree(activeProject.files) : []),
    [activeProject],
  );
  const matches = useMemo(
    () =>
      activeProject ? searchProject(activeProject.files, searchQuery) : [],
    [activeProject, searchQuery],
  );
  const cortex = useMemo(
    () => (activeProject ? analyzeProject(activeProject.files) : null),
    [activeProject],
  );

  const comparedCheckpoint = useMemo(
    () =>
      activeProject?.checkpoints.find((c) => c.id === compareId) ??
      activeProject?.checkpoints.at(-1) ??
      null,
    [activeProject, compareId],
  );

  const fileDiff = useMemo(() => {
    if (!activeFile) return null;
    const base =
      comparedCheckpoint?.files.find((f) => f.path === activeFile.path)
        ?.content ?? "";
    const lines = computeDiff(base, draftContent);
    return { lines, stats: diffStats(lines) };
  }, [activeFile, comparedCheckpoint, draftContent]);

  function openFile(path: string, project = activeProject) {
    const file = project?.files.find((f) => f.path === path);
    if (!file) return;
    setActiveFilePath(file.path);
    setDraftContent(file.content);
    setTab("editor");
    logEvent("reading", `Opened ${file.path}`, `${file.content.length} chars`);
  }

  function handleCreateProject() {
    const name = newProjectName.trim();
    if (!name) return;
    const proj = createProject(name, newProjectTemplate);
    const next = [proj, ...projects];
    persist(next);
    setActiveProjectId(proj.id);
    setActiveFilePath(proj.files[0]?.path ?? null);
    setDraftContent(proj.files[0]?.content ?? "");
    setCompareId(proj.checkpoints[0]?.id ?? null);
    setNewProjectName("");
    setShowNewProject(false);
    setStatus(`Created project "${proj.name}"`);
    logEvent("editing", `Created project ${proj.name}`, `${proj.files.length} starter files`);
  }

  function handleDeleteProject() {
    if (!activeProject) return;
    if (!window.confirm(`Delete local project "${activeProject.name}"?`)) return;
    const next = projects.filter((p) => p.id !== activeProject.id);
    persist(next);
    const fallback = next[0] ?? null;
    setActiveProjectId(fallback?.id ?? null);
    setActiveFilePath(fallback?.files[0]?.path ?? null);
    setDraftContent(fallback?.files[0]?.content ?? "");
    setStatus(`Deleted "${activeProject.name}"`);
    logEvent("editing", `Deleted project ${activeProject.name}`);
  }

  function handleCreateFile() {
    if (!activeProject) return;
    const normalized = normalizePath(newFilePath);
    if (!normalized) {
      setStatus("Enter a valid relative file path (no '..' or leading '/').");
      return;
    }
    if (activeProject.files.length >= MAX_PROJECT_FILES) {
      setStatus(`File limit reached (${MAX_PROJECT_FILES} files per project).`);
      return;
    }
    if (activeProject.files.some((f) => f.path === normalized)) {
      setStatus(`File "${normalized}" already exists.`);
      return;
    }
    const created: ProjectFile = {
      path: normalized,
      content: "",
      updatedAt: Date.now(),
    };
    const next = projects.map((p) =>
      p.id === activeProject.id
        ? { ...p, updatedAt: Date.now(), files: [...p.files, created] }
        : p,
    );
    persist(next);
    setActiveFilePath(normalized);
    setDraftContent("");
    setNewFilePath("");
    setShowNewFile(false);
    setTab("editor");
    setStatus(`Created ${normalized}`);
    logEvent("editing", `Created file ${normalized}`);
  }

  function handleDeleteFile(path: string) {
    if (!activeProject) return;
    if (!window.confirm(`Delete "${path}"?`)) return;
    const remaining = activeProject.files.filter((f) => f.path !== path);
    const next = projects.map((p) =>
      p.id === activeProject.id
        ? { ...p, updatedAt: Date.now(), files: remaining }
        : p,
    );
    persist(next);
    if (activeFilePath === path) {
      setActiveFilePath(remaining[0]?.path ?? null);
      setDraftContent(remaining[0]?.content ?? "");
    }
    logEvent("editing", `Deleted file ${path}`);
  }

  const handleSaveFile = useCallback(() => {
    if (!activeProject || !activeFile) return;
    const byteSize = new TextEncoder().encode(draftContent).length;
    if (byteSize > MAX_FILE_BYTES) {
      setStatus(`File exceeds ${MAX_FILE_BYTES / 1024} KiB limit.`);
      return;
    }
    const now = Date.now();
    const next = projects.map((p) =>
      p.id === activeProject.id
        ? {
            ...p,
            updatedAt: now,
            files: p.files.map((f) =>
              f.path === activeFile.path
                ? { ...f, content: draftContent, updatedAt: now }
                : f,
            ),
          }
        : p,
    );
    persist(next);
    setStatus(`Saved ${activeFile.path}`);
    logEvent("editing", `Saved ${activeFile.path}`, `${byteSize} bytes`);
  }, [activeProject, activeFile, draftContent, projects, persist, logEvent]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        if (activeFile && dirty) {
          e.preventDefault();
          handleSaveFile();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFile, dirty, handleSaveFile]);

  function handleCheckpoint() {
    if (!activeProject) return;
    const label =
      checkpointLabel.trim() ||
      `Checkpoint ${activeProject.checkpoints.length + 1}`;
    const snap = {
      id: eventId(),
      label,
      createdAt: Date.now(),
      files: activeProject.files.map((f) => ({ ...f })),
    };
    const next = projects.map((p) =>
      p.id === activeProject.id
        ? {
            ...p,
            updatedAt: Date.now(),
            checkpoints: [...p.checkpoints.slice(-19), snap],
          }
        : p,
    );
    persist(next);
    setCompareId(snap.id);
    setCheckpointLabel("");
    setStatus(`Saved checkpoint "${label}"`);
    logEvent("checkpoint", `Saved checkpoint: ${label}`, `${snap.files.length} files`);
  }

  function handleRollback(checkpointId: string) {
    if (!activeProject) return;
    const target = activeProject.checkpoints.find((c) => c.id === checkpointId);
    if (!target) return;
    if (
      !window.confirm(
        `Restore project to "${target.label}"? A safety checkpoint of the current state will be saved first.`,
      )
    )
      return;
    const now = nowMs();
    const safety = {
      id: eventId(),
      label: `Before rollback (${target.label})`,
      createdAt: now,
      files: activeProject.files.map((f) => ({ ...f })),
    };
    const restored = target.files.map((f) => ({ ...f }));
    const next = projects.map((p) =>
      p.id === activeProject.id
        ? {
            ...p,
            updatedAt: now,
            files: restored,
            checkpoints: [...p.checkpoints.slice(-18), safety],
          }
        : p,
    );
    persist(next);
    const updatedFile = restored.find((f) => f.path === activeFilePath) ?? restored[0] ?? null;
    setActiveFilePath(updatedFile?.path ?? null);
    setDraftContent(updatedFile?.content ?? "");
    setStatus(`Rolled back to "${target.label}"`);
    logEvent("checkpoint", `Rolled back to ${target.label}`, `${restored.length} files restored`);
  }

  function handleExportZip() {
    if (!activeProject) return;
    const blob = buildZipBlob(activeProject.files);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeProject.name.toLowerCase().replace(/[^a-z0-9-_]+/g, "-") || "forge-project"}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported ${activeProject.files.length} files as ZIP`);
    logEvent("export", `Exported ${activeProject.name}.zip`, `${blob.size} bytes`);
  }

  return (
    <div className="studio-shell">
      <div className="studio-topbar">
        <div className="studio-topbar-left">
          <Code2 size={16} style={{ color: "var(--accent)" }} />
          <strong style={{ fontSize: 13.5 }}>Code Studio</strong>
          {projects.length > 0 && (
            <select
              className="field studio-project-select"
              aria-label="Select project"
              value={activeProjectId ?? ""}
              onChange={(e) => {
                const proj = projects.find((p) => p.id === e.target.value) ?? null;
                setActiveProjectId(proj?.id ?? null);
                setActiveFilePath(proj?.files[0]?.path ?? null);
                setDraftContent(proj?.files[0]?.content ?? "");
                setCompareId(proj?.checkpoints.at(-1)?.id ?? null);
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.files.length})
                </option>
              ))}
            </select>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowNewProject((v) => !v)}
          >
            <FolderPlus size={13} /> New
          </Button>
          {activeProject && (
            <>
              <Button variant="outline" size="sm" onClick={handleExportZip}>
                <Archive size={13} /> Export ZIP
              </Button>
              <button
                type="button"
                className="iconbtn"
                title="Delete project"
                aria-label="Delete project"
                onClick={handleDeleteProject}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>

        <div className="studio-topbar-right">
          <span
            className="pill"
            title="Untrusted code execution is disabled on Cloudflare Workers / Supabase"
          >
            <Terminal size={11} /> Sandbox unavailable
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled
            title="Execution runtime is not attached to this deployment"
          >
            <Play size={12} /> Run
          </Button>
        </div>
      </div>

      {showNewProject && (
        <div className="studio-inline-bar">
          <input
            className="field"
            style={{ maxWidth: 240 }}
            placeholder="Project name…"
            value={newProjectName}
            onChange={(e) => setNewProjectName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreateProject()}
          />
          <select
            className="field"
            style={{ maxWidth: 160 }}
            value={newProjectTemplate}
            onChange={(e) =>
              setNewProjectTemplate(e.target.value as DevProject["template"])
            }
          >
            <option value="web">HTML / CSS / JS</option>
            <option value="ts-api">TypeScript API</option>
            <option value="python">Python Starter</option>
            <option value="blank">Blank</option>
          </select>
          <Button
            size="sm"
            variant="accent"
            disabled={!newProjectName.trim()}
            onClick={handleCreateProject}
          >
            Create
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowNewProject(false)}
          >
            Cancel
          </Button>
        </div>
      )}

      {!activeProject ? (
        <div className="empty-chat" style={{ minHeight: "60vh" }}>
          <span className="empty-mark">
            <Code2 size={22} />
          </span>
          <h1>Forge Code Studio</h1>
          <p className="empty-sub">
            Create an isolated local workspace with real file editing, search,
            line-by-line diffs, checkpoints, Cortex static checks, and ZIP
            export. Stored strictly in your browser until cloud project storage
            is enabled.
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <Button
              variant="accent"
              onClick={() => setShowNewProject(true)}
            >
              <FolderPlus size={15} /> Create project
            </Button>
          </div>
        </div>
      ) : (
        <div className="studio-body">
          <aside className="studio-explorer" aria-label="Project files">
            <div className="studio-explorer-head">
              <span>Files ({activeProject.files.length})</span>
              <button
                type="button"
                className="iconbtn side-mini-btn"
                title="New file"
                aria-label="New file"
                onClick={() => setShowNewFile((v) => !v)}
              >
                <FilePlus size={13} />
              </button>
            </div>
            {showNewFile && (
              <div style={{ padding: "0 6px 8px", display: "grid", gap: 6 }}>
                <input
                  className="field side-search-input"
                  placeholder="src/utils.ts"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleCreateFile()}
                />
                <Button size="sm" variant="accent" onClick={handleCreateFile}>
                  Add file
                </Button>
              </div>
            )}
            <div className="side-scroll">
              <TreeView
                nodes={tree}
                activePath={activeFilePath}
                onSelect={(p) => openFile(p)}
                onDelete={handleDeleteFile}
              />
            </div>
          </aside>

          <section className="studio-main">
            <div className="studio-tabs" role="tablist">
              {[
                ["editor", "Editor", Code2],
                ["search", "Search", Search],
                ["diff", "Diff & Checkpoints", GitCommitHorizontal],
                ["cortex", "Cortex", ShieldAlert],
                ["activity", `Activity (${events.length})`, Activity],
              ].map(([id, label, Icon]) => {
                const Ico = Icon as typeof Code2;
                const active = tab === id;
                return (
                  <button
                    key={String(id)}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`studio-tab ${active ? "active" : ""}`}
                    onClick={() => {
                      setTab(id as StudioTab);
                      if (id === "cortex")
                        logEvent(
                          "analyzing",
                          `Cortex scanned ${activeProject.files.length} files`,
                          `${cortex?.findings.length ?? 0} findings`,
                        );
                    }}
                  >
                    <Ico size={13} />
                    <span>{String(label)}</span>
                  </button>
                );
              })}
            </div>

            {tab === "editor" && (
              <div className="studio-editor-wrap">
                <div className="studio-editor-bar">
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
                    {activeFile?.path ?? "No file selected"}
                    {dirty && (
                      <span style={{ color: "var(--accent)", marginLeft: 6 }}>
                        ● unsaved
                      </span>
                    )}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {status && (
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        {status}
                      </span>
                    )}
                    <Button
                      size="sm"
                      variant={dirty ? "accent" : "outline"}
                      disabled={!activeFile || !dirty}
                      onClick={handleSaveFile}
                    >
                      <Save size={13} /> Save
                    </Button>
                  </div>
                </div>
                {activeFile ? (
                  <textarea
                    className="studio-editor"
                    aria-label={`Edit ${activeFile.path}`}
                    spellCheck={false}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Tab") {
                        e.preventDefault();
                        const target = e.currentTarget;
                        const start = target.selectionStart;
                        const end = target.selectionEnd;
                        const next =
                          draftContent.slice(0, start) +
                          "  " +
                          draftContent.slice(end);
                        setDraftContent(next);
                        requestAnimationFrame(() => {
                          target.selectionStart = target.selectionEnd =
                            start + 2;
                        });
                      }
                    }}
                  />
                ) : (
                  <p className="muted" style={{ padding: 20 }}>
                    Select or create a file to start editing.
                  </p>
                )}
              </div>
            )}

            {tab === "search" && (
              <div className="studio-pane">
                <input
                  className="field"
                  placeholder="Search across all project files…"
                  aria-label="Search code"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
                  {!searchQuery.trim() ? (
                    <p className="muted" style={{ fontSize: 13 }}>
                      Type a keyword or symbol to search {activeProject.files.length}{" "}
                      file(s).
                    </p>
                  ) : matches.length === 0 ? (
                    <p className="muted" style={{ fontSize: 13 }}>
                      No matches for &ldquo;{searchQuery}&rdquo;.
                    </p>
                  ) : (
                    matches.map((m, idx) => (
                      <button
                        key={`${m.path}:${m.line}:${idx}`}
                        type="button"
                        className="studio-search-hit"
                        onClick={() => openFile(m.path)}
                      >
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--accent)" }}>
                          {m.path}:{m.line}:{m.column}
                        </span>
                        <code style={{ fontSize: 12, color: "var(--ink-2)" }}>
                          {m.preview}
                        </code>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {tab === "diff" && (
              <div className="studio-pane">
                <div className="studio-checkpoint-bar">
                  <input
                    className="field"
                    style={{ maxWidth: 260 }}
                    placeholder="Checkpoint label…"
                    value={checkpointLabel}
                    onChange={(e) => setCheckpointLabel(e.target.value)}
                  />
                  <Button size="sm" variant="accent" onClick={handleCheckpoint}>
                    <History size={13} /> Save checkpoint
                  </Button>
                </div>

                <div className="studio-checkpoint-list">
                  {activeProject.checkpoints
                    .slice()
                    .reverse()
                    .map((cp) => (
                      <div className="file-row" key={cp.id}>
                        <div style={{ minWidth: 0 }}>
                          <div className="file-row-name">{cp.label}</div>
                          <div className="file-row-size">
                            {new Date(cp.createdAt).toLocaleString()} ·{" "}
                            {cp.files.length} files
                          </div>
                        </div>
                        <div className="file-row-actions">
                          <Button
                            size="sm"
                            variant={compareId === cp.id ? "accent" : "outline"}
                            onClick={() => setCompareId(cp.id)}
                          >
                            Compare
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleRollback(cp.id)}
                          >
                            <RotateCcw size={12} /> Restore
                          </Button>
                        </div>
                      </div>
                    ))}
                </div>

                {activeFile && fileDiff && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <strong style={{ fontSize: 13 }}>
                        Diff: {activeFile.path}
                      </strong>
                      <span className="pill pill-success">+{fileDiff.stats.added}</span>
                      <span className="pill pill-danger">-{fileDiff.stats.removed}</span>
                    </div>
                    <div className="studio-diff-view">
                      {fileDiff.lines.map((line, i) => (
                        <div
                          key={i}
                          className={`diff-line diff-${line.type}`}
                        >
                          <span className="diff-gutter">
                            {line.type === "add"
                              ? "+"
                              : line.type === "del"
                                ? "−"
                                : " "}
                          </span>
                          <span>{line.text || " "}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === "cortex" && cortex && (
              <div className="studio-pane">
                <div className="grid-4" style={{ marginBottom: 14 }}>
                  <div className="card kpi-card">
                    <span className="kpi-label">Files</span>
                    <span className="kpi-value">{cortex.fileCount}</span>
                  </div>
                  <div className="card kpi-card">
                    <span className="kpi-label">Lines</span>
                    <span className="kpi-value">{cortex.totalLines}</span>
                  </div>
                  <div className="card kpi-card">
                    <span className="kpi-label">Size</span>
                    <span className="kpi-value">
                      {(cortex.totalBytes / 1024).toFixed(1)}k
                    </span>
                  </div>
                  <div className="card kpi-card">
                    <span className="kpi-label">Est. tokens</span>
                    <span className="kpi-value">{cortex.estimatedTokens}</span>
                  </div>
                </div>

                <div className="grid-2">
                  <div className="card task-panel">
                    <h3>Detected stack &amp; dependencies</h3>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                      {cortex.languages.map((l) => (
                        <span className="pill" key={l.name}>
                          {l.name} ({l.count})
                        </span>
                      ))}
                    </div>
                    {cortex.dependencies.length ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {cortex.dependencies.map((d) => (
                          <span className="pill pill-accent" key={d}>
                            {d}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="muted" style={{ fontSize: 12.5 }}>
                        No external dependencies detected.
                      </p>
                    )}
                  </div>

                  <div className="card task-panel">
                    <h3>Static findings ({cortex.findings.length})</h3>
                    {cortex.findings.length === 0 ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 7, color: "var(--success)", fontSize: 13 }}>
                        <CheckCircle2 size={15} />
                        <span>No static issues detected.</span>
                      </div>
                    ) : (
                      <div style={{ display: "grid", gap: 6 }}>
                        {cortex.findings.map((f, i) => (
                          <div
                            key={i}
                            style={{
                              display: "flex",
                              alignItems: "flex-start",
                              gap: 8,
                              fontSize: 12.5,
                            }}
                          >
                            {f.severity === "high" ? (
                              <ShieldAlert size={14} style={{ color: "var(--danger)", flex: "none", marginTop: 2 }} />
                            ) : f.severity === "warn" ? (
                              <AlertTriangle size={14} style={{ color: "var(--warning)", flex: "none", marginTop: 2 }} />
                            ) : (
                              <Info size={14} style={{ color: "var(--muted)", flex: "none", marginTop: 2 }} />
                            )}
                            <span>
                              <code>{f.path}:{f.line}</code> — {f.message}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === "activity" && (
              <div className="studio-pane">
                <h3>Genuine workspace activity</h3>
                <p className="muted">
                  Logs reflect actual local file, diff, checkpoint, search, and
                  Cortex operations. No simulated terminal output is recorded.
                </p>
                {events.length === 0 ? (
                  <p className="muted" style={{ fontSize: 13 }}>
                    No activity recorded yet in this session.
                  </p>
                ) : (
                  <div style={{ display: "grid", gap: 6 }}>
                    {events.map((ev) => (
                      <div className="file-row" key={ev.id}>
                        <div style={{ minWidth: 0 }}>
                          <div className="file-row-name">
                            <span className="pill" style={{ marginRight: 8 }}>
                              {ev.stage}
                            </span>
                            {ev.label}
                          </div>
                          {ev.detail && (
                            <div className="file-row-size">{ev.detail}</div>
                          )}
                        </div>
                        <span className="muted" style={{ fontSize: 11.5 }}>
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
