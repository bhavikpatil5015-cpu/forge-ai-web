"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudDownload,
  Code2,
  Columns2,
  Eye,
  Files,
  FolderPlus,
  GitCommitHorizontal,
  Maximize2,
  Menu,
  Minimize2,
  PanelBottom,
  PanelLeft,
  Plus,
  Radio,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
  User,
  X,
  XCircle,
} from "lucide-react";
import { OriveloLogo } from "@/components/orivelo-logo";
import { validTree, unpack } from "@/lib/archive";
import { analyzeProject } from "@/lib/cortex";
import {
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  buildTree,
  buildZipBlob,
  createProject,
  loadProjects,
  normalizePath,
  saveProjects,
  type DevActivityEvent,
  type DevProject,
  type ProjectFile,
} from "@/lib/dev-workspace";
import { getLanguageForPath } from "@/lib/ide/languages";
import type { IdeRuntimeSnapshot } from "@/lib/ide/runtime-adapter";
import { consumePendingIdeOpen } from "@/lib/ide/sync-bridge";
import {
  DEFAULT_IDE_SETTINGS,
  loadIdeProjectState,
  loadIdeSettings,
  saveIdeProjectState,
  saveIdeSettings,
  type CursorPosition,
  type IdeEditorSettings,
} from "@/lib/ide/workspace-state";
import type { projectMemory } from "@/lib/project-memory";
import { getSharedSandboxFilesystem } from "@/lib/sandbox/filesystem";
import { IdeExplorer } from "./ide-explorer";
import { IdeSearch } from "./ide-search";
import { IdeMarkdownPreview } from "./ide-markdown-preview";
import {
  IdeHistorySidebar,
  IdeOutputPanel,
  IdeProblemsPanel,
  IdeSettingsModal,
} from "./ide-panels";
import { IdeCommandPalette, type PaletteAction } from "./ide-command-palette";
import type { IdeDiagnosticMarker, IdeMonacoHandle } from "./monaco-editor";
import type { TerminalSession } from "./ide-terminal";

const IdeMonacoEditor = dynamic(() => import("./monaco-editor"), {
  ssr: false,
  loading: () => <div className="ide-loading">Loading editor…</div>,
});

const IdeTerminal = dynamic(() => import("./ide-terminal"), {
  ssr: false,
  loading: () => <div className="ide-loading">Loading terminal…</div>,
});

const SitePreview = dynamic(() => import("../site-preview"), {
  ssr: false,
  loading: () => <div className="ide-loading">Loading preview…</div>,
});

type ActivityView = "explorer" | "search" | "problems" | "history";
type BottomTab = "problems" | "output" | "debug" | "terminal";

function eventId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isMarkdownPath(p: string | null | undefined): boolean {
  return Boolean(p && /\.(md|mdx)$/i.test(p));
}

export function IdeWorkspace({
  userId,
  memory,
}: {
  userId: string;
  memory: ReturnType<typeof projectMemory>;
}) {
  const storageKey = `forge:dev-projects:${userId}`;

  const [projects, setProjects] = useState<DevProject[]>(() =>
    typeof window === "undefined" ? [] : loadProjects(storageKey),
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return loadProjects(storageKey)[0]?.id ?? null;
  });
  const [settings, setSettings] = useState<IdeEditorSettings>(() =>
    typeof window === "undefined" ? DEFAULT_IDE_SETTINGS : loadIdeSettings(userId),
  );

  // Visible together by default on BOTH desktop and mobile portrait (exact Codespaces layout).
  const [activity, setActivity] = useState<ActivityView>("explorer");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarPct, setSidebarPct] = useState<number>(() =>
    typeof window !== "undefined" && window.innerWidth <= 900 ? 28 : 22,
  );
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bottomMaximized, setBottomMaximized] = useState(false);
  const [bottomPct, setBottomPct] = useState<number>(30);
  const [bottomTab, setBottomTab] = useState<BottomTab>("terminal");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mdPreviewPaths, setMdPreviewPaths] = useState<Record<string, boolean>>({});
  const [fullscreen, setFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const [sessions, setSessions] = useState<TerminalSession[]>([
    { id: "bash-1", label: "bash", kind: "bash" },
    { id: "linux-1", label: "linux (local)", kind: "linux-wasm" },
    { id: "quickjs-1", label: "quickjs", kind: "quickjs" },
  ]);
  const [activeSessionId, setActiveSessionId] = useState("bash-1");
  const [clearNonce, setClearNonce] = useState(0);
  const [cancelNonce, setCancelNonce] = useState(0);

  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState(-1);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitFilePath, setSplitFilePath] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const linuxPullDirtyRef = useRef(false);
  const [cursors, setCursors] = useState<Record<string, CursorPosition>>({});
  const [revealRequest, setRevealRequest] = useState<{
    line: number;
    column: number;
    nonce: number;
  } | null>(null);

  const [diagnosticsByPath, setDiagnosticsByPath] = useState<
    Record<string, IdeDiagnosticMarker[]>
  >({});
  const [events, setEvents] = useState<DevActivityEvent[]>([]);
  const [runtimeSnapshot, setRuntimeSnapshot] = useState<IdeRuntimeSnapshot | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const [showNewProject, setShowNewProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectTemplate, setNewProjectTemplate] =
    useState<DevProject["template"]>("web");

  const [initialRaw] = useState(() =>
    typeof window === "undefined" ? null : localStorage.getItem(storageKey),
  );
  const baselineRef = useRef<string | null>(initialRaw);
  const shellBodyRef = useRef<HTMLDivElement | null>(null);
  const centerColRef = useRef<HTMLDivElement | null>(null);
  const editorHandleRef = useRef<IdeMonacoHandle | null>(null);
  const autoSaveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const projectsRef = useRef<DevProject[]>(projects);
  const activeProjectIdRef = useRef<string | null>(activeProjectId);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );

  const fileMap = useMemo(() => {
    const map = new Map<string, ProjectFile>();
    if (activeProject) {
      for (const f of activeProject.files) map.set(f.path, f);
    }
    return map;
  }, [activeProject]);

  const activeFile = activeFilePath ? fileMap.get(activeFilePath) ?? null : null;
  const splitFile = splitFilePath ? fileMap.get(splitFilePath) ?? null : null;

  const unsavedPaths = useMemo(() => {
    const set = new Set<string>();
    for (const [path, content] of Object.entries(drafts)) {
      const saved = fileMap.get(path);
      if (saved && saved.content !== content) set.add(path);
    }
    return set;
  }, [drafts, fileMap]);

  const hasUnsaved = unsavedPaths.size > 0;
  useEffect(() => { linuxPullDirtyRef.current = hasUnsaved; }, [hasUnsaved]);
  const activeDraft =
    activeFile && Object.prototype.hasOwnProperty.call(drafts, activeFile.path)
      ? drafts[activeFile.path]
      : (activeFile?.content ?? "");
  const splitDraft =
    splitFile && Object.prototype.hasOwnProperty.call(drafts, splitFile.path)
      ? drafts[splitFile.path]
      : (splitFile?.content ?? "");

  const logEvent = useCallback(
    (stage: DevActivityEvent["stage"], label: string, detail?: string) => {
      setEvents((prev) =>
        [
          { id: eventId(), timestamp: Date.now(), stage, label, detail },
          ...prev,
        ].slice(0, 80),
      );
    },
    [],
  );

  const restoreProjectView = useCallback(
    (project: DevProject | null) => {
      if (!project) {
        setOpenTabs([]);
        setActiveFilePath(null);
        setSplitFilePath(null);
        setSplitEnabled(false);
        setCursors({});
        setDrafts({});
        setDiagnosticsByPath({});
        return;
      }
      const valid = new Set(project.files.map((f) => f.path));
      const restored = loadIdeProjectState(userId, project.id, valid);
      setOpenTabs(restored.openTabs);
      setActiveFilePath(restored.activeFilePath);
      setSplitFilePath(restored.splitFilePath);
      setSplitEnabled(restored.splitEnabled);
      setCursors(restored.cursors);
      setPreviewOpen(restored.previewOpen);
      setDrafts({});
      setDiagnosticsByPath({});
    },
    [userId],
  );

  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current) return;
    const pending = consumePendingIdeOpen(userId);
    const targetProject = pending
      ? projects.find((p) => p.id === pending.projectId) ?? activeProject
      : activeProject;
    if (!targetProject) return;
    hydratedRef.current = true;
    const id = requestAnimationFrame(() => {
      if (pending && targetProject.id !== activeProjectId) {
        setActiveProjectId(targetProject.id);
      }
      restoreProjectView(targetProject);
      if (
        pending?.filePath &&
        targetProject.files.some((f) => f.path === pending.filePath)
      ) {
        setOpenTabs((prev) =>
          prev.includes(pending.filePath!) ? prev : [...prev, pending.filePath!],
        );
        setActiveFilePath(pending.filePath);
      }
    });
    return () => cancelAnimationFrame(id);
  }, [userId, projects, activeProject, activeProjectId, restoreProjectView]);

  useEffect(() => {
    if (!activeProject) return;
    saveIdeProjectState(userId, activeProject.id, {
      openTabs,
      activeFilePath,
      splitFilePath,
      splitEnabled,
      cursors,
      sidebarOpen,
      sidebarWidth: Math.round(sidebarPct * 10),
      bottomPanelOpen: bottomOpen,
      bottomPanelHeight: Math.round(bottomPct * 8),
      previewOpen,
    });
  }, [
    userId,
    activeProject,
    openTabs,
    activeFilePath,
    splitFilePath,
    splitEnabled,
    cursors,
    sidebarOpen,
    sidebarPct,
    bottomOpen,
    bottomPct,
    previewOpen,
  ]);

  useEffect(() => {
    saveIdeSettings(userId, settings);
  }, [userId, settings]);

  useEffect(() => {
    if (!activeProjectId) return;
    getSharedSandboxFilesystem(userId).setUnsavedPaths(activeProjectId, unsavedPaths);
  }, [userId, activeProjectId, unsavedPaths]);

  // Real-time Agent-to-IDE & cross-tab sync (protects unsaved edits).
  useEffect(() => {
    const syncFromExternal = () => {
      const raw = localStorage.getItem(storageKey);
      if (raw === baselineRef.current || busy) return;
      const next = loadProjects(storageKey);
      baselineRef.current = raw;
      setProjects(next);
      if (hasUnsaved) {
        setStatusMessage("Synced external changes · unsaved edits kept");
      }
      logEvent("reading", "Synced external project changes");
    };

    const fs = getSharedSandboxFilesystem(userId);
    const unsubFs = fs.subscribe((evt) => {
      if (evt.projectId === activeProjectId && evt.paths.length > 0) {
        syncFromExternal();
      }
    });

    window.addEventListener(storageKey, syncFromExternal);
    window.addEventListener("storage", syncFromExternal);
    return () => {
      unsubFs();
      window.removeEventListener(storageKey, syncFromExternal);
      window.removeEventListener("storage", syncFromExternal);
    };
  }, [storageKey, userId, activeProjectId, busy, hasUnsaved, logEvent]);

  const persistProjects = useCallback(
    (next: DevProject[]) => {
      const currentProjects = projectsRef.current;
      if (
        baselineRef.current &&
        !currentProjects.length &&
        baselineRef.current.trim() !== "[]"
      ) {
        setErrorMessage("Unreadable workspace. Original storage preserved.");
        return false;
      }
      if (localStorage.getItem(storageKey) !== baselineRef.current) {
        setErrorMessage("Another tab modified this workspace. Reload to reconcile.");
        return false;
      }
      if (!saveProjects(storageKey, next)) {
        setErrorMessage("Storage full. Export ZIP or remove unused files.");
        return false;
      }
      baselineRef.current = JSON.stringify(next);
      projectsRef.current = next;
      setErrorMessage("");
      setProjects(next);
      return true;
    },
    [storageKey],
  );

  const saveFile = useCallback(
    (path: string, content: string, targetProjectId?: string) => {
      const projId = targetProjectId ?? activeProjectIdRef.current;
      if (!projId) return false;
      const currentProjects = projectsRef.current;
      const project = currentProjects.find((p) => p.id === projId);
      if (!project || !project.files.some((f) => f.path === path)) return false;
      const byteSize = new TextEncoder().encode(content).length;
      if (byteSize > MAX_FILE_BYTES) {
        setErrorMessage(`File exceeds ${MAX_FILE_BYTES / 1024} KiB limit.`);
        return false;
      }
      const existingTimer = autoSaveTimersRef.current.get(path);
      if (existingTimer) {
        clearTimeout(existingTimer);
        autoSaveTimersRef.current.delete(path);
      }
      const now = Date.now();
      const next = currentProjects.map((p) =>
        p.id === projId
          ? {
              ...p,
              updatedAt: now,
              files: p.files.map((f) =>
                f.path === path ? { ...f, content, updatedAt: now } : f,
              ),
            }
          : p,
      );
      if (!persistProjects(next)) return false;
      setDrafts((prev) => {
        if (!Object.prototype.hasOwnProperty.call(prev, path)) return prev;
        if (prev[path] !== content) return prev;
        const copy = { ...prev };
        delete copy[path];
        return copy;
      });
      setStatusMessage(`Saved ${path}`);
      logEvent("editing", `Saved ${path}`, `${byteSize}B`);
      return true;
    },
    [persistProjects, logEvent],
  );

  const handleDraftChange = useCallback(
    (path: string, value: string) => {
      linuxPullDirtyRef.current = true;
      setDrafts((prev) => ({ ...prev, [path]: value }));
      if (!settings.autoSave) return;
      const projId = activeProjectIdRef.current ?? undefined;
      const prevTimer = autoSaveTimersRef.current.get(path);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        autoSaveTimersRef.current.delete(path);
        saveFile(path, value, projId);
      }, settings.autoSaveDelayMs);
      autoSaveTimersRef.current.set(path, timer);
    },
    [settings.autoSave, settings.autoSaveDelayMs, saveFile],
  );

  useEffect(() => {
    const timers = autoSaveTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if ((mod && e.shiftKey && e.key.toLowerCase() === "p") || e.key === "F1") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (mod && e.key === "`") {
        e.preventDefault();
        setBottomOpen((v) => !v);
        setBottomTab("terminal");
      } else if (mod && e.key.toLowerCase() === "s") {
        if (activeFile && unsavedPaths.has(activeFile.path)) {
          e.preventDefault();
          saveFile(activeFile.path, activeDraft);
        }
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFile, unsavedPaths, activeDraft, saveFile]);

  const openFile = useCallback(
    (path: string, line?: number, column?: number) => {
      if (!fileMap.has(path)) return;
      setOpenTabs((prev) =>
        prev.includes(path) ? prev : [...prev.slice(-19), path],
      );
      setActiveFilePath(path);
      if (isMarkdownPath(path)) {
        setMdPreviewPaths((prev) =>
          Object.prototype.hasOwnProperty.call(prev, path) ? prev : { ...prev, [path]: true },
        );
      }
      setNavHistory((prev) => {
        const sliced = prev.slice(0, navIndex + 1);
        if (sliced.at(-1) === path) return sliced;
        return [...sliced.slice(-24), path];
      });
      setNavIndex((prev) => prev + 1);
      if (line) {
        setRevealRequest({ line, column: column ?? 1, nonce: Date.now() });
        setMdPreviewPaths((prev) => ({ ...prev, [path]: false }));
      }
    },
    [fileMap, navIndex],
  );

  function closeTab(path: string) {
    if (unsavedPaths.has(path)) {
      if (!window.confirm(`Discard unsaved changes in "${path}"?`)) return;
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[path];
        return copy;
      });
    }
    const remaining = openTabs.filter((p) => p !== path);
    setOpenTabs(remaining);
    if (activeFilePath === path) {
      setActiveFilePath(remaining.at(-1) ?? null);
    }
    if (splitFilePath === path) {
      setSplitFilePath(null);
      setSplitEnabled(false);
    }
  }

  function handleCreateProject() {
    const name = newProjectName.trim();
    if (!name) return;
    const proj = createProject(name, newProjectTemplate);
    if (!persistProjects([proj, ...projects])) return;
    setActiveProjectId(proj.id);
    restoreProjectView(proj);
    setNewProjectName("");
    setShowNewProject(false);
    setStatusMessage(`Created "${proj.name}"`);
    logEvent("editing", `Created project ${proj.name}`);
  }

  function handleCreateFile(rawPath: string): boolean {
    if (!activeProject) return false;
    const normalized = normalizePath(rawPath);
    if (!normalized) {
      setErrorMessage("Invalid relative file path.");
      return false;
    }
    if (activeProject.files.length >= MAX_PROJECT_FILES) {
      setErrorMessage(`Max ${MAX_PROJECT_FILES} files per project.`);
      return false;
    }
    if (!validTree([...activeProject.files.map((f) => f.path), normalized])) {
      setErrorMessage(`"${normalized}" already exists or conflicts.`);
      return false;
    }
    const now = Date.now();
    const next = projects.map((p) =>
      p.id === activeProject.id
        ? {
            ...p,
            updatedAt: now,
            files: [...p.files, { path: normalized, content: "", updatedAt: now }],
          }
        : p,
    );
    if (!persistProjects(next)) return false;
    setOpenTabs((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
    setActiveFilePath(normalized);
    logEvent("editing", `Created ${normalized}`);
    return true;
  }

  function handleCreateFolder(rawFolder: string): boolean {
    const clean = normalizePath(rawFolder);
    if (!clean) {
      setErrorMessage("Invalid folder path.");
      return false;
    }
    return handleCreateFile(`${clean}/.gitkeep`);
  }

  function handleRename(path: string, isFolder: boolean) {
    if (!activeProject) return;
    const nextRaw = window.prompt(
      isFolder ? "Rename/move folder:" : "Rename/move file:",
      path,
    );
    if (!nextRaw) return;
    const target = normalizePath(nextRaw);
    if (!target || target === path) return;
    const now = Date.now();
    const updatedFiles = activeProject.files.map((f) => {
      if (isFolder && f.path.startsWith(`${path}/`)) {
        return { ...f, path: `${target}${f.path.slice(path.length)}`, updatedAt: now };
      }
      if (!isFolder && f.path === path) {
        return { ...f, path: target, updatedAt: now };
      }
      return f;
    });
    if (!validTree(updatedFiles.map((f) => f.path))) {
      setErrorMessage("Destination conflicts with an existing file or folder.");
      return;
    }
    if (
      !persistProjects(
        projects.map((p) =>
          p.id === activeProject.id ? { ...p, updatedAt: now, files: updatedFiles } : p,
        ),
      )
    ) {
      return;
    }
    const remapPath = (p: string) =>
      isFolder && p.startsWith(`${path}/`)
        ? `${target}${p.slice(path.length)}`
        : !isFolder && p === path
          ? target
          : p;
    const remapRecord = <T,>(rec: Record<string, T>): Record<string, T> => {
      const nextRec: Record<string, T> = {};
      for (const [k, v] of Object.entries(rec)) {
        nextRec[remapPath(k)] = v;
      }
      return nextRec;
    };
    for (const key of Array.from(autoSaveTimersRef.current.keys())) {
      if ((isFolder && key.startsWith(`${path}/`)) || (!isFolder && key === path)) {
        clearTimeout(autoSaveTimersRef.current.get(key)!);
        autoSaveTimersRef.current.delete(key);
      }
    }
    setOpenTabs((prev) => prev.map(remapPath));
    setActiveFilePath((prev) => (prev ? remapPath(prev) : prev));
    setSplitFilePath((prev) => (prev ? remapPath(prev) : prev));
    setDrafts(remapRecord);
    setCursors(remapRecord);
    setDiagnosticsByPath(remapRecord);
    setMdPreviewPaths(remapRecord);
    logEvent("editing", `Moved ${path} → ${target}`);
  }

  function handleDuplicate(path: string) {
    if (!activeProject) return;
    const orig = fileMap.get(path);
    if (!orig) return;
    const slash = path.lastIndexOf("/");
    const dot = path.lastIndexOf(".");
    const hasExt = dot > slash;
    const base = hasExt ? path.slice(0, dot) : path;
    const ext = hasExt ? path.slice(dot) : "";
    let candidate = `${base}.copy${ext}`;
    let counter = 2;
    while (fileMap.has(candidate) && counter < 200) {
      candidate = `${base}.copy-${counter}${ext}`;
      counter++;
    }
    if (fileMap.has(candidate)) {
      setErrorMessage(`Could not find a unique copy name for "${path}".`);
      return;
    }
    if (activeProject.files.length >= MAX_PROJECT_FILES) {
      setErrorMessage(`Max ${MAX_PROJECT_FILES} files per project.`);
      return;
    }
    const content = Object.prototype.hasOwnProperty.call(drafts, path)
      ? drafts[path]
      : orig.content;
    const now = Date.now();
    if (
      !persistProjects(
        projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                updatedAt: now,
                files: [...p.files, { path: candidate, content, updatedAt: now }],
              }
            : p,
        ),
      )
    ) {
      return;
    }
    setOpenTabs((prev) => [...prev, candidate]);
    setActiveFilePath(candidate);
    logEvent("editing", `Duplicated ${path}`);
  }

  function handleDelete(path: string, isFolder: boolean) {
    if (!activeProject) return;
    if (!window.confirm(`Delete "${path}"?`)) return;
    const keep = (p: string) =>
      isFolder ? !p.startsWith(`${path}/`) : p !== path;
    const remaining = activeProject.files.filter((f) => keep(f.path));
    if (
      !persistProjects(
        projects.map((p) =>
          p.id === activeProject.id ? { ...p, updatedAt: Date.now(), files: remaining } : p,
        ),
      )
    ) {
      return;
    }
    const pruneRecord = <T,>(rec: Record<string, T>): Record<string, T> => {
      const nextRec: Record<string, T> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (keep(k)) nextRec[k] = v;
      }
      return nextRec;
    };
    for (const key of Array.from(autoSaveTimersRef.current.keys())) {
      if (!keep(key)) {
        clearTimeout(autoSaveTimersRef.current.get(key)!);
        autoSaveTimersRef.current.delete(key);
      }
    }
    const nextTabs = openTabs.filter(keep);
    setOpenTabs(nextTabs);
    if (activeFilePath && !keep(activeFilePath)) {
      setActiveFilePath(nextTabs.at(-1) ?? null);
    }
    if (splitFilePath && !keep(splitFilePath)) {
      setSplitFilePath(null);
      setSplitEnabled(false);
    }
    setDrafts(pruneRecord);
    setCursors(pruneRecord);
    setDiagnosticsByPath(pruneRecord);
    setMdPreviewPaths(pruneRecord);
    logEvent("editing", `Deleted ${path}`);
  }

  function handleDownloadFile(path: string) {
    const file = fileMap.get(path);
    if (!file) return;
    const blob = new Blob([drafts[path] ?? file.content], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.split("/").pop() || "file.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleUploadFiles(list: FileList) {
    if (!activeProject) return;
    const now = Date.now();
    const byPath = new Map(activeProject.files.map((f) => [f.path, f]));
    let added = 0;
    for (const file of Array.from(list)) {
      if (file.size > MAX_FILE_BYTES) continue;
      const norm = normalizePath(file.name);
      if (!norm) continue;
      byPath.set(norm, { path: norm, content: await file.text(), updatedAt: now });
      added++;
    }
    if (!added) return;
    const merged = Array.from(byPath.values());
    if (merged.length > MAX_PROJECT_FILES) {
      setErrorMessage(`Max ${MAX_PROJECT_FILES} files per project.`);
      return;
    }
    if (
      persistProjects(
        projects.map((p) =>
          p.id === activeProject.id ? { ...p, updatedAt: now, files: merged } : p,
        ),
      )
    ) {
      setStatusMessage(`Uploaded ${added} file(s)`);
    }
  }

  function handleReplaceAll(
    query: string,
    replacement: string,
    caseSensitive: boolean,
  ): number {
    if (!activeProject || !query) return 0;
    let total = 0;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
    const now = Date.now();
    const safety = {
      id: eventId(),
      label: `Before replace "${query.slice(0, 20)}"`,
      createdAt: now,
      files: activeProject.files.map((f) => ({ ...f })),
    };
    const updatedFiles = activeProject.files.map((f) => {
      const current = drafts[f.path] ?? f.content;
      const matches = current.match(regex);
      if (!matches?.length) return f;
      total += matches.length;
      return { ...f, content: current.replace(regex, replacement), updatedAt: now };
    });
    if (!total) return 0;
    if (
      !persistProjects(
        projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                updatedAt: now,
                files: updatedFiles,
                checkpoints: [...p.checkpoints.slice(-19), safety],
              }
            : p,
        ),
      )
    ) {
      return 0;
    }
    setDrafts({});
    return total;
  }

  function handleSaveCheckpoint(label: string) {
    if (!activeProject) return;
    const clean = label.trim() || `Checkpoint ${activeProject.checkpoints.length + 1}`;
    const snap = {
      id: eventId(),
      label: clean,
      createdAt: Date.now(),
      files: activeProject.files.map((f) => ({ ...f })),
    };
    if (
      persistProjects(
        projects.map((p) =>
          p.id === activeProject.id
            ? { ...p, updatedAt: Date.now(), checkpoints: [...p.checkpoints.slice(-19), snap] }
            : p,
        ),
      )
    ) {
      setStatusMessage(`Saved "${clean}"`);
      logEvent("checkpoint", `Saved checkpoint: ${clean}`);
    }
  }

  function handleRestoreCheckpoint(checkpointId: string) {
    if (!activeProject) return;
    const target = activeProject.checkpoints.find((c) => c.id === checkpointId);
    if (!target) return;
    if (!window.confirm(`Restore "${target.label}"? A safety checkpoint will be saved first.`)) {
      return;
    }
    const now = Date.now();
    const safety = {
      id: eventId(),
      label: `Before restore (${target.label})`,
      createdAt: now,
      files: activeProject.files.map((f) => ({ ...f })),
    };
    const restored = target.files.map((f) => ({ ...f }));
    if (
      persistProjects(
        projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                updatedAt: now,
                files: restored,
                checkpoints: [...p.checkpoints.slice(-18), safety],
              }
            : p,
        ),
      )
    ) {
      setDrafts({});
      setStatusMessage(`Restored "${target.label}"`);
      logEvent("checkpoint", `Restored: ${target.label}`);
    }
  }

  function handleExportZip() {
    if (!activeProject) return;
    const files = activeProject.files.map((f) => ({
      ...f,
      content: drafts[f.path] ?? f.content,
    }));
    const blob = buildZipBlob(files);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeProject.name.toLowerCase().replace(/[^a-z0-9-_]+/g, "-") || "orivelo-project"}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleCloudTransfer(action: "push" | "restore" | File) {
    if (busy) return;
    setBusy(true);
    const base = baselineRef.current;
    try {
      if (action instanceof File) {
        const files = await unpack(action);
        const p = createProject(action.name.replace(/\.zip$/i, "") || "Imported", "blank");
        p.files = files;
        p.checkpoints = [{ ...p.checkpoints[0], label: "Imported", files }];
        if (base === baselineRef.current && persistProjects([p, ...projects])) {
          setActiveProjectId(p.id);
          restoreProjectView(p);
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
              ? { ...p, id: eventId(), name: `${p.name} (cloud)`, cloud: undefined }
              : p,
          );
        if (base === baselineRef.current && persistProjects([...additions, ...projects])) {
          if (additions[0]) {
            setActiveProjectId(additions[0].id);
            restoreProjectView(additions[0]);
          }
          setStatusMessage(`Restored ${additions.length} project(s)`);
        }
      } else if (activeProject) {
        if (!window.confirm("Upload project files to your Supabase account?")) return;
        const synced = await cloud.push(userId, activeProject, false);
        if (
          base === baselineRef.current &&
          persistProjects(projects.map((p) => (p.id === activeProject.id ? synced : p)))
        ) {
          setStatusMessage(`Synced rev ${synced.cloud?.revision}`);
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  // Draggable vertical resizer (mouse + touch) for Sidebar width
  function startSidebarDrag(clientX: number) {
    const containerW = shellBodyRef.current?.getBoundingClientRect().width ?? 390;
    const startPct = sidebarPct;
    const onMove = (x: number) => {
      const dx = x - clientX;
      const nextPct = startPct + (dx / Math.max(240, containerW)) * 100;
      setSidebarPct(Math.max(18, Math.min(50, nextPct)));
    };
    const mm = (e: MouseEvent) => onMove(e.clientX);
    const tm = (e: TouchEvent) => {
      if (e.touches[0]) onMove(e.touches[0].clientX);
    };
    const end = () => {
      window.removeEventListener("mousemove", mm);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("touchmove", tm);
      window.removeEventListener("touchend", end);
    };
    window.addEventListener("mousemove", mm);
    window.addEventListener("mouseup", end);
    window.addEventListener("touchmove", tm, { passive: true });
    window.addEventListener("touchend", end);
  }

  // Draggable horizontal resizer (mouse + touch) for Bottom Terminal height
  function startBottomDrag(clientY: number) {
    const containerH = centerColRef.current?.getBoundingClientRect().height ?? 600;
    const startPct = bottomPct;
    const onMove = (y: number) => {
      const dy = clientY - y;
      const nextPct = startPct + (dy / Math.max(240, containerH)) * 100;
      setBottomPct(Math.max(15, Math.min(72, nextPct)));
    };
    const mm = (e: MouseEvent) => onMove(e.clientY);
    const tm = (e: TouchEvent) => {
      if (e.touches[0]) onMove(e.touches[0].clientY);
    };
    const end = () => {
      window.removeEventListener("mousemove", mm);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("touchmove", tm);
      window.removeEventListener("touchend", end);
    };
    window.addEventListener("mousemove", mm);
    window.addEventListener("mouseup", end);
    window.addEventListener("touchmove", tm, { passive: true });
    window.addEventListener("touchend", end);
  }

  const tree = useMemo(
    () => (activeProject ? buildTree(activeProject.files) : []),
    [activeProject],
  );
  const staticAnalysis = useMemo(
    () => (activeProject ? analyzeProject(activeProject.files) : null),
    [activeProject],
  );
  const allDiagnostics = useMemo(
    () => Object.values(diagnosticsByPath).flat(),
    [diagnosticsByPath],
  );
  const totalErrors = useMemo(
    () =>
      allDiagnostics.filter((d) => d.severity === "error").length +
      (staticAnalysis?.findings.filter((f) => f.severity === "high").length ?? 0),
    [allDiagnostics, staticAnalysis],
  );
  const totalWarnings = useMemo(
    () =>
      allDiagnostics.filter((d) => d.severity === "warning").length +
      (staticAnalysis?.findings.filter((f) => f.severity !== "high").length ?? 0),
    [allDiagnostics, staticAnalysis],
  );

  const activeLang = getLanguageForPath(activeFile?.path);
  const activeCursor = (activeFile && cursors[activeFile.path]) || {
    lineNumber: 1,
    column: 1,
  };
  const isActiveMd = isMarkdownPath(activeFile?.path);
  const showingMdPreview = Boolean(
    isActiveMd && activeFile && mdPreviewPaths[activeFile.path] !== false,
  );
  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0];

  const handleDiagnosticsChange = useCallback(
    (path: string, markers: IdeDiagnosticMarker[]) => {
      setDiagnosticsByPath((prev) => ({ ...prev, [path]: markers }));
    },
    [],
  );

  const handleCursorChange = useCallback(
    (pos: CursorPosition) => {
      if (!activeFilePath) return;
      setCursors((prev) => ({ ...prev, [activeFilePath]: pos }));
    },
    [activeFilePath],
  );

  const paletteActions = useMemo<PaletteAction[]>(
    () => [
      {
        id: "toggle-sidebar",
        label: "View: Toggle Sidebar",
        shortcut: "Ctrl+B",
        category: "Action",
        run: () => setSidebarOpen((v) => !v),
      },
      {
        id: "toggle-terminal",
        label: "View: Toggle Terminal",
        shortcut: "Ctrl+`",
        category: "Action",
        run: () => {
          setBottomOpen((v) => !v);
          setBottomTab("terminal");
        },
      },
      {
        id: "toggle-preview",
        label: "View: Toggle Live Preview",
        category: "Action",
        run: () => setPreviewOpen((v) => !v),
      },
      {
        id: "toggle-split",
        label: "Editor: Toggle Split Editor",
        category: "Action",
        run: () => {
          setSplitEnabled((prev) => {
            if (!prev && !splitFilePath) {
              setSplitFilePath(openTabs.find((t) => t !== activeFilePath) ?? activeFilePath ?? null);
            }
            return !prev;
          });
        },
      },
      {
        id: "save",
        label: "File: Save Active File",
        shortcut: "Ctrl+S",
        category: "Action",
        run: () => {
          if (activeFile) saveFile(activeFile.path, activeDraft);
        },
      },
      {
        id: "new-project",
        label: "Orivelo IDE: New Project",
        category: "Action",
        run: () => setShowNewProject(true),
      },
      {
        id: "checkpoint",
        label: "Timeline: Save Checkpoint",
        category: "Action",
        run: () => handleSaveCheckpoint(""),
      },
      {
        id: "settings",
        label: "Preferences: Open Settings",
        shortcut: "Ctrl+,",
        category: "Action",
        run: () => setSettingsOpen(true),
      },
      {
        id: "fullscreen",
        label: "View: Toggle Fullscreen",
        category: "Action",
        run: () => setFullscreen((v) => !v),
      },
    ],
    [activeFile, activeDraft, activeFilePath, openTabs, splitFilePath, saveFile], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const previewFiles = useMemo(() => {
    if (!activeProject) return [];
    return activeProject.files.map((f) => ({
      ...f,
      content: drafts[f.path] ?? f.content,
    }));
  }, [activeProject, drafts]);

  return (
    <div className={`ide-workbench ${fullscreen ? "is-fullscreen" : ""}`}>
      {/* Top Command & Navigation Bar (matches Codespaces header) */}
      <header className="ide-titlebar">
        <div className="ide-title-left">
          <button
            type="button"
            className="ide-tiny-icon"
            aria-label="IDE menu"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Menu size={14} />
          </button>
          <button
            type="button"
            className="ide-tiny-icon ide-nav-arrow"
            aria-label="Navigate back"
            disabled={navIndex <= 0}
            onClick={() => {
              const target = navHistory[navIndex - 1];
              if (target && fileMap.has(target)) {
                setNavIndex((i) => i - 1);
                setActiveFilePath(target);
              }
            }}
          >
            <ArrowLeft size={12} />
          </button>
          <button
            type="button"
            className="ide-tiny-icon ide-nav-arrow"
            aria-label="Navigate forward"
            disabled={navIndex >= navHistory.length - 1}
            onClick={() => {
              const target = navHistory[navIndex + 1];
              if (target && fileMap.has(target)) {
                setNavIndex((i) => i + 1);
                setActiveFilePath(target);
              }
            }}
          >
            <ArrowRight size={12} />
          </button>
        </div>

        <button
          type="button"
          className="ide-command-center"
          onClick={() => setPaletteOpen(true)}
          title="Search files or run commands (Ctrl+Shift+P)"
        >
          <Search size={11} />
          <span>{activeProject ? `${activeProject.name} [Orivelo IDE]` : "Orivelo IDE"}</span>
        </button>

        <div className="ide-title-right">
          <button
            type="button"
            className={`ide-tiny-icon ${sidebarOpen ? "is-on" : ""}`}
            aria-label="Toggle Primary Side Bar"
            title="Toggle Side Bar (Ctrl+B)"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <PanelLeft size={13} />
          </button>
          <button
            type="button"
            className={`ide-tiny-icon ${bottomOpen ? "is-on" : ""}`}
            aria-label="Toggle Panel"
            title="Toggle Panel (Ctrl+`)"
            onClick={() => {
              setBottomOpen((v) => !v);
              setBottomMaximized(false);
            }}
          >
            <PanelBottom size={13} />
          </button>
          <button
            type="button"
            className={`ide-tiny-icon ${previewOpen ? "is-on" : ""}`}
            aria-label="Toggle Live Preview"
            title="Toggle Live Preview"
            onClick={() => setPreviewOpen((v) => !v)}
          >
            <Eye size={13} />
          </button>
          <button
            type="button"
            className="ide-tiny-icon"
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            onClick={() => setFullscreen((v) => !v)}
          >
            {fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
        </div>

        {menuOpen && (
          <div className="ide-dropdown-menu" onClick={() => setMenuOpen(false)}>
            <button type="button" onClick={() => setShowNewProject(true)}>
              <FolderPlus size={12} /> New Project
            </button>
            <label className="ide-dropdown-label">
              <Upload size={12} /> Import ZIP
              <input
                hidden
                type="file"
                accept=".zip"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleCloudTransfer(f);
                  e.target.value = "";
                }}
              />
            </label>
            {activeProject && (
              <button type="button" onClick={handleExportZip}>
                <Archive size={12} /> Export ZIP
              </button>
            )}
            <button type="button" onClick={() => void handleCloudTransfer("restore")}>
              <CloudDownload size={12} /> Restore Cloud
            </button>
            {activeProject && (
              <button type="button" onClick={() => void handleCloudTransfer("push")}>
                <Cloud size={12} /> Sync to Cloud
              </button>
            )}
            {projects.length > 1 && (
              <div className="ide-dropdown-divider">
                {projects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={p.id === activeProjectId ? "is-current" : ""}
                    onClick={() => {
                      setActiveProjectId(p.id);
                      restoreProjectView(p);
                    }}
                  >
                    <Code2 size={11} /> {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </header>

      {errorMessage && (
        <div className="ide-banner-err" role="alert">
          <AlertTriangle size={12} />
          <span>{errorMessage}</span>
          <button type="button" className="ide-tiny-icon" onClick={() => setErrorMessage("")}>
            <X size={11} />
          </button>
        </div>
      )}

      {showNewProject && (
        <div className="ide-newproj-strip">
          <input
            className="ide-flat-input"
            style={{ maxWidth: 200 }}
            placeholder="Project name…"
            value={newProjectName}
            autoFocus
            onChange={(e) => setNewProjectName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreateProject()}
          />
          <select
            className="ide-flat-input"
            style={{ maxWidth: 140 }}
            value={newProjectTemplate}
            onChange={(e) =>
              setNewProjectTemplate(e.target.value as DevProject["template"])
            }
          >
            <option value="web">Web (HTML/CSS/JS)</option>
            <option value="ts-api">TypeScript API</option>
            <option value="python">Python Starter</option>
            <option value="blank">Blank</option>
          </select>
          <button type="button" className="ide-flat-btn is-primary" onClick={handleCreateProject}>
            Create
          </button>
          <button type="button" className="ide-flat-btn" onClick={() => setShowNewProject(false)}>
            Cancel
          </button>
        </div>
      )}

      {/* Main Edge-to-Edge Workbench Body */}
      <div className="ide-grid-body" ref={shellBodyRef}>
        {/* Far-left Activity Bar */}
        <aside className="ide-actbar" aria-label="Activity Bar">
          <div className="ide-actbar-group">
            {(
              [
                ["explorer", "Explorer", Files],
                ["search", "Search", Search],
                ["problems", "Problems", ShieldAlert],
                ["history", "Timeline", GitCommitHorizontal],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = sidebarOpen && activity === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`ide-actbar-btn ${active ? "is-active" : ""}`}
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => {
                    if (active) {
                      setSidebarOpen(false);
                    } else {
                      setActivity(id);
                      setSidebarOpen(true);
                    }
                  }}
                >
                  <Icon size={16} strokeWidth={1.65} />
                  {id === "problems" && totalErrors + totalWarnings > 0 && (
                    <span className="ide-actbar-badge">{Math.min(99, totalErrors + totalWarnings)}</span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="ide-actbar-group">
            <button
              type="button"
              className="ide-actbar-btn"
              title="Account"
              aria-label="Account"
              onClick={() => setPaletteOpen(true)}
            >
              <User size={15} strokeWidth={1.6} />
            </button>
            <button
              type="button"
              className="ide-actbar-btn"
              title="Settings (Ctrl+,)"
              aria-label="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={15} strokeWidth={1.6} />
            </button>
          </div>
        </aside>

        {/* Persistent Explorer / Search / Problems / History Sidebar */}
        {sidebarOpen && activeProject && (
          <>
            <aside
              className="ide-left-sidebar"
              style={{ "--ide-side-pct": `${sidebarPct}%` } as CSSProperties}
              aria-label="Side Bar"
            >
              {activity === "explorer" && (
                <IdeExplorer
                  projectName={activeProject.name}
                  tree={tree}
                  activePath={activeFilePath}
                  activeContent={activeDraft}
                  checkpoints={activeProject.checkpoints}
                  unsavedPaths={unsavedPaths}
                  onOpenFile={(p) => openFile(p)}
                  onJumpLine={(line) => openFile(activeFilePath ?? "", line, 1)}
                  onCreateFile={handleCreateFile}
                  onCreateFolder={handleCreateFolder}
                  onRename={handleRename}
                  onDuplicate={handleDuplicate}
                  onDelete={handleDelete}
                  onDownloadFile={handleDownloadFile}
                  onUploadFiles={(list) => void handleUploadFiles(list)}
                  onRefresh={() => {
                    const next = loadProjects(storageKey);
                    setProjects(next);
                    baselineRef.current = localStorage.getItem(storageKey);
                    setStatusMessage("Explorer refreshed");
                  }}
                  onRestoreCheckpoint={handleRestoreCheckpoint}
                />
              )}
              {activity === "search" && (
                <IdeSearch
                  files={activeProject.files.map((f) => ({
                    ...f,
                    content: drafts[f.path] ?? f.content,
                  }))}
                  onSelectMatch={(p, line, col) => openFile(p, line, col)}
                  onReplaceAll={handleReplaceAll}
                />
              )}
              {activity === "problems" && (
                <div className="ide-explorer-pane">
                  <div className="ide-pane-titlebar">
                    <span>Problems ({totalErrors + totalWarnings})</span>
                  </div>
                  <IdeProblemsPanel
                    diagnostics={allDiagnostics}
                    staticFindings={staticAnalysis?.findings ?? []}
                    onJump={(p, line, col) => openFile(p, line, col)}
                  />
                </div>
              )}
              {activity === "history" && (
                <IdeHistorySidebar
                  project={activeProject}
                  activeFile={activeFile}
                  draftContent={activeDraft}
                  onSaveCheckpoint={handleSaveCheckpoint}
                  onRestoreCheckpoint={handleRestoreCheckpoint}
                />
              )}
            </aside>

            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              className="ide-drag-v"
              onMouseDown={(e) => {
                e.preventDefault();
                startSidebarDrag(e.clientX);
              }}
              onTouchStart={(e) => {
                if (e.touches[0]) startSidebarDrag(e.touches[0].clientX);
              }}
            />
          </>
        )}

        {/* Right Editor + Bottom Terminal Column */}
        <div className="ide-right-col" ref={centerColRef}>
          {!activeProject ? (
            <div className="ide-watermark">
              <div className="ide-watermark-mark">
                <OriveloLogo size={56} />
              </div>
              <div className="ide-watermark-shortcuts">
                <button type="button" onClick={() => setShowNewProject(true)}>
                  <span>Create New Project</span>
                  <kbd>Enter</kbd>
                </button>
                <button type="button" onClick={() => void handleCloudTransfer("restore")}>
                  <span>Restore Cloud Project</span>
                  <kbd>Sync</kbd>
                </button>
                <button type="button" onClick={() => setSettingsOpen(true)}>
                  <span>Open Settings</span>
                  <kbd>Ctrl + ,</kbd>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Upper Editor Area */}
              {!bottomMaximized && (
                <div
                  className="ide-editor-region"
                  style={
                    bottomOpen
                      ? { flex: `1 1 ${100 - bottomPct}%` }
                      : { flex: "1 1 100%" }
                  }
                >
                  {/* Tabs Bar (shown when tabs open) */}
                  {openTabs.length > 0 && (
                    <div className="ide-tabs-strip">
                      <div className="ide-tabs-scroll" role="tablist">
                        {openTabs.map((path) => {
                          if (!fileMap.has(path)) return null;
                          const isActive = path === activeFilePath;
                          const isDirty = unsavedPaths.has(path);
                          const isPrev = isMarkdownPath(path) && mdPreviewPaths[path] !== false;
                          const name = path.split("/").pop() ?? path;
                          return (
                            <div
                              key={path}
                              className={`ide-ed-tab ${isActive ? "is-active" : ""}`}
                              role="tab"
                              aria-selected={isActive}
                            >
                              <button
                                type="button"
                                className="ide-ed-tab-btn"
                                onClick={() => setActiveFilePath(path)}
                                title={path}
                              >
                                <span>{isPrev ? `[Preview] ${name}` : name}</span>
                                {isDirty && <span className="ide-dirty-indicator" />}
                              </button>
                              <button
                                type="button"
                                className="ide-ed-tab-x"
                                aria-label={`Close ${path}`}
                                onClick={() => closeTab(path)}
                              >
                                <X size={11} />
                              </button>
                            </div>
                          );
                        })}
                      </div>

                      <div className="ide-tabs-actions">
                        {isActiveMd && activeFile && (
                          <button
                            type="button"
                            className={`ide-tiny-icon ${showingMdPreview ? "is-on" : ""}`}
                            title={showingMdPreview ? "Show Markdown source" : "Open Markdown preview"}
                            aria-label="Toggle Markdown preview"
                            onClick={() =>
                              setMdPreviewPaths((prev) => ({
                                ...prev,
                                [activeFile.path]: prev[activeFile.path] === false,
                              }))
                            }
                          >
                            <BookOpen size={12} />
                          </button>
                        )}
                        {activeFile && unsavedPaths.has(activeFile.path) && (
                          <button
                            type="button"
                            className="ide-tiny-icon is-on"
                            title="Save (Ctrl+S)"
                            onClick={() => saveFile(activeFile.path, activeDraft)}
                          >
                            <Save size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          className={`ide-tiny-icon ${splitEnabled ? "is-on" : ""}`}
                          title="Split editor"
                          onClick={() => {
                            setSplitEnabled((prev) => {
                              if (!prev && !splitFilePath) {
                                setSplitFilePath(
                                  openTabs.find((t) => t !== activeFilePath) ?? activeFilePath ?? null,
                                );
                              }
                              return !prev;
                            });
                          }}
                        >
                          <Columns2 size={12} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Editor / Markdown Preview / Live Preview / Watermark */}
                  <div className={`ide-editor-canvas ${previewOpen ? "has-live" : ""}`}>
                    <div className={`ide-ed-split ${splitEnabled ? "is-split" : ""}`}>
                      <div className="ide-ed-pane">
                        {!activeFile ? (
                          <div className="ide-watermark">
                            <div className="ide-watermark-mark">
                              <OriveloLogo size={64} />
                            </div>
                            <div className="ide-watermark-shortcuts">
                              <button type="button" onClick={() => setPaletteOpen(true)}>
                                <span>Open File</span>
                                <kbd>Ctrl + P</kbd>
                              </button>
                              <button type="button" onClick={() => setPaletteOpen(true)}>
                                <span>Show All Commands</span>
                                <kbd>Ctrl + Shift + P</kbd>
                              </button>
                              <button type="button" onClick={() => setSettingsOpen(true)}>
                                <span>Open Settings</span>
                                <kbd>Ctrl + ,</kbd>
                              </button>
                            </div>
                          </div>
                        ) : showingMdPreview ? (
                          <IdeMarkdownPreview content={activeDraft} />
                        ) : (
                          <IdeMonacoEditor
                            projectId={activeProject.id}
                            path={activeFile.path}
                            value={activeDraft}
                            settings={settings}
                            initialCursor={cursors[activeFile.path] ?? null}
                            revealPosition={revealRequest}
                            onChange={(val) => handleDraftChange(activeFile.path, val)}
                            onSave={() => saveFile(activeFile.path, activeDraft)}
                            onCursorChange={handleCursorChange}
                            onDiagnosticsChange={handleDiagnosticsChange}
                            onOpenCommandPalette={() => setPaletteOpen(true)}
                            onEditorReady={(api) => {
                              editorHandleRef.current = api;
                            }}
                          />
                        )}
                      </div>

                      {splitEnabled && (
                        <div className="ide-ed-pane ide-ed-pane-2">
                          {splitFile ? (
                            <IdeMonacoEditor
                              projectId={activeProject.id}
                              path={splitFile.path}
                              value={splitDraft}
                              settings={settings}
                              onChange={(val) => handleDraftChange(splitFile.path, val)}
                              onSave={() => saveFile(splitFile.path, splitDraft)}
                            />
                          ) : (
                            <div className="ide-loading">Select a file to split</div>
                          )}
                        </div>
                      )}
                    </div>

                    {previewOpen && (
                      <div className="ide-live-preview">
                        <SitePreview key={activeProject.id} files={previewFiles} />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Bottom Integrated Panel (exact Codespaces layout) */}
              {bottomOpen && (
                <>
                  {!bottomMaximized && (
                    <div
                      role="separator"
                      aria-orientation="horizontal"
                      aria-label="Resize terminal panel"
                      className="ide-drag-h"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        startBottomDrag(e.clientY);
                      }}
                      onTouchStart={(e) => {
                        if (e.touches[0]) startBottomDrag(e.touches[0].clientY);
                      }}
                    />
                  )}
                  <section
                    className="ide-bottom-region"
                    style={
                      bottomMaximized
                        ? { flex: "1 1 100%" }
                        : { height: `${bottomPct}%` }
                    }
                    aria-label="Panel"
                  >
                    <div className="ide-panel-header">
                      <div className="ide-panel-tabs" role="tablist">
                        {(
                          [
                            ["problems", "Problems"],
                            ["output", "Output"],
                            ["debug", "Debug Console"],
                            ["terminal", "Terminal"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            role="tab"
                            aria-selected={bottomTab === id}
                            className={`ide-panel-tab ${bottomTab === id ? "is-active" : ""}`}
                            onClick={() => setBottomTab(id)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="ide-panel-tools">
                        {bottomTab === "terminal" && (
                          <>
                            <select
                              className="ide-session-select"
                              aria-label="Terminal session"
                              value={activeSessionId}
                              onChange={(e) => setActiveSessionId(e.target.value)}
                            >
                              {sessions.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="ide-tiny-icon"
                              title="New terminal session"
                              aria-label="New terminal"
                              onClick={() => {
                                const nextNum = sessions.length + 1;
                                const id = `bash-${nextNum}`;
                                setSessions((prev) => [
                                  ...prev,
                                  { id, label: `bash ${nextNum}`, kind: "bash" },
                                ]);
                                setActiveSessionId(id);
                              }}
                            >
                              <Plus size={12} />
                            </button>
                            <button
                              type="button"
                              className="ide-tiny-icon"
                              title="Clear terminal"
                              aria-label="Clear terminal"
                              onClick={() => setClearNonce((n) => n + 1)}
                            >
                              <Trash2 size={11} />
                            </button>
                            <button
                              type="button"
                              className="ide-tiny-icon"
                              title="Terminate running command"
                              aria-label="Terminate command"
                              onClick={() => setCancelNonce((n) => n + 1)}
                            >
                              <Square size={10} />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="ide-tiny-icon"
                          title={bottomMaximized ? "Restore panel size" : "Maximize panel"}
                          aria-label={bottomMaximized ? "Restore panel" : "Maximize panel"}
                          onClick={() => setBottomMaximized((v) => !v)}
                        >
                          {bottomMaximized ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                        </button>
                        <button
                          type="button"
                          className="ide-tiny-icon"
                          title="Close panel"
                          aria-label="Close panel"
                          onClick={() => {
                            setBottomOpen(false);
                            setBottomMaximized(false);
                          }}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>

                    <div className="ide-panel-body">
                      {bottomTab === "problems" && (
                        <IdeProblemsPanel
                          diagnostics={allDiagnostics}
                          staticFindings={staticAnalysis?.findings ?? []}
                          onJump={(p, line, col) => openFile(p, line, col)}
                        />
                      )}
                      {bottomTab === "output" && <IdeOutputPanel events={events} />}
                      {bottomTab === "debug" && (
                        <div className="ide-debug-empty">
                          Interactive step-through debugging is not available in browser-local mode. Use the Terminal (QuickJS) tab to run scripts and inspect output.
                        </div>
                      )}
                      {bottomTab === "terminal" && activeSession && (
                        <IdeTerminal
                          userId={userId}
                          project={activeProject}
                          activeFile={activeFile}
                          memory={memory}
                          session={activeSession}
                          clearNonce={clearNonce}
                          cancelNonce={cancelNonce}
                          onUpdateProject={(next) =>
                            persistProjects(
                              projects.map((p) => (p.id === activeProject.id ? next : p)),
                            )
                          }
                          onImportLinuxFiles={(expected, files) => {
                            const latest = projectsRef.current.find(p => p.id === expected.id);
                            if (latest !== expected || linuxPullDirtyRef.current || activeProjectIdRef.current !== expected.id) return false;
                            const kept = new Set(files.map(f => f.path));
                            if (!persistProjects(projectsRef.current.map(p => p === latest ? { ...p, files, updatedAt: Date.now() } : p))) return false;
                            setOpenTabs(prev => prev.filter(path => kept.has(path)));
                            setActiveFilePath(prev => prev && kept.has(prev) ? prev : files[0]?.path ?? null);
                            setSplitFilePath(prev => prev && kept.has(prev) ? prev : null);
                            return true;
                          }}
                          onRuntimeChange={setRuntimeSnapshot}
                        />
                      )}
                    </div>
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Thin 22px Status Bar (exact Codespaces bottom strip) */}
      <footer className="ide-footbar" role="status">
        <div className="ide-foot-left">
          <span className="ide-foot-badge">Orivelo IDE</span>
          <button
            type="button"
            className="ide-foot-item"
            onClick={() => {
              setBottomOpen(true);
              setBottomTab("problems");
            }}
          >
            <XCircle size={10} /> {totalErrors} <AlertTriangle size={10} /> {totalWarnings}
          </button>
          <button
            type="button"
            className="ide-foot-item"
            onClick={() => {
              setBottomOpen(true);
              setBottomTab("terminal");
            }}
            title={runtimeSnapshot?.detail}
          >
            <Radio size={10} style={{ color: runtimeSnapshot?.status === "connected" ? "#3fb950" : "#8b949e" }} />
            <span className="ide-foot-hide-sm">{runtimeSnapshot?.label ?? "Runtime idle"}</span>
          </button>
          {statusMessage && <span className="ide-foot-msg ide-foot-hide-sm">{statusMessage}</span>}
        </div>
        <div className="ide-foot-right">
          {activeFile && (
            <>
              <span className="ide-foot-item ide-foot-hide-sm">
                Ln {activeCursor.lineNumber}, Col {activeCursor.column}
              </span>
              <span className="ide-foot-item">UTF-8</span>
              <span className="ide-foot-item ide-foot-hide-sm">{activeLang.label}</span>
            </>
          )}
          <button
            type="button"
            className="ide-foot-item"
            onClick={() => setSettingsOpen(true)}
          >
            {settings.autoSave ? "Auto Save" : "Manual"}
          </button>
        </div>
      </footer>

      <IdeCommandPalette
        open={paletteOpen}
        actions={paletteActions}
        filePaths={activeProject?.files.map((f) => f.path) ?? []}
        onOpenFile={(p) => openFile(p)}
        onClose={() => setPaletteOpen(false)}
      />

      {settingsOpen && (
        <IdeSettingsModal
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
