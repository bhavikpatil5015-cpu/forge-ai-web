import Link from "next/link";
import { useState, memo } from "react";
import {
  PanelLeftOpen,
  PanelLeftClose,
  SquarePen,
  Clock,
  Sparkles,
  Folder,
  FolderOpen,
  Search,
  MoreHorizontal,
  Trash2,
  Settings,
  User,
} from "lucide-react";
import type { Conversation, View, ForgeState, Update } from "@/lib/workspace";

export const names: Record<View, string> = {
  assistant: "Assistant",
  agent: "Agent",
  team: "Dev Team",
  lab: "Intelligence Lab",
  operations: "Automations",
  skills: "Skills",
  settings: "Settings",
  profile: "Profile",
};

const topLinks: [View, string, typeof SquarePen][] = [
  ["operations", "Automations", Clock],
  ["skills", "Skills", Sparkles],
];

type Props = {
  mobile: boolean;
  view: View;
  currentId: string | null;
  state: ForgeState;
  update: Update;
  navigate: (v: View, fresh?: boolean) => void;
  choose: (c: Conversation) => void;
  remove: (id: string) => void;
  avatarUrl?: string | null;
};

export const Sidebar = memo(function Sidebar({
  mobile,
  view,
  currentId,
  state,
  update,
  navigate,
  choose,
  remove,
  avatarUrl = null,
}: Props) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    Assistant: true,
    Agent: true,
  });

  function toggleGroup(name: string) {
    setOpenGroups((prev) => ({ ...prev, [name]: !prev[name] }));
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

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = state.conversations
    .filter(
      (c) =>
        !normalizedQuery ||
        c.title.toLowerCase().includes(normalizedQuery) ||
        c.messages.some((m) =>
          m.content.toLowerCase().includes(normalizedQuery),
        ),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const grouped: [string, Conversation[]][] = [
    [
      "Assistant",
      filtered.filter((c) => (c.project ? c.project === "Assistant" : c.mode === "assistant")),
    ],
    [
      "Agent",
      filtered.filter((c) => (c.project ? c.project === "Agent" : c.mode === "agent")),
    ],
  ];

  // Include any custom project groups if present.
  const customProjects = Array.from(
    new Set(
      filtered
        .map((c) => c.project)
        .filter((p): p is string => !!p && p !== "Assistant" && p !== "Agent"),
    ),
  );
  for (const project of customProjects) {
    grouped.push([project, filtered.filter((c) => c.project === project)]);
  }

  return (
    <aside
      className={`sidebar ${collapsed ? "collapsed" : ""} ${mobile ? "mobile-open" : ""}`}
    >
      <div className="side-head">
        <Link href="/" className="logo side-brand">
          <span className="mark side-mark">✦</span>
          {!collapsed && "Forge AI"}
        </Link>
        <button
          className="iconbtn"
          aria-label="Toggle sidebar"
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? (
            <PanelLeftOpen size={16} />
          ) : (
            <PanelLeftClose size={16} />
          )}
        </button>
      </div>

      <div className="side-primary-nav">
        <button
          aria-label="New thread"
          className={`side-link ${!currentId && (view === "assistant" || view === "agent") ? "active-soft" : ""}`}
          onClick={() => navigate("assistant", true)}
          title="New thread"
        >
          <SquarePen size={16} />
          {!collapsed && "New thread"}
        </button>
        {topLinks.map(([v, label, Icon]) => (
          <button
            key={v}
            className={`side-link ${view === v ? "active" : ""}`}
            onClick={() => navigate(v)}
            title={label}
          >
            <Icon size={16} />
            {!collapsed && label}
          </button>
        ))}
      </div>

      <div className="side-scroll">
        {!collapsed && (
          <>
            <div className="side-section-row">
              <span className="side-section">Threads</span>
              <button
                type="button"
                className="iconbtn side-search-btn"
                aria-label="Search threads"
                onClick={() => setSearchOpen((v) => !v)}
              >
                <Search size={13} />
              </button>
            </div>

            {searchOpen && (
              <div className="side-search-wrap">
                <input
                  className="field side-search-input"
                  aria-label="Search conversations"
                  placeholder="Filter threads…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  autoFocus
                />
              </div>
            )}

            {grouped.map(([groupName, items]) => {
              const isOpen = openGroups[groupName] ?? true;
              return (
                <div className="thread-group" key={groupName}>
                  <button
                    type="button"
                    className="thread-group-btn"
                    onClick={() => toggleGroup(groupName)}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? (
                      <FolderOpen size={14} className="thread-folder-icon" />
                    ) : (
                      <Folder size={14} className="thread-folder-icon" />
                    )}
                    <span>{groupName}</span>
                    <span className="thread-group-count">{items.length}</span>
                  </button>

                  {isOpen && (
                    <div className="thread-group-items">
                      {items.map((c) => (
                        <div className="thread-row" key={c.id}>
                          <button
                            className={`thread-item ${currentId === c.id ? "active" : ""}`}
                            onClick={() => choose(c)}
                            title={c.title}
                          >
                            {currentId === c.id && (
                              <span className="thread-dot" aria-hidden="true" />
                            )}
                            <span className="thread-title">{c.title}</span>
                          </button>
                          <div className="thread-actions">
                            <button
                              className="iconbtn thread-action-btn"
                              aria-label={`Rename ${c.title}`}
                              title="Rename"
                              onClick={() => rename(c.id)}
                            >
                              <MoreHorizontal size={13} />
                            </button>
                            <button
                              className="iconbtn thread-action-btn"
                              aria-label={`Delete ${c.title}`}
                              title="Delete"
                              onClick={() => remove(c.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                      {items.length === 0 && (
                        <p className="thread-empty">
                          No {groupName.toLowerCase()} threads yet
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>

      <div className="side-bottom">
        <button
          aria-label="Settings"
          className={`side-link ${view === "settings" ? "active" : ""}`}
          onClick={() => navigate("settings")}
          title="Settings"
        >
          <Settings size={16} />
          {!collapsed && "Settings"}
        </button>
        <button
          aria-label="Profile"
          className={`side-link ${view === "profile" ? "active" : ""}`}
          onClick={() => navigate("profile")}
          title={state.name || "Profile"}
        >
          {avatarUrl && !avatarFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt=""
              className="side-avatar"
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <User size={16} />
          )}
          {!collapsed && (
            <span className="thread-title">{state.name || "Account"}</span>
          )}
        </button>
      </div>
    </aside>
  );
});
