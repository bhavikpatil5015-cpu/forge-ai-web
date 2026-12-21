"use client";
import { Account } from "./account";
import { useCallback, useEffect } from "react";
import { Menu, Sun, Moon } from "lucide-react";
import { useState } from "react";
import { initialState, type Conversation, type View } from "@/lib/workspace";
import { Sidebar, names } from "./sidebar";
import { useWorkspace } from "./use-workspace";
import { useConversations } from "./use-conversations";
import { AgentWorkspace, AssistantWorkspace } from "./chat-workspace";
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
    ready,
    imported,
    importLegacy,
    retry,
    saving,
    state,
    view,
    setView,
    current,
    setCurrentId,
    mode,
    warning,
    update,
  } = useWorkspace(userId);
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
      if (fresh) discard("new:assistant");
      if (v !== "settings" && v !== "profile") setCurrentId(null);
      setView(v);
      setMobile(false);
    },
    [setCurrentId, setView, discard],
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
  if (!ready)
    return (
      <div className="module-page" aria-busy={!warning}>
        {warning ? (
          <>
            <p role="alert">{warning}</p>
            <button className="btn" onClick={retry}>
              Retry
            </button>
            <Account user={userId} admin={false} signOutOnly />
          </>
        ) : (
          "Loading your workspace…"
        )}
      </div>
    );
  return (
    <div className="workspace">
      <div
        className={`overlay ${mobile ? "show" : ""}`}
        onClick={() => setMobile(false)}
      />
      <Sidebar
        {...{ mobile, view, state, update, navigate, choose, remove }}
        currentId={current?.id ?? null}
        avatarUrl={avatarUrl}
      />
      <div className="app-main">
        <header className="app-top">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              className="iconbtn mobile-menu"
              aria-label="Open menu"
              onClick={() => setMobile(true)}
            >
              <Menu size={21} />
            </button>
            <strong style={{ fontSize: 14 }}>
              {((view === "agent" || view === "assistant") && current?.title) ||
                names[view]}
            </strong>
            {(view === "lab" || view === "operations") && (
              <span className="pill">Preview</span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <span className="pill">{saving ? "Saving…" : "Cloud"}</span>
            <button
              className="iconbtn"
              aria-label="Toggle theme"
              onClick={() =>
                update((s) => ({
                  ...s,
                  theme: state.theme === "dark" ? "light" : "dark",
                }))
              }
            >
              {state.theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>
        {warning && (
          <div className="storage-warning" role="alert">
            {warning} <button onClick={retry}>Retry</button>
          </div>
        )}
        <main className="app-content">
          {view === "assistant" ? (
            <AssistantWorkspace current={current} chat={chat} />
          ) : view === "agent" ? (
            <AgentWorkspace current={current} chat={chat} />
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
        {notice && (
          <div
            role="status"
            style={{
              position: "fixed",
              bottom: 20,
              right: 20,
              background: "var(--ink)",
              color: "var(--surface)",
              padding: "10px 16px",
              borderRadius: 9,
              zIndex: 30,
            }}
          >
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
