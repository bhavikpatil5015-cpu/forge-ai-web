import Link from "next/link";
import { useState, memo } from "react";
import {
  PanelLeftOpen,
  PanelLeftClose,
  Plus,
  Search,
  History,
  MoreHorizontal,
  Trash2,
  Settings,
  User,
  MessageSquare,
  Atom,
  Users,
  FlaskConical,
  Workflow,
} from "lucide-react";
import type { Conversation, View, ForgeState, Update } from "@/lib/workspace";
export const names: Record<View, string> = {
  assistant: "Forge AI Assistant",
  agent: "Forge AI Agent",
  team: "Forge Dev Team",
  lab: "Intelligence Lab",
  operations: "Autonomous Operations",
  settings: "Settings",
  profile: "Profile",
};
const links: [View, typeof MessageSquare][] = [
  ["assistant", MessageSquare],
  ["agent", Atom],
  ["team", Users],
  ["lab", FlaskConical],
  ["operations", Workflow],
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
  const [collapsed, setCollapsed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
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
  return (
    <aside
      className={`sidebar ${collapsed ? "collapsed" : ""} ${mobile ? "mobile-open" : ""}`}
    >
      <div className="side-head">
        <Link href="/" className="logo">
          <span className="mark">✦</span>
          {!collapsed && "Forge AI"}
        </Link>
        <button
          className="iconbtn"
          aria-label="Toggle sidebar"
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? (
            <PanelLeftOpen size={17} />
          ) : (
            <PanelLeftClose size={17} />
          )}
        </button>
      </div>
      <button
        aria-label="New conversation"
        className="side-link"
        onClick={() => navigate("assistant", true)}
      >
        <Plus size={18} />
        {!collapsed && "New conversation"}
      </button>
      <div className="side-scroll">
        <div className="side-section">{!collapsed && "Workspace"}</div>
        {links.map(([v, Icon]) => (
          <button
            key={v}
            className={`side-link ${view === v ? "active" : ""}`}
            onClick={() => {
              navigate(v);
            }}
            title={names[v]}
          >
            <Icon size={18} />
            {!collapsed && names[v]}
          </button>
        ))}
        {!collapsed && (
          <>
            <div className="side-section">Conversations</div>
            <div style={{ position: "relative" }}>
              <Search
                size={15}
                style={{
                  position: "absolute",
                  left: 11,
                  top: 12,
                  color: "var(--muted)",
                }}
              />
              <input
                className="field"
                aria-label="Search conversations"
                placeholder="Search conversations"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ paddingLeft: 34, fontSize: 12 }}
              />
            </div>
            {state.conversations
              .filter(
                (c) =>
                  c.title.toLowerCase().includes(query.toLowerCase()) ||
                  c.messages.some((m) =>
                    m.content.toLowerCase().includes(query.toLowerCase()),
                  ),
              )
              .sort((a, b) => b.updatedAt - a.updatedAt)
              .map((c) => (
                <div
                  key={c.id}
                  style={{ display: "flex", alignItems: "center" }}
                >
                  <button
                    className={`side-link ${currentId === c.id ? "active" : ""}`}
                    style={{
                      overflow: "hidden",
                      whiteSpace: "nowrap",
                      textOverflow: "ellipsis",
                      flex: 1,
                    }}
                    onClick={() => choose(c)}
                    title={c.title}
                  >
                    <History size={15} style={{ flex: "none" }} />
                    {c.title}
                  </button>
                  <button
                    className="iconbtn"
                    aria-label={`Rename ${c.title}`}
                    title="Rename"
                    onClick={() => rename(c.id)}
                  >
                    <MoreHorizontal size={14} />
                  </button>
                  <button
                    className="iconbtn"
                    aria-label={`Delete ${c.title}`}
                    title="Delete"
                    onClick={() => remove(c.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            {state.conversations.length === 0 && (
              <p className="muted" style={{ fontSize: 12, padding: "0 10px" }}>
                Your conversations will appear here.
              </p>
            )}
          </>
        )}
      </div>
      <div className="side-bottom">
        <button
          aria-label="Settings"
          className={`side-link ${view === "settings" ? "active" : ""}`}
          onClick={() => {
            navigate("settings");
          }}
        >
          <Settings size={18} />
          {!collapsed && "Settings"}
        </button>
        <button
          aria-label="Profile"
          className={`side-link ${view === "profile" ? "active" : ""}`}
          onClick={() => {
            navigate("profile");
          }}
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
            <User size={18} />
          )}
          {!collapsed && state.name}
        </button>
      </div>
    </aside>
  );
});
