"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Menu, RefreshCw } from "lucide-react";
import {
  initialState,
  type Conversation,
  type Mode,
  type View,
} from "@/lib/workspace";
import { NavRail } from "./nav-rail";
import { Sidebar, names } from "./sidebar";
import { useWorkspace } from "./use-workspace";
import { useConversations } from "./use-conversations";
import { AgentWorkspace, AssistantWorkspace } from "./chat-workspace";
import { projectMemory } from "@/lib/project-memory";
import { setPendingIdeOpen } from "@/lib/ide/sync-bridge";

const IdeWorkspace = dynamic(
  () => import("./ide/ide-workspace").then((m) => m.IdeWorkspace),
  {
    ssr: false,
    loading: () => (
      <div className="ide-loading" role="status" aria-busy="true">
        Loading Orivelo IDE…
      </div>
    ),
  },
);

const Modules = dynamic(() => import("./modules").then((m) => m.Modules), {
  loading: () => (
    <div className="ide-loading" role="status" aria-busy="true">
      Loading view…
    </div>
  ),
});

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
    ready,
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

  const handleOpenIde = useCallback(
    (projectId: string, filePath?: string) => {
      setPendingIdeOpen(userId, projectId, filePath);
      navigate("studio");
    },
    [userId, navigate],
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
    if (!mobile) return;
    const marker = "orivelo-drawer";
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
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mobile]);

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
            <strong className="app-top-title">{ready ? title : ""}</strong>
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
            {!ready ? null : view === "assistant" ? (
              <AssistantWorkspace
                userId={userId}
                current={current}
                chat={chat}
                onModeChange={handleModeChange}
                onOpenStudio={() => navigate("studio")}
                onOpenIde={handleOpenIde}
              />
            ) : view === "agent" ? (
              <AgentWorkspace
                userId={userId}
                current={current}
                chat={chat}
                onModeChange={handleModeChange}
                onOpenStudio={() => navigate("studio")}
                onOpenIde={handleOpenIde}
              />
            ) : view === "studio" ? (
              <IdeWorkspace memory={memory} key={userId} userId={userId} />
            ) : view === "team" || view === "operations" ? (
              <AgentWorkspace
                userId={userId}
                current={current}
                chat={chat}
                onModeChange={handleModeChange}
                onOpenStudio={() => navigate("studio")}
                onOpenIde={handleOpenIde}
              />
            ) : view === "lab" || view === "skills" ? (
              <AssistantWorkspace
                userId={userId}
                current={current}
                chat={chat}
                onModeChange={handleModeChange}
                onOpenStudio={() => navigate("studio")}
                onOpenIde={handleOpenIde}
              />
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
                  syncState,
                  syncError,
                  onRetrySync: retry,
                }}
              />
            )}
          </main>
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
