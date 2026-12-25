"use client";

import { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FilePlus,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Info,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
} from "lucide-react";
import type { Checkpoint, TreeNode } from "@/lib/dev-workspace";
import { extractOutline } from "@/lib/ide/outline";

function FileTypeIcon({ name }: { name: string }) {
  const lower = name.toLowerCase();
  const ext = lower.split(".").pop() ?? "";
  if (lower.startsWith(".env") || lower.endsWith(".properties") || lower === ".gitignore") {
    return <Settings size={12} style={{ color: "#8b949e", flex: "none" }} />;
  }
  if (ext === "md" || ext === "mdx") {
    return <Info size={12} style={{ color: "#58a6ff", flex: "none" }} />;
  }
  if (ext === "json" || ext === "jsonc") {
    return <FileJson size={12} style={{ color: "#e3b341", flex: "none" }} />;
  }
  if (ext === "csv") {
    return <FileSpreadsheet size={12} style={{ color: "#3fb950", flex: "none" }} />;
  }
  if (["ts", "tsx", "mts", "cts"].includes(ext)) {
    return <FileCode2 size={12} style={{ color: "#58a6ff", flex: "none" }} />;
  }
  if (["js", "jsx", "mjs", "cjs"].includes(ext)) {
    return <FileCode2 size={12} style={{ color: "#e3b341", flex: "none" }} />;
  }
  if (ext === "py") {
    return <FileCode2 size={12} style={{ color: "#79c0ff", flex: "none" }} />;
  }
  if (ext === "html" || ext === "htm" || ext === "xml" || ext === "svg") {
    return <FileCode2 size={12} style={{ color: "#f78166", flex: "none" }} />;
  }
  if (ext === "css" || ext === "scss" || ext === "less") {
    return <FileCode2 size={12} style={{ color: "#d2a8ff", flex: "none" }} />;
  }
  if (ext === "yml" || ext === "yaml" || ext === "toml") {
    return <FileText size={12} style={{ color: "#a5d6ff", flex: "none" }} />;
  }
  return <FileText size={12} style={{ color: "#8b949e", flex: "none" }} />;
}

interface FlatTreeRow {
  node: TreeNode;
  depth: number;
  isOpen: boolean;
}

const MAX_RENDERED_ROWS = 500;

interface ContextMenuState {
  path: string;
  isFolder: boolean;
  x: number;
  y: number;
}

export function IdeExplorer({
  projectName,
  tree,
  activePath,
  activeContent,
  checkpoints,
  unsavedPaths,
  onOpenFile,
  onJumpLine,
  onCreateFile,
  onCreateFolder,
  onRename,
  onDuplicate,
  onDelete,
  onDownloadFile,
  onUploadFiles,
  onRefresh,
  onRestoreCheckpoint,
}: {
  projectName: string;
  tree: TreeNode[];
  activePath: string | null;
  activeContent: string;
  checkpoints: Checkpoint[];
  unsavedPaths: Set<string>;
  onOpenFile: (path: string) => void;
  onJumpLine: (line: number) => void;
  onCreateFile: (path: string) => boolean;
  onCreateFolder: (folderPath: string) => boolean;
  onRename: (path: string, isFolder: boolean) => void;
  onDuplicate: (path: string) => void;
  onDelete: (path: string, isFolder: boolean) => void;
  onDownloadFile: (path: string) => void;
  onUploadFiles: (files: FileList) => void;
  onRefresh: () => void;
  onRestoreCheckpoint: (checkpointId: string) => void;
}) {
  const [rootExpanded, setRootExpanded] = useState(true);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState<"file" | "folder" | null>(null);
  const [newPath, setNewPath] = useState("");
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const rows = useMemo<FlatTreeRow[]>(() => {
    const out: FlatTreeRow[] = [];
    const visit = (nodes: TreeNode[], depth: number) => {
      for (const node of nodes) {
        if (out.length >= MAX_RENDERED_ROWS) return;
        if (node.kind === "folder") {
          const isOpen = Boolean(collapsed[node.path] === false);
          out.push({ node, depth, isOpen });
          if (isOpen && node.children) {
            visit(node.children, depth + 1);
          }
        } else {
          out.push({ node, depth, isOpen: false });
        }
      }
    };
    visit(tree, 0);
    return out;
  }, [tree, collapsed]);

  const outlineSymbols = useMemo(
    () => (outlineOpen ? extractOutline(activePath, activeContent) : []),
    [outlineOpen, activePath, activeContent],
  );

  function submitCreate() {
    const val = newPath.trim();
    if (!val) return;
    const ok = creating === "folder" ? onCreateFolder(val) : onCreateFile(val);
    if (ok) {
      setNewPath("");
      setCreating(null);
      setRootExpanded(true);
    }
  }

  function openContext(path: string, isFolder: boolean, clientX: number, clientY: number) {
    const x = Math.min(clientX, (typeof window !== "undefined" ? window.innerWidth : 400) - 168);
    const y = Math.min(clientY, (typeof window !== "undefined" ? window.innerHeight : 700) - 190);
    setCtxMenu({ path, isFolder, x: Math.max(8, x), y: Math.max(8, y) });
  }

  return (
    <div
      className="ide-explorer-pane"
      onClick={() => ctxMenu && setCtxMenu(null)}
    >
      <div className="ide-pane-titlebar">
        <span>Explorer</span>
        <button
          type="button"
          className="ide-tiny-icon"
          title="Collapse all folders"
          aria-label="Collapse all folders"
          onClick={() => setCollapsed({})}
        >
          <MoreHorizontal size={13} />
        </button>
      </div>

      {/* Main Project Accordion */}
      <div className="ide-section-head">
        <button
          type="button"
          className="ide-section-toggle"
          onClick={() => setRootExpanded((v) => !v)}
          aria-expanded={rootExpanded}
        >
          {rootExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className="ide-section-name">{projectName}</span>
        </button>
        <div className="ide-section-tools">
          <button
            type="button"
            className="ide-tiny-icon"
            title="New file"
            aria-label="New file"
            onClick={() => {
              setRootExpanded(true);
              setCreating((c) => (c === "file" ? null : "file"));
              setNewPath("");
            }}
          >
            <FilePlus size={12} />
          </button>
          <button
            type="button"
            className="ide-tiny-icon"
            title="New folder"
            aria-label="New folder"
            onClick={() => {
              setRootExpanded(true);
              setCreating((c) => (c === "folder" ? null : "folder"));
              setNewPath("");
            }}
          >
            <FolderPlus size={12} />
          </button>
          <button
            type="button"
            className="ide-tiny-icon"
            title="Refresh explorer"
            aria-label="Refresh explorer"
            onClick={onRefresh}
          >
            <RefreshCw size={11} />
          </button>
          <label className="ide-tiny-icon" title="Upload files" aria-label="Upload files">
            <Upload size={11} />
            <input
              hidden
              type="file"
              multiple
              onChange={(e) => {
                if (e.target.files?.length) onUploadFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {creating && (
        <div className="ide-inline-create">
          <input
            className="ide-flat-input"
            placeholder={creating === "folder" ? "folder/name" : "path/file.ts"}
            value={newPath}
            autoFocus
            onChange={(e) => setNewPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitCreate();
              if (e.key === "Escape") setCreating(null);
            }}
          />
        </div>
      )}

      {rootExpanded && (
        <div className="ide-tree-list" role="tree" aria-label="Project files">
          {rows.length === 0 ? (
            <div className="ide-tree-empty">Empty workspace</div>
          ) : (
            rows.map(({ node, depth, isOpen }) => {
              const isFolder = node.kind === "folder";
              const active = !isFolder && activePath === node.path;
              const dirty = !isFolder && unsavedPaths.has(node.path);

              return (
                <div
                  key={`${node.kind}:${node.path}`}
                  className={`ide-tree-item ${active ? "is-selected" : ""}`}
                  style={{ paddingLeft: 6 + depth * 10 }}
                  role="treeitem"
                  aria-selected={active}
                  aria-expanded={isFolder ? isOpen : undefined}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openContext(node.path, isFolder, e.clientX, e.clientY);
                  }}
                  onTouchStart={(e) => {
                    const touch = e.touches[0];
                    if (!touch) return;
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                    longPressTimerRef.current = setTimeout(() => {
                      openContext(node.path, isFolder, touch.clientX, touch.clientY);
                    }, 520);
                  }}
                  onTouchEnd={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                  onTouchMove={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                  }}
                >
                  <button
                    type="button"
                    className="ide-tree-click"
                    title={node.path}
                    onClick={() => {
                      if (isFolder) {
                        setCollapsed((prev) => ({
                          ...prev,
                          [node.path]: isOpen,
                        }));
                      } else {
                        onOpenFile(node.path);
                      }
                    }}
                  >
                    {isFolder ? (
                      <>
                        {isOpen ? (
                          <ChevronDown size={11} className="ide-tree-chev" />
                        ) : (
                          <ChevronRight size={11} className="ide-tree-chev" />
                        )}
                        {isOpen ? (
                          <FolderOpen size={12} style={{ color: "#8b949e", flex: "none" }} />
                        ) : (
                          <Folder size={12} style={{ color: "#8b949e", flex: "none" }} />
                        )}
                      </>
                    ) : (
                      <>
                        <span style={{ width: 11, flex: "none" }} />
                        <FileTypeIcon name={node.name} />
                      </>
                    )}
                    <span className="ide-tree-label">{node.name}</span>
                    {dirty && <span className="ide-dirty-indicator" />}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Spacer pushes Outline & Timeline to bottom just like VS Code / Codespaces */}
      {!rootExpanded && <div style={{ flex: 1 }} />}

      {/* Outline Accordion */}
      <div className="ide-bottom-accordion">
        <button
          type="button"
          className="ide-accordion-head"
          onClick={() => setOutlineOpen((v) => !v)}
          aria-expanded={outlineOpen}
        >
          {outlineOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <span>Outline</span>
        </button>
        {outlineOpen && (
          <div className="ide-accordion-body">
            {outlineSymbols.length === 0 ? (
              <div className="ide-accordion-empty">
                {activePath ? "No symbols found" : "No active file"}
              </div>
            ) : (
              outlineSymbols.map((sym, i) => (
                <button
                  key={`${sym.name}:${sym.line}:${i}`}
                  type="button"
                  className="ide-outline-row"
                  style={{ paddingLeft: 12 + sym.depth * 10 }}
                  onClick={() => onJumpLine(sym.line)}
                >
                  <span className="ide-outline-kind">{sym.kind.slice(0, 1).toUpperCase()}</span>
                  <span className="ide-tree-label">{sym.name}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Timeline Accordion */}
      <div className="ide-bottom-accordion">
        <button
          type="button"
          className="ide-accordion-head"
          onClick={() => setTimelineOpen((v) => !v)}
          aria-expanded={timelineOpen}
        >
          {timelineOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          <span>Timeline</span>
        </button>
        {timelineOpen && (
          <div className="ide-accordion-body">
            {checkpoints.length === 0 ? (
              <div className="ide-accordion-empty">No checkpoints saved</div>
            ) : (
              checkpoints
                .slice()
                .reverse()
                .slice(0, 12)
                .map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    className="ide-outline-row"
                    onClick={() => onRestoreCheckpoint(cp.id)}
                    title={`Restore ${cp.label}`}
                  >
                    <span className="ide-tree-label">{cp.label}</span>
                  </button>
                ))
            )}
          </div>
        )}
      </div>

      {/* Context Menu (Right-click or Touch Long-press) */}
      {ctxMenu && (
        <div
          className="ide-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="ide-ctx-item"
            onClick={() => {
              onRename(ctxMenu.path, ctxMenu.isFolder);
              setCtxMenu(null);
            }}
          >
            <Pencil size={12} /> Rename / Move
          </button>
          {!ctxMenu.isFolder && (
            <>
              <button
                type="button"
                className="ide-ctx-item"
                onClick={() => {
                  onDuplicate(ctxMenu.path);
                  setCtxMenu(null);
                }}
              >
                <Copy size={12} /> Duplicate
              </button>
              <button
                type="button"
                className="ide-ctx-item"
                onClick={() => {
                  onDownloadFile(ctxMenu.path);
                  setCtxMenu(null);
                }}
              >
                <Download size={12} /> Download
              </button>
            </>
          )}
          <button
            type="button"
            className="ide-ctx-item is-danger"
            onClick={() => {
              onDelete(ctxMenu.path, ctxMenu.isFolder);
              setCtxMenu(null);
            }}
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>
      )}
    </div>
  );
}
