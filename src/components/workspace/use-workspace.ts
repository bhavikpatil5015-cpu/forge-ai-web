import { watchWorkspace } from "./realtime";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CloudStore } from "@/lib/cloud";
import { restoreSelection, type View } from "@/lib/workspace";

function readStoredSelection(key: string): {
  view?: string;
  chat?: string;
} {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { view?: unknown; chat?: unknown };
    return {
      view: typeof parsed.view === "string" ? parsed.view : undefined,
      chat: typeof parsed.chat === "string" ? parsed.chat : undefined,
    };
  } catch {
    return {};
  }
}

export function useWorkspace(userId: string) {
  const [store] = useState(() => new CloudStore(userId));
  const {
    state,
    warning,
    syncError,
    syncState,
    saving,
    imported,
  } = useSyncExternalStore(store.subscribe, store.read, store.read);
  const prefix = "forge:" + userId + ":";
  const selectionKey = prefix + "selection";
  const [view, setView] = useState<View>("assistant");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [sessionWarning, setSessionWarning] = useState("");
  useEffect(() => {
    let active = true;
    function sync() {
      if (!document.hidden) void store.refresh();
    }
    void store.refresh().then(() => {
      if (!active) return;
      try {
        const urlParams = new URLSearchParams(window.location.search);
        const saved = readStoredSelection(selectionKey);
        const selected = restoreSelection(store.read().state, {
          urlView: urlParams.get("view"),
          urlChat: urlParams.get("chat"),
          sessionView: sessionStorage.getItem(prefix + "mode"),
          sessionChat: sessionStorage.getItem(prefix + "current"),
          localView: saved.view,
          localChat: saved.chat,
        });
        setCurrentId(selected.id);
        setView(selected.view);
      } catch {
        setSessionWarning("Session selection could not be restored.");
      }
      setReady(true);
    });
    const stopWatching = watchWorkspace(userId, sync);
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("orivelo-web-auth")
        : null;
    if (channel)
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string } | string | null;
        const type = typeof data === "object" && data ? data.type : data;
        if (type === "signed-out") {
          window.location.replace("/auth");
        } else {
          window.location.replace(
            window.location.pathname + window.location.search,
          );
        }
      };
    function restore(e: PageTransitionEvent) {
      if (e.persisted) {
        // Re-verify session and sync workspace without discarding in-memory drafts.
        sync();
      }
    }
    function handleVisibility() {
      if (document.hidden) {
        store.persistOffline();
      } else {
        void store.refresh();
      }
    }
    function handlePageHide() {
      store.persistOffline();
    }
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", sync);
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibility);

    function protect(e: BeforeUnloadEvent) {
      if (store.read().saving) {
        store.persistOffline();
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", protect);
    return () => {
      active = false;
      channel?.close();
      window.removeEventListener("pageshow", restore);
      stopWatching();
      window.removeEventListener("focus", sync);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", protect);
      store.dispose();
    };
  }, [store, prefix, selectionKey, userId]);
  const current = state.conversations.find((c) => c.id === currentId);
  const mode: "assistant" | "agent" = view === "agent" ? "agent" : "assistant";
  useEffect(() => {
    if (!ready) return;
    const activeId = current?.id ?? "";
    const activeView: View = view;
    try {
      sessionStorage.setItem(prefix + "current", activeId);
      sessionStorage.setItem(prefix + "mode", activeView);
    } catch {
      const timer = setTimeout(
        () => setSessionWarning("This tab’s selection cannot be saved."),
        0,
      );
      return () => clearTimeout(timer);
    }
    try {
      const prev = readStoredSelection(selectionKey);
      const nextPayload = {
        view: activeView,
        chat: activeId,
        assistantChat:
          activeView === "assistant"
            ? activeId
            : (prev as { assistantChat?: string }).assistantChat ?? "",
        agentChat:
          activeView === "agent"
            ? activeId
            : (prev as { agentChat?: string }).agentChat ?? "",
      };
      localStorage.setItem(selectionKey, JSON.stringify(nextPayload));
    } catch {
      /* Ignore storage quota or private browsing errors for convenience state. */
    }
    try {
      const url = new URL(window.location.href);
      if (activeView === "assistant" && !activeId) {
        url.searchParams.delete("view");
        url.searchParams.delete("chat");
      } else {
        url.searchParams.set("view", activeView);
        if (activeId) url.searchParams.set("chat", activeId);
        else url.searchParams.delete("chat");
      }
      const next = url.pathname + url.search + url.hash;
      const currentHref =
        window.location.pathname +
        window.location.search +
        window.location.hash;
      if (next !== currentHref) {
        window.history.replaceState(window.history.state, "", next);
      }
    } catch {
      /* Ignore History API restrictions. */
    }
  }, [prefix, selectionKey, ready, current?.id, view]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.theme === "dark");
    return () => document.documentElement.classList.remove("dark");
  }, [state.theme]);
  return {
    ready,
    saving,
    syncState,
    syncError: syncError || sessionWarning,
    imported,
    importLegacy: store.importLegacy,
    retry: saving ? store.flush : store.refresh,
    state,
    warning: warning || sessionWarning,
    update: store.update,
    view,
    setView,
    mode,
    current,
    setCurrentId,
  };
}
