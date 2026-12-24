import { useState, useEffect, useRef, memo } from "react";
import {
  PanelLeftOpen,
  PanelLeftClose,
  SquarePen,
  Folder,
  FolderOpen,
  Search,
  ListFilter,
  Pin,
  Pencil,
  Trash2,
  Code2,
  Check,
  X,
  Settings,
  User,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import {
  togglePin,
  type Conversation,
  type Mode,
  type View,
  type OriveloState,
  type Update,
} from "@/lib/workspace";

export const names: Record<View, string> = {
  assistant: "Assistant",
  agent: "Agent",
  studio: "Code Studio",
  team: "Dev Team",
  lab: "Intelligence Lab",
  operations: "Automations",
  skills: "Skills",
  settings: "Settings",
  profile: "Profile",
};

type Props = {
  mobile: boolean;
  view: View;
  mode: Mode;
  currentId: string | null;
  state: OriveloState;
  update: Update;
  navigate: (v: View, fresh?: boolean) => void;
  onModeChange: (mode: Mode) => void;
  choose: (c: Conversation) => void;
  remove: (id: string) => void;
};

type FilterMode = "all" | "assistant" | "agent";

export const Sidebar = memo(function Sidebar({
  mobile,
  view,
  mode,
  currentId,
  state,
  update,
  navigate,
  choose,
  remove,
}: Props) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [collapsed, setCollapsed] = useState(false);
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCollapsed(false);
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function cycleFilter() {
    setFilterMode((prev) =>
      prev === "all" ? "assistant" : prev === "assistant" ? "agent" : "all",
    );
  }

  function startRename(c: Conversation) {
    setConfirmDeleteId(null);
    setEditingId(c.id);
    setEditingTitle(c.title);
  }

  function commitRename(id: string) {
    const trimmed = editingTitle.trim();
    const previous = state.conversations.find((c) => c.id === id)?.title;
    if (trimmed && trimmed !== previous) {
      update((s) =>
        s.conversations.find((c) => c.id === id)?.title !== previous
          ? s
          : {
              ...s,
              conversations: s.conversations.map((c) =>
                c.id === id ? { ...c, title: trimmed } : c,
              ),
            },
      );
    }
    setEditingId(null);
  }

  function pin(id: string) {
    update((s) => togglePin(s, id));
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = state.conversations
    .filter((c) => filterMode === "all" || c.mode === filterMode)
    .filter(
      (c) =>
        !normalizedQuery ||
        c.title.toLowerCase().includes(normalizedQuery) ||
        c.messages.some((m) =>
          m.content.toLowerCase().includes(normalizedQuery),
        ),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const pinned = filtered.filter((c) => c.pinned);
  const projects = Array.from(
    new Set(
      filtered
        .map((c) => c.project)
        .filter((p): p is string => !!p && p.trim().length > 0),
    ),
  );
  const recents = filtered.filter((c) => !c.pinned && !c.project);

  function renderRow(c: Conversation) {
    const active = currentId === c.id;
    const isEditing = editingId === c.id;
    const isConfirmingDelete = confirmDeleteId === c.id;

    if (isEditing) {
      return (
        <form
          key={c.id}
          className="thread-row thread-edit-row"
          onSubmit={(e) => {
            e.preventDefault();
            commitRename(c.id);
          }}
        >
          <input
            className="field side-search-input"
            aria-label="Edit conversation title"
            value={editingTitle}
            maxLength={120}
            autoFocus
            onChange={(e) => setEditingTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditingId(null);
            }}
          />
          <button
            type="submit"
            className="iconbtn thread-action-btn"
            aria-label="Save title"
            title="Save"
          >
            <Check size={13} />
          </button>
          <button
            type="button"
            className="iconbtn thread-action-btn"
            aria-label="Cancel rename"
            title="Cancel"
            onClick={() => setEditingId(null)}
          >
            <X size={13} />
          </button>
        </form>
      );
    }

    if (isConfirmingDelete) {
      return (
        <div className="thread-row thread-confirm-row" key={c.id}>
          <span className="thread-title" style={{ fontSize: 12, color: "var(--danger)" }}>
            Delete thread?
          </span>
          <div style={{ display: "flex", gap: 2, marginLeft: "auto" }}>
            <button
              type="button"
              className="iconbtn thread-action-btn"
              style={{ color: "var(--danger)" }}
              aria-label={`Confirm delete ${c.title}`}
              title="Confirm delete"
              onClick={() => {
                setConfirmDeleteId(null);
                remove(c.id);
              }}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className="iconbtn thread-action-btn"
              aria-label="Cancel delete"
              title="Cancel"
              onClick={() => setConfirmDeleteId(null)}
            >
              <X size={13} />
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className={`thread-row ${active ? "is-active" : ""}`} key={c.id}>
        <button
          type="button"
          className={`thread-item ${active ? "active" : ""}`}
          onClick={() => choose(c)}
          title={c.title}
        >
          {active && <span className="thread-dot" aria-hidden="true" />}
          <span className="thread-title">{c.title}</span>
        </button>
        <div className="thread-actions">
          <button
            type="button"
            className={`iconbtn thread-action-btn ${c.pinned ? "pinned" : ""}`}
            aria-label={c.pinned ? `Unpin ${c.title}` : `Pin ${c.title}`}
            title={c.pinned ? "Unpin" : "Pin"}
            onClick={() => pin(c.id)}
          >
            <Pin size={12} />
          </button>
          <button
            type="button"
            className="iconbtn thread-action-btn"
            aria-label={`Rename ${c.title}`}
            title="Rename"
            onClick={() => startRename(c)}
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            className="iconbtn thread-action-btn"
            aria-label={`Delete ${c.title}`}
            title="Delete"
            onClick={() => setConfirmDeleteId(c.id)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <aside
      className={`sidebar ${collapsed ? "collapsed" : ""} ${mobile ? "mobile-open" : ""}`}
      aria-label="Conversation history"
    >
      <div className="side-head">
        {!collapsed && (
          <div className="side-brand">
            <span className="side-mode-title">{BRAND.name}</span>
          </div>
        )}
        <div className="side-head-actions">
          {!collapsed && (
            <>
              <button
                type="button"
                className={`iconbtn side-mini-btn ${filterMode !== "all" ? "active-icon" : ""}`}
                aria-label={`Filter threads (${filterMode})`}
                title={`Filter: ${filterMode}`}
                onClick={cycleFilter}
              >
                <ListFilter size={14} />
              </button>
              <button
                type="button"
                className={`iconbtn side-mini-btn ${searchOpen ? "active-icon" : ""}`}
                aria-label="Search threads"
                title="Search (Ctrl+K)"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (!searchOpen) {
                    requestAnimationFrame(() => searchInputRef.current?.focus());
                  }
                }}
              >
                <Search size={14} />
              </button>
            </>
          )}
          <button
            type="button"
            className="iconbtn side-mini-btn"
            aria-label="Toggle sidebar"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? (
              <PanelLeftOpen size={15} />
            ) : (
              <PanelLeftClose size={15} />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="side-primary-nav">
            <button
              type="button"
              aria-label="New chat"
              className={`side-link ${!currentId && (view === "assistant" || view === "agent") ? "active-soft" : ""}`}
              onClick={() => navigate(mode, true)}
              title="New chat"
            >
              <SquarePen size={14} />
              <span>New {mode === "agent" ? "agent task" : "chat"}</span>
            </button>
            <button
              type="button"
              className={`side-link ${view === "studio" ? "active-soft" : ""}`}
              onClick={() => navigate("studio")}
              title="Open Code Studio"
            >
              <Code2 size={14} />
              <span>Code Studio</span>
            </button>
          </div>

          {searchOpen && (
            <div className="side-search-wrap">
              <input
                ref={searchInputRef}
                className="field side-search-input"
                aria-label="Search conversations"
                placeholder="Search threads… (Ctrl+K)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setQuery("");
                    setSearchOpen(false);
                  }
                }}
                autoFocus
              />
            </div>
          )}

          {filterMode !== "all" && (
            <div className="side-filter-note">
              <span>Showing {filterMode}</span>
              <button
                type="button"
                className="side-filter-clear"
                onClick={() => setFilterMode("all")}
              >
                Clear
              </button>
            </div>
          )}

          <div className="side-scroll">
            {pinned.length > 0 && (
              <div className="thread-group">
                <div className="side-section">Pinned</div>
                <div className="thread-list">{pinned.map(renderRow)}</div>
              </div>
            )}

            {projects.length > 0 && (
              <div className="thread-group">
                <div className="side-section">Projects</div>
                {projects.map((project) => {
                  const isOpen = openProjects[project] ?? true;
                  const items = filtered.filter((c) => c.project === project);
                  return (
                    <div key={project}>
                      <button
                        type="button"
                        className="thread-group-btn"
                        onClick={() =>
                          setOpenProjects((prev) => ({
                            ...prev,
                            [project]: !isOpen,
                          }))
                        }
                        aria-expanded={isOpen}
                      >
                        {isOpen ? (
                          <FolderOpen size={13} className="thread-folder-icon" />
                        ) : (
                          <Folder size={13} className="thread-folder-icon" />
                        )}
                        <span>{project}</span>
                        <span className="thread-group-count">
                          {items.length}
                        </span>
                      </button>
                      {isOpen && (
                        <div className="thread-group-items">
                          {items.map(renderRow)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="thread-group">
              <div className="side-section">Recents</div>
              <div className="thread-list">
                {recents.length > 0 ? (
                  recents.map(renderRow)
                ) : (
                  <p className="thread-empty">
                    {normalizedQuery || filterMode !== "all"
                      ? "No matching conversations"
                      : "Conversations appear here."}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="side-bottom-nav">
            <button
              type="button"
              className={`side-link ${view === "settings" ? "active-soft" : ""}`}
              onClick={() => navigate("settings")}
            >
              <Settings size={14} />
              <span>Settings</span>
            </button>
            <button
              type="button"
              className={`side-link ${view === "profile" ? "active-soft" : ""}`}
              onClick={() => navigate("profile")}
            >
              <User size={14} />
              <span className="thread-title">{state.name || "Profile"}</span>
            </button>
          </div>
        </>
      )}
    </aside>
  );
});
