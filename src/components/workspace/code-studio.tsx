"use client";
import {lookup,graphKey} from "@/lib/engine/client";
import dynamic from "next/dynamic";
import { validTree, unpack } from "@/lib/archive";
import { inspect } from "@/lib/cortex";
import type { projectMemory } from "@/lib/project-memory";
import { TaskPanel } from "./studio-task";
const Editor = dynamic(() => import("./source-editor"), {
  ssr: false,
  loading: () => <p className="muted" style={{ padding: 16, fontSize: 13 }}>Loading editor…</p>,
});
const Preview = dynamic(() => import("./site-preview"), { ssr: false });
import { useRef, useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  CloudDownload,
  Code2,
  Eye,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCommitHorizontal,
  History,
  Info,
  Maximize2,
  Minimize2,
  PanelLeft,
  Play,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
  Upload,
  X,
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
import { getSharedSandboxFilesystem } from "@/lib/sandbox/filesystem";

type StudioTab =
  | "preview"
  | "terminal"
  | "editor"
  | "search"
  | "diff"
  | "cortex"
  | "activity";

function nowMs() {
  return Date.now();
}

function eventId() {
  return typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function FileTypeIcon({ name, active }: { name: string; active: boolean }) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const color = active ? "var(--accent)" : "var(--muted)";
  if (ext === "json") return <FileJson size={13} style={{ color, flex: "none" }} />;
  if (["js", "jsx", "ts", "tsx", "mjs", "cjs", "py", "html", "css"].includes(ext))
    return <FileCode2 size={13} style={{ color, flex: "none" }} />;
  return <FileText size={13} style={{ color, flex: "none" }} />;
}

function TreeView({
  nodes,
  activePath,
  filter,
  onSelect,
  onDelete,
  depth = 0,
}: {
  nodes: TreeNode[];
  activePath: string | null;
  filter: string;
  onSelect: (path: string) => void;
  onDelete: (path: string) => void;
  depth?: number;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const q = filter.trim().toLowerCase();

  return (
    <div style={{ display: "grid", gap: 1 }}>
      {nodes.map((node) => {
        if (node.kind === "folder") {
          const isOpen = q ? true : (open[node.path] ?? true);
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
                  <FolderOpen size={13} style={{ color: "var(--muted)", flex: "none" }} />
                ) : (
                  <Folder size={13} style={{ color: "var(--muted)", flex: "none" }} />
                )}
                <span className="thread-title">{node.name}</span>
              </button>
              {isOpen && node.children && (
                <TreeView
                  nodes={node.children}
                  activePath={activePath}
                  filter={filter}
                  onSelect={onSelect}
                  onDelete={onDelete}
                  depth={depth + 1}
                />
              )}
            </div>
          );
        }
        if (q && !node.path.toLowerCase().includes(q)) return null;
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
              <FileTypeIcon name={node.name} active={active} />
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

export function CodeStudio({ userId, memory }: { userId: string; memory: ReturnType<typeof projectMemory> }) {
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
  const [fileFilter, setFileFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [checkpointLabel, setCheckpointLabel] = useState("");
  const [compareId, setCompareId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [events, setEvents] = useState<DevActivityEvent[]>([]);
  const [explorerOpen, setExplorerOpen] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth > 768,
  );
  const [explorerWidth, setExplorerWidth] = useState(232);
  function startResizeExplorer(e: React.MouseEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = explorerWidth;
    const onMove = (ev: MouseEvent) => {
      setExplorerWidth(
        Math.max(180, Math.min(420, startW + (ev.clientX - startX))),
      );
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }
  const [fullscreen, setFullscreen] = useState(false);

  const [opened, setOpened] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [initial] = useState(() =>
    typeof window === "undefined" ? null : localStorage.getItem(storageKey),
  );
  const baseline = useRef(initial);
  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );
  const activeFile = useMemo(
    () => activeProject?.files.find((f) => f.path === activeFilePath) ?? null,
    [activeProject, activeFilePath],
  );
  const dirty = activeFile !== null && draftContent !== activeFile.content;
  useEffect(() => {
    if (!activeProjectId) return;
    const fs = getSharedSandboxFilesystem(userId);
    fs.setUnsavedPaths(
      activeProjectId,
      dirty && activeFilePath ? [activeFilePath] : [],
    );
  }, [userId, activeProjectId, activeFilePath, dirty]);

  const [graphStatus,setGraphStatus]=useState("")
  useEffect(()=>{
    if(!activeProject)return
    const controller=new AbortController()
    const timer=setTimeout(()=>{
      lookup(userId,activeProject,"index_project","",0,controller.signal,setGraphStatus)
        .then(result=>setGraphStatus(String((result as {indexed:number}).indexed)+" indexed"))
        .catch(()=>{if(!controller.signal.aborted)setGraphStatus("index unavailable")})
    },450)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[userId,activeProject])
  useEffect(()=>{
    const refresh=()=>{
      const raw=localStorage.getItem(storageKey)
      if(raw===baseline.current)return
      if(dirty||busy){setFailure("External change detected. Export your draft before reloading.");return}
      const next=loadProjects(storageKey)
      baseline.current=raw
      setProjects(next)
      const targetProject = next.find(p=>p.id===activeProjectId) ?? next[0] ?? null
      if(targetProject && targetProject.id !== activeProjectId){
        setActiveProjectId(targetProject.id)
      }
      const targetFile = targetProject?.files.find(f=>f.path===activeFilePath) ?? targetProject?.files[0] ?? null
      if(targetFile && targetFile.path !== activeFilePath){
        setActiveFilePath(targetFile.path)
      }
      setDraftContent(targetFile?.content??"")
    }
    window.addEventListener(storageKey,refresh)
    window.addEventListener("storage",refresh)
    return ()=>{window.removeEventListener(storageKey,refresh);window.removeEventListener("storage",refresh)}
  },[storageKey,dirty,busy,activeProjectId,activeFilePath])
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
      if (
        baseline.current &&
        !projects.length &&
        baseline.current.trim() !== "[]"
      ) {
        setFailure("Unreadable workspace. Original storage preserved.");
        return false;
      }
      if (localStorage.getItem(storageKey) !== baseline.current) {
        setFailure(
          "Another tab changed this workspace. Copy unsaved edits, then reload to reconcile.",
        );
        return false;
      }
      if (!saveProjects(storageKey, next)) {
        setFailure("Storage full. Copy unsaved edits or export ZIP.");
        return false;
      }
      baseline.current = JSON.stringify(next);
      setFailure("");
      setProjects(next);
      return true;
    },
    [storageKey, projects.length],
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
    () =>
      activeProject && tab === "cortex"
        ? analyzeProject(activeProject.files)
        : activeFile && tab === "editor"
          ? analyzeProject([activeFile])
          : null,
    [activeProject, activeFile, tab],
  );

  const comparedCheckpoint = useMemo(
    () =>
      activeProject?.checkpoints.find((c) => c.id === compareId) ??
      activeProject?.checkpoints.at(-1) ??
      null,
    [activeProject, compareId],
  );

  const fileDiff = useMemo(() => {
    if (!activeFile || tab !== "diff") return null;
    const base =
      comparedCheckpoint?.files.find((f) => f.path === activeFile.path)
        ?.content ?? "";
    const lines = computeDiff(base, draftContent);
    return { lines, stats: diffStats(lines) };
  }, [activeFile, comparedCheckpoint, draftContent, tab]);

  function openFile(path: string, project = activeProject) {
    const file = project?.files.find((f) => f.path === path);
    if (!file || dirty) return;
    setOpened((prev) =>
      Array.from(
        new Set([...prev.filter(Boolean), ...(activeFilePath ? [activeFilePath] : []), file.path]),
      ).slice(-12),
    );
    setActiveFilePath(file.path);
    setDraftContent(file.content);
    setTab("editor");
    logEvent("reading", `Opened ${file.path}`, `${file.content.length} chars`);
  }

  function closeTab(path: string) {
    if (dirty && path === activeFilePath) return;
    setOpened((prev) => prev.filter((p) => p !== path));
    if (activeFilePath === path) {
      const remaining = opened.filter((p) => p !== path);
      const nextPath =
        remaining.at(-1) ??
        activeProject?.files.find((f) => f.path !== path)?.path ??
        null;
      const nextFile = activeProject?.files.find((f) => f.path === nextPath);
      setActiveFilePath(nextFile?.path ?? null);
      setDraftContent(nextFile?.content ?? "");
    }
  }

  function handleCreateProject() {
    if (dirty) return;
    const name = newProjectName.trim();
    if (!name) return;
    const proj = createProject(name, newProjectTemplate);
    const next = [proj, ...projects];
    if (!persist(next)) return;
    setActiveProjectId(proj.id);
    setActiveFilePath(proj.files[0]?.path ?? null);
    setDraftContent(proj.files[0]?.content ?? "");
    setCompareId(proj.checkpoints[0]?.id ?? null);
    setOpened(proj.files[0] ? [proj.files[0].path] : []);
    setNewProjectName("");
    setShowNewProject(false);
    setStatus(`Created project "${proj.name}"`);
    logEvent(
      "editing",
      `Created project ${proj.name}`,
      `${proj.files.length} starter files`,
    );
  }

  function handleDeleteProject() {
    if (!activeProject) return;
    if (!window.confirm(`Delete local project "${activeProject.name}"?`))
      return;
    const next = projects.filter((p) => p.id !== activeProject.id);
    if (!persist(next)) return;
    const fallback = next[0] ?? null;
    setActiveProjectId(fallback?.id ?? null);
    setActiveFilePath(fallback?.files[0]?.path ?? null);
    setDraftContent(fallback?.files[0]?.content ?? "");
    setStatus(`Deleted "${activeProject.name}"`);
    void import("idb-keyval").then(db=>db.del(graphKey(userId,activeProject.id))).catch(()=>{});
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
    if (!validTree([...activeProject.files.map((f) => f.path), normalized])) {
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
    if (!persist(next)) return;
    setActiveFilePath(normalized);
    setDraftContent("");
    setOpened((prev) => Array.from(new Set([...prev, normalized])).slice(-12));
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
    if (!persist(next)) return;
    setOpened((prev) => prev.filter((p) => p !== path));
    if (activeFilePath === path) {
      setActiveFilePath(remaining[0]?.path ?? null);
      setDraftContent(remaining[0]?.content ?? "");
    }
    logEvent("editing", `Deleted file ${path}`);
  }

  const handleSaveFile = useCallback(
    (content: string = draftContent) => {
      if (!activeProject || !activeFile) return;
      const byteSize = new TextEncoder().encode(content).length;
      if (byteSize > MAX_FILE_BYTES) {
        setFailure(`File exceeds ${MAX_FILE_BYTES / 1024} KiB limit.`);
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
                  ? { ...f, content, updatedAt: now }
                  : f,
              ),
            }
          : p,
      );
      if (!persist(next)) return;
      setStatus(`Autosaved ${activeFile.path}`);
      logEvent("editing", `Saved ${activeFile.path}`, `${byteSize} bytes`);
    },
    [activeProject, activeFile, draftContent, projects, persist, logEvent],
  );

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
    if (!persist(next)) return;
    setCompareId(snap.id);
    setCheckpointLabel("");
    setStatus(`Saved checkpoint "${label}"`);
    logEvent(
      "checkpoint",
      `Saved checkpoint: ${label}`,
      `${snap.files.length} files`,
    );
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
    if (!persist(next)) return;
    const updatedFile =
      restored.find((f) => f.path === activeFilePath) ?? restored[0] ?? null;
    setActiveFilePath(updatedFile?.path ?? null);
    setDraftContent(updatedFile?.content ?? "");
    setStatus(`Rolled back to "${target.label}"`);
    logEvent(
      "checkpoint",
      `Rolled back to ${target.label}`,
      `${restored.length} files restored`,
    );
  }

  function handleExportZip() {
    if (!activeProject) return;
    const blob = buildZipBlob(
      activeProject.files.map((f) =>
        f.path === activeFilePath ? { ...f, content: draftContent } : f,
      ),
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeProject.name.toLowerCase().replace(/[^a-z0-9-_]+/g, "-") || "orivelo-project"}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported ${activeProject.files.length} files as ZIP`);
    logEvent(
      "export",
      `Exported ${activeProject.name}.zip`,
      `${blob.size} bytes`,
    );
  }

  function select(p: DevProject) {
    setActiveProjectId(p.id);
    setActiveFilePath(p.files[0]?.path ?? null);
    setDraftContent(p.files[0]?.content ?? "");
    setCompareId(null);
    setOpened(p.files[0] ? [p.files[0].path] : []);
    setTab("editor");
  }

  async function transfer(action: "push" | "restore" | "remove" | File) {
    if (busy || dirty) return;
    setBusy(true);
    const base = baseline.current;
    try {
      if (action instanceof File) {
        const files = await unpack(action);
        const p = createProject(
          action.name.replace(/\.zip$/i, "") || "Import",
          "blank",
        );
        p.files = files;
        p.checkpoints = [{ ...p.checkpoints[0], label: "Imported", files }];
        if (base === baseline.current && persist([p, ...projects])) {
          select(p);
          setTab("cortex");
          logEvent(
            "reading",
            "Imported " + action.name,
            files.map((f) => f.path).join(", "),
          );
        }
        return;
      }
      const cloud = await import("@/lib/studio-cloud");
      if (action === "restore") {
        const remote = await cloud.restore(userId);
        const additions = remote
          .filter(
            (p) =>
              !projects.some(
                (l) => l.id === p.id && l.cloud?.revision === p.cloud?.revision,
              ),
          )
          .map((p) =>
            projects.some((l) => l.id === p.id)
              ? {
                  ...p,
                  id: eventId(),
                  name: p.name + " (cloud copy)",
                  cloud: undefined,
                }
              : p,
          );
        if (base === baseline.current && persist([...additions, ...projects])) {
          if (additions[0]) select(additions[0]);
          setStatus(
            "Restored " +
              additions.length +
              " projects. Conflicts kept as separate local copies.",
          );
        }
      } else if (activeProject) {
        if (
          !window.confirm(
            action === "remove"
              ? "Delete cloud copy? Local files will remain."
              : "Upload project source files to your Supabase account? Check for secrets first.",
          )
        )
          return;
        const synced = await cloud.push(
          userId,
          activeProject,
          action === "remove",
        );
        if (
          base === baseline.current &&
          persist(projects.map((p) => (p === activeProject ? synced : p)))
        )
          setStatus(
            action === "remove"
              ? "Cloud copy deleted"
              : "Cloud revision " + synced.cloud?.revision,
          );
      }
    } catch (e) {
      setFailure(String(e) + " · Local projects unchanged.");
    } finally {
      setBusy(false);
    }
  }

  function move() {
    if (!activeFile || !activeProject) return;
    const path = normalizePath(
      window.prompt(
        "Move or rename file · use / for folders",
        activeFile.path,
      ) ?? "",
    );
    if (!path) return;
    const files = activeProject.files.map((f) =>
      f === activeFile ? { ...f, path, updatedAt: Date.now() } : f,
    );
    if (!validTree(files.map((f) => f.path)))
      return setFailure("Path conflicts with an existing file or folder");
    const next = { ...activeProject, files, updatedAt: Date.now() };
    if (persist(projects.map((p) => (p === activeProject ? next : p)))) {
      setOpened((prev) => prev.map((p) => (p === activeFile.path ? path : p)));
      openFile(path, next);
      logEvent("editing", "Moved " + activeFile.path + " → " + path);
    }
  }

  const openTabFiles = activeProject
    ? activeProject.files.filter(
        (f) => opened.includes(f.path) || f.path === activeFilePath,
      )
    : [];

  return (
    <div className={`studio-shell ${fullscreen ? "is-fullscreen" : ""}`}>
      <div
        role="status"
        className={`studio-status ${failure ? "is-error" : busy ? "is-busy" : ""}`}
      >
        {busy
          ? "Processing…"
          : failure ||
            status ||
            "Local workspace · cloud sync requires reviewed migration"}
        {activeProject && graphStatus && " · CodeGraph "+graphStatus}
      </div>
      <div style={{ display: "contents" }} inert={busy}>
        <div className="studio-topbar">
          <div className="studio-topbar-left">
            {activeProject && (
              <button
                type="button"
                className={`iconbtn side-mini-btn ${explorerOpen ? "active-icon" : ""}`}
                aria-label={explorerOpen ? "Hide explorer" : "Show explorer"}
                title={explorerOpen ? "Hide file explorer" : "Show file explorer"}
                onClick={() => setExplorerOpen((v) => !v)}
              >
                <PanelLeft size={15} />
              </button>
            )}
            <Code2 size={16} style={{ color: "var(--accent)", flex: "none" }} />
            <strong style={{ fontSize: 13.5, whiteSpace: "nowrap" }}>Code Studio</strong>

            {projects.length > 0 && (
              <select
                className="field studio-project-select"
                disabled={dirty}
                aria-label="Select project"
                value={activeProjectId ?? ""}
                onChange={(e) => {
                  const proj =
                    projects.find((p) => p.id === e.target.value) ?? null;
                  setOpened(proj?.files[0] ? [proj.files[0].path] : []);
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
              disabled={dirty}
              onClick={() => setShowNewProject((v) => !v)}
            >
              <FolderPlus size={13} /> New
            </Button>

            <label className="studio-action-chip" title="Import ZIP archive">
              <Upload size={12} />
              <span>Import ZIP</span>
              <input
                hidden
                type="file"
                accept=".zip"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void transfer(f);
                  e.target.value = "";
                }}
              />
            </label>

            {activeProject && (
              <Button variant="outline" size="sm" onClick={handleExportZip}>
                <Archive size={13} /> Export ZIP
              </Button>
            )}

            <button
              type="button"
              className="studio-action-chip"
              onClick={() => transfer("restore")}
              title="Restore projects from cloud"
            >
              <CloudDownload size={12} />
              <span>Restore cloud</span>
            </button>
            {activeProject && (
              <button
                type="button"
                className="studio-action-chip"
                onClick={() => transfer("push")}
                title="Push changes to cloud"
              >
                <Cloud size={12} />
                <span>Push changes</span>
              </button>
            )}
            {activeProject?.cloud && (
              <button
                type="button"
                className="studio-action-chip is-danger"
                onClick={() => transfer("remove")}
                title="Delete cloud copy"
              >
                <span>Delete cloud</span>
              </button>
            )}
            {activeProject && (
              <button
                type="button"
                className="iconbtn side-mini-btn"
                title="Delete project"
                aria-label="Delete project"
                disabled={dirty}
                onClick={handleDeleteProject}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>

          <div className="studio-topbar-right">
            <span className="pill" title="QuickJS local browser worker only; remote shell offline">
              <Terminal size={11} /> QuickJS · local
            </span>
            {activeProject && (
              <button
                type="button"
                className="iconbtn side-mini-btn"
                aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen editor"}
                title={fullscreen ? "Exit fullscreen" : "Fullscreen editor"}
                onClick={() => setFullscreen((v) => !v)}
              >
                {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
          </div>
        </div>

        {showNewProject && (
          <div className="studio-inline-bar">
            <input
              className="field"
              style={{ maxWidth: 240, minHeight: 34 }}
              placeholder="Project name…"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreateProject()}
            />
            <select
              className="field"
              style={{ maxWidth: 160, minHeight: 34 }}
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
              disabled={dirty}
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
            <h1>Orivelo Studio</h1>
            <p className="empty-sub">
              Create an isolated local workspace with real file editing, search,
              line-by-line diffs, checkpoints, Cortex static checks, and ZIP
              export. Stored strictly in your browser until cloud project
              storage is enabled.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
              <Button
                variant="accent"
                disabled={dirty}
                onClick={() => setShowNewProject(true)}
              >
                <FolderPlus size={15} /> Create project
              </Button>
              <Button
                variant="outline"
                onClick={() => transfer("restore")}
              >
                <CloudDownload size={14} /> Restore cloud
              </Button>
            </div>
          </div>
        ) : (
          <div
            className={`studio-body ${explorerOpen ? "" : "explorer-hidden"}`}
            style={
              explorerOpen
                ? ({ "--studio-explorer-w": `${explorerWidth}px` } as React.CSSProperties)
                : undefined
            }
          >
            {explorerOpen && (
              <div
                className="studio-explorer-backdrop"
                aria-hidden="true"
                onClick={() => setExplorerOpen(false)}
              />
            )}
            {explorerOpen && (
              <aside
                inert={dirty}
                className="studio-explorer"
                aria-label="Project files"
              >
                <div className="studio-explorer-head">
                  <span>Files ({activeProject.files.length})</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                    <span className="pill" style={{ fontSize: 9.5, padding: "1px 6px" }}>
                      {activeProject.cloud ? "Cloud" : "Local"}
                    </span>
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
                </div>
                <div style={{ padding: "0 6px 6px" }}>
                  <input
                    className="field side-search-input"
                    aria-label="Filter files"
                    placeholder="Filter files…"
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                  />
                </div>
                {showNewFile && (
                  <div style={{ padding: "0 6px 8px", display: "grid", gap: 6 }}>
                    <input
                      className="field side-search-input"
                      placeholder="src/utils.ts"
                      value={newFilePath}
                      onChange={(e) => setNewFilePath(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleCreateFile()}
                      autoFocus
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
                    filter={fileFilter}
                    onSelect={(p) => openFile(p)}
                    onDelete={handleDeleteFile}
                  />
                </div>
              </aside>
            )}
            {explorerOpen && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize file explorer"
                className="studio-resizer"
                onMouseDown={startResizeExplorer}
              />
            )}

            <section className="studio-main">
              <div className="studio-tabs" role="tablist">
                {[
                  ["editor", "Editor", Code2],
                  ["terminal", "Run & debug", Play],
                  ["preview", "Preview", Eye],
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
                      disabled={dirty}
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

              {tab === "preview" && (
                <Preview key={activeProject.id} files={activeProject.files} />
              )}

              {tab === "terminal" && (
                <div className="studio-pane">
                  <div className="studio-pane-head">
                    <div>
                      <strong style={{ fontSize: 13.5 }}>Run &amp; debug</strong>
                      <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>
                        QuickJS · synchronous <code>.js</code> only · no Node,
                        modules, filesystem or network. Select a script in Files
                        before running.
                      </p>
                    </div>
                    {activeFilePath && (
                      <span className="pill" style={{ fontFamily: "var(--font-mono)" }}>
                        {activeFilePath}
                      </span>
                    )}
                  </div>
                  <TaskPanel
                    memory={memory}
                    user={userId}
                    project={activeProject}
                    file={activeFile}
                    update={(next) => {
                      if (
                        !persist(
                          projects.map((p) => (p === activeProject ? next : p)),
                        )
                      )
                        return false;
                      setDraftContent(
                        next.files.find((f) => f.path === activeFilePath)
                          ?.content ?? "",
                      );
                      logEvent(
                        "editing",
                        "Applied reviewed change",
                        activeFilePath ?? "",
                      );
                      return true;
                    }}
                  />
                </div>
              )}

              <div style={{ display: tab === "editor" ? "contents" : "none" }}>
                <div className="studio-file-tabs">
                  {openTabFiles.map((f) => {
                    const isActive = f === activeFile;
                    return (
                      <div
                        key={f.path}
                        className={`studio-file-tab ${isActive ? "active" : ""}`}
                      >
                        <button
                          type="button"
                          className="studio-file-tab-btn"
                          onClick={() => openFile(f.path)}
                          title={f.path}
                        >
                          <FileTypeIcon name={f.path} active={isActive} />
                          <span>{f.path.split("/").pop()}</span>
                          {isActive && dirty && (
                            <span className="studio-dirty-dot" aria-label="unsaved" />
                          )}
                        </button>
                        {openTabFiles.length > 1 && (
                          <button
                            type="button"
                            className="iconbtn studio-file-tab-close"
                            aria-label={`Close ${f.path}`}
                            onClick={() => closeTab(f.path)}
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="studio-editor-wrap">
                  <div className="studio-editor-bar">
                    <span
                      style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
                    >
                      {activeFile?.path ?? "No file selected"}
                      {dirty && (
                        <span style={{ color: "var(--accent)", marginLeft: 6 }}>
                          ● unsaved
                        </span>
                      )}
                    </span>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 6 }}
                    >
                      <button
                        type="button"
                        className="studio-tool-btn"
                        disabled={dirty}
                        onClick={move}
                      >
                        Move
                      </button>
                      <span className="pill">
                        {cortex?.findings.filter(
                          (f) => f.path === activeFilePath,
                        ).length ?? 0}{" "}
                        findings
                      </span>
                      <Button
                        size="sm"
                        variant={dirty ? "accent" : "outline"}
                        disabled={!activeFile || !dirty}
                        onClick={() => handleSaveFile()}
                      >
                        <Save size={13} /> Save
                      </Button>
                    </div>
                  </div>
                  {activeFile ? (
                    <Editor
                      key={activeProject.id + ":" + activeFile.path}
                      path={activeFile.path}
                      value={draftContent}
                      change={(value) => {
                        setDraftContent(value);
                        handleSaveFile(value);
                      }}
                    />
                  ) : (
                    <p className="muted" style={{ padding: 20 }}>
                      Select or create a file to start editing.
                    </p>
                  )}
                </div>
              </div>

              {tab === "search" && (
                <div className="studio-pane">
                  <input
                    className="field"
                    placeholder="Search across all project files…"
                    aria-label="Search code"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    autoFocus
                  />
                  <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
                    {!searchQuery.trim() ? (
                      <p className="muted" style={{ fontSize: 13 }}>
                        Type a keyword or symbol to search{" "}
                        {activeProject.files.length} file(s).
                      </p>
                    ) : matches.length === 0 ? (
                      <p className="muted" style={{ fontSize: 13 }}>
                        No matches for &ldquo;{searchQuery}&rdquo;.
                      </p>
                    ) : (
                      <>
                        <span className="muted" style={{ fontSize: 12 }}>
                          {matches.length} match{matches.length === 1 ? "" : "es"}
                        </span>
                        {matches.map((m, idx) => (
                          <button
                            key={`${m.path}:${m.line}:${idx}`}
                            type="button"
                            className="studio-search-hit"
                            onClick={() => openFile(m.path)}
                          >
                            <span
                              style={{
                                fontFamily: "var(--font-mono)",
                                fontSize: 12,
                                color: "var(--accent)",
                              }}
                            >
                              {m.path}:{m.line}:{m.column}
                            </span>
                            <code style={{ fontSize: 12, color: "var(--ink-2)" }}>
                              {m.preview}
                            </code>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              )}

              {tab === "diff" && (
                <div className="studio-pane">
                  <div className="studio-checkpoint-bar">
                    <input
                      className="field"
                      style={{ maxWidth: 260, minHeight: 34 }}
                      placeholder="Checkpoint label…"
                      value={checkpointLabel}
                      onChange={(e) => setCheckpointLabel(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="accent"
                      onClick={handleCheckpoint}
                    >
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
                              variant={
                                compareId === cp.id ? "accent" : "outline"
                              }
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
                    <div style={{ marginTop: 16 }}>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          gap: 8,
                          marginBottom: 8,
                        }}
                      >
                        <strong style={{ fontSize: 13 }}>
                          Diff: {activeFile.path}
                        </strong>
                        <span className="pill pill-success">
                          +{fileDiff.stats.added}
                        </span>
                        <span className="pill pill-danger">
                          -{fileDiff.stats.removed}
                        </span>
                        <span className="muted" style={{ fontSize: 12 }}>
                          Checkpoint → Current
                          {fileDiff.lines.length > 2500
                            ? " · first 2500 rows"
                            : ""}
                        </span>
                      </div>
                      <div className="studio-diff-view">
                        {fileDiff.lines.slice(0, 2500).map((line, i) => (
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
                            <span>{line.type !== "add" ? line.text : ""}</span>
                            <span>{line.type !== "del" ? line.text : ""}</span>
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
                      <span className="kpi-value">
                        {cortex.estimatedTokens}
                      </span>
                    </div>
                  </div>

                  <div className="grid-2" style={{ marginBottom: 14 }}>
                    <div className="card task-panel">
                      <h3>Detected stack &amp; dependencies</h3>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                          marginBottom: 10,
                        }}
                      >
                        {cortex.languages.map((l) => (
                          <span className="pill" key={l.name}>
                            {l.name} ({l.count})
                          </span>
                        ))}
                      </div>
                      {cortex.dependencies.length ? (
                        <div
                          style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
                        >
                          {cortex.dependencies.map((d) => (
                            <span className="pill pill-accent" key={d}>
                              {d}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                          No external dependencies detected.
                        </p>
                      )}
                    </div>

                    <div className="card task-panel">
                      <h3>Static findings ({cortex.findings.length})</h3>
                      {cortex.findings.length === 0 ? (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 7,
                            color: "var(--success)",
                            fontSize: 13,
                          }}
                        >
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
                                <ShieldAlert
                                  size={14}
                                  style={{
                                    color: "var(--danger)",
                                    flex: "none",
                                    marginTop: 2,
                                  }}
                                />
                              ) : f.severity === "warn" ? (
                                <AlertTriangle
                                  size={14}
                                  style={{
                                    color: "var(--warning)",
                                    flex: "none",
                                    marginTop: 2,
                                  }}
                                />
                              ) : (
                                <Info
                                  size={14}
                                  style={{
                                    color: "var(--muted)",
                                    flex: "none",
                                    marginTop: 2,
                                  }}
                                />
                              )}
                              <span>
                                <code>
                                  {f.path}:{f.line}
                                </code>{" "}
                                — {f.message}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <details className="card task-panel">
                    <summary style={{ fontSize: 13, fontWeight: 600 }}>
                      Architecture · entry points · scripts · dependency graph
                    </summary>
                    <pre
                      className="task-output-pre"
                      style={{ marginTop: 10 }}
                    >
                      {JSON.stringify(inspect(activeProject.files), null, 2)}
                    </pre>
                  </details>
                </div>
              )}

              {tab === "activity" && (
                <div className="studio-pane">
                  <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>
                    Genuine workspace activity
                  </h3>
                  <p className="muted" style={{ margin: "0 0 12px", fontSize: 12.5 }}>
                    Logs reflect actual local file, diff, checkpoint, search,
                    and Cortex operations. No simulated terminal output is
                    recorded.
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
                          <span className="muted" style={{ fontSize: 11.5, flex: "none" }}>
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
    </div>
  );
}
