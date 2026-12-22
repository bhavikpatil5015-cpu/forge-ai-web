import { useState, memo } from "react";
import {
  PanelLeftOpen,
  PanelLeftClose,
  SquarePen,
  Folder,
  FolderOpen,
  Search,
  ListFilter,
  Pin,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import {
  togglePin,
  type Conversation,
  type Mode,
  type View,
  type ForgeState,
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
  state: ForgeState;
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
  onModeChange,
  choose,
  remove,
}: Props) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [collapsed, setCollapsed] = useState(false);
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({});

  function cycleFilter() {
    setFilterMode((prev) =>
      prev === "all" ? "assistant" : prev === "assistant" ? "agent" : "all",
    );
  }

  function rename(id: string) {
    const previous = state.conversations.find((c) => c.id === id)?.title;
    const title = window.prompt("Conversation title", previous);
    if (title?.trim())
      update((s) =>
        s.conversations.find((c) => c.id === id)?.title !== previous
          ? s
          : {
              ...s,
              conversations: s.conversations.map((c) =>
                c.id === id ? { ...c, title: title.trim() } : c,
              ),
            },
      );
  }

  function confirmDelete(id: string, title: string) {
    if (window.confirm(`Delete "${title}"?`)) remove(id);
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
    return (
      <div
        className={`thread-row ${active ? "is-active" : ""}`}
        key={c.id}
      >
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
            onClick={() => rename(c.id)}
          >
            <MoreHorizontal size={13} />
          </button>
          <button
            type="button"
            className="iconbtn thread-action-btn"
            aria-label={`Delete ${c.title}`}
            title="Delete"
            onClick={() => confirmDelete(c.id, c.title)}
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
          <button
            type="button"
            className="side-mode-switch"
            onClick={() =>
              onModeChange(mode === "assistant" ? "agent" : "assistant")
            }
            title="Switch between Assistant and Agent"
          >
            <span className="side-mode-title">Forge AI</span>
            <span className="side-mode-badge">
              {mode === "agent" ? "Agent" : "Assistant"}
            </span>
          </button>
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
                title="Search"
                onClick={() => setSearchOpen((v) => !v)}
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
          </div>

          {searchOpen && (
            <div className="side-search-wrap">
              <input
                className="field side-search-input"
                aria-label="Search conversations"
                placeholder="Search threads…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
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
        </>
      )}
    </aside>
  );
});
