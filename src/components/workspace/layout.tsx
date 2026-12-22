"use client";
import { useCallback, useEffect, useState } from "react";
import { Menu, Sun, Moon, PanelRight, RefreshCw } from "lucide-react";
import {
  initialState,
  type Conversation,
  type Mode,
  type View,
} from "@/lib/workspace";
import { NavRail } from "./nav-rail";
import { Sidebar, names } from "./sidebar";
import { ActivityPanel } from "./activity-panel";
import { useWorkspace } from "./use-workspace";
import { useConversations } from "./use-conversations";
import { AgentWorkspace, AssistantWorkspace } from "./chat-workspace";
import { projectMemory } from "@/lib/project-memory";
import { CodeStudio } from "./code-studio";
import { DevTeam } from "./dev-team";
import { Modules } from "./modules";

export function Workspace({
  userId,
  isAdmin,
  email = "",
  avatarUrl = null,
}: {
  userId: string;
  isAdmin: boolean;
  email?: string;
  avatarUrl?: string | null;
}) {
  const {
    imported,
    importLegacy,
    retry,
    syncState,
    syncError,
    state,
    view,
    setView,
    current,
    setCurrentId,
    mode,
    warning,
    update,
  } = useWorkspace(userId);
  const [memory] = useState(projectMemory);
  const [mobile, setMobile] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const chat = useConversations(
    state.conversations,
    current,
    mode,
    update,
    userId,
    setCurrentId,
  );
  const { notice, discard } = chat;

  const navigate = useCallback(
    (v: View, fresh = false) => {
      if (fresh) {
        discard("new:assistant");
        discard("new:agent");
      }
      if (v !== "settings" && v !== "profile") setCurrentId(null);
      setView(v);
      setMobile(false);
    },
    [setCurrentId, setView, discard],
  );

  const handleModeChange = useCallback(
    (nextMode: Mode) => {
      if (current && current.mode !== nextMode) {
        setCurrentId(null);
      }
      setView(nextMode);
    },
    [current, setCurrentId, setView],
  );

  const choose = useCallback(
    (c: Conversation) => {
      setCurrentId(c.id);
      setView(c.mode);
      setMobile(false);
    },
    [setCurrentId, setView],
  );

  const remove = useCallback(
    (id: string) => {
      const selected = state.conversations.find((c) => c.id === id);
      update((s) =>
        JSON.stringify(s.conversations.find((c) => c.id === id)) !==
        JSON.stringify(selected)
          ? s
          : {
              ...s,
              conversations: s.conversations.filter((c) => c.id !== id),
            },
      );
      discard(id);
      setCurrentId((active) => (active === id ? null : active));
    },
    [discard, update, setCurrentId, state.conversations],
  );

  function clear() {
    void update((s) =>
      JSON.stringify([s.conversations, s.tasks]) !==
      JSON.stringify([state.conversations, state.tasks])
        ? s
        : {
            ...s,
            conversations: [],
            tasks: initialState.tasks,
          },
    );
    setCurrentId(null);
    chat.clearDrafts();
  }

  useEffect(() => {
    if (!mobile) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setMobile(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [mobile]);

  useEffect(() => {
    if (!mobile && !panelOpen) return;
    const marker = mobile ? "orivelo-drawer" : "orivelo-panel";
    if (window.history.state?.[marker]) return;
    try {
      window.history.pushState(
        { ...(window.history.state ?? {}), [marker]: true },
        "",
        window.location.href,
      );
    } catch {
      return;
    }
    function onPopState() {
      setMobile(false);
      setPanelOpen(false);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mobile, panelOpen]);

  const title =
    (view === "agent" || view === "assistant") && current?.title
      ? current.title
      : view === "assistant" || view === "agent"
        ? view === "agent"
          ? "New agent task"
          : "New chat"
        : names[view];

  return (
    <div className="workspace">
      <div
        className={`overlay ${mobile ? "show" : ""}`}
        onClick={() => setMobile(false)}
      />
      <div className={`workspace-nav-shell ${mobile ? "mobile-open" : ""}`}>
        <NavRail
          view={view}
          navigate={navigate}
          avatarUrl={avatarUrl}
          name={state.name}
        />
        <Sidebar
          {...{ mobile, view, mode, state, update, navigate, choose, remove }}
          onModeChange={handleModeChange}
          currentId={current?.id ?? null}
        />
      </div>

      <div className="app-main">
        <header className="app-top">
          <div className="app-top-left">
            <button
              type="button"
              className="iconbtn mobile-menu"
              aria-label="Open menu"
              onClick={() => setMobile(true)}
            >
              <Menu size={18} />
            </button>
            <strong className="app-top-title">{title}</strong>
          </div>
          <div className="app-top-right">
            {syncState === "error" ? (
              <button
                type="button"
                className="sync-pill error"
                onClick={retry}
                title={syncError || "Retry cloud sync"}
              >
                <RefreshCw size={11} />
                <span>Sync paused</span>
              </button>
            ) : (
              <span className={`sync-pill ${syncState}`}>
                <span className="sync-dot" aria-hidden="true" />
                <span>
                  {syncState === "saving"
                    ? "Saving…"
                    : syncState === "loading"
                      ? "Connecting…"
                      : "Synced"}
                </span>
              </span>
            )}
            <button
              type="button"
              className="iconbtn"
              aria-label="Toggle theme"
              title="Toggle theme"
              onClick={() =>
                update((s) => ({
                  ...s,
                  theme: state.theme === "dark" ? "light" : "dark",
                }))
              }
            >
              {state.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              className={`iconbtn ${panelOpen ? "active-icon" : ""}`}
              aria-label="Toggle activity panel"
              aria-expanded={panelOpen}
              title="Activity panel"
              onClick={() => setPanelOpen((v) => !v)}
            >
              <PanelRight size={16} />
            </button>
          </div>
        </header>

        {warning && syncState === "error" && (
          <div className="sync-banner" role="status">
            <span>
              {syncError || "Cloud sync unavailable."} Working locally until
              reconnected.
            </span>
            <button type="button" className="sync-retry-btn" onClick={retry}>
              <RefreshCw size={11} />
              Retry
            </button>
          </div>
        )}

        <div className="app-workspace-row">
          <main className="app-content">
            {view === "assistant" ? (
              <AssistantWorkspace
                current={current}
                chat={chat}
                onModeChange={handleModeChange}
                onOpenStudio={() => navigate("studio")}
              />
            ) : view === "agent" ? (
              <AgentWorkspace userId={userId}
                current={current}
                chat={chat}
                onModeChange={handleModeChange}
                onOpenStudio={() => navigate("studio")}
              />
            ) : view === "studio" ? (
              <CodeStudio memory={memory} key={userId} userId={userId} />
            ) : view === "team" ? (
              <DevTeam user={userId} state={state} update={update} />
            ) : (
              <Modules
                user={userId}
                {...{
                  view,
                  state,
                  update,
                  clear,
                  isAdmin,
                  importLegacy,
                  imported,
                  email,
                  avatarUrl,
                }}
              />
            )}
          </main>

          <ActivityPanel
            open={panelOpen}
            onClose={() => setPanelOpen(false)}
            mode={mode}
            current={current}
            tasks={state.tasks}
            busy={chat.busy}
            progress={chat.progress}
            syncState={syncState}
            syncError={syncError}
            onRetrySync={retry}
          />
        </div>

        {notice && (
          <div role="status" className="workspace-toast">
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
