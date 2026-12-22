import { watchWorkspace } from "./realtime";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CloudStore } from "@/lib/cloud";
import { selection, type View } from "@/lib/workspace";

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
        const selected = selection(
          store.read().state,
          sessionStorage.getItem(prefix + "current"),
          sessionStorage.getItem(prefix + "mode") === "agent"
            ? "agent"
            : "assistant",
        );
        setCurrentId(selected.id);
        setView(selected.mode);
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
      channel.onmessage = () => window.location.replace("/workspace");
    function restore(e: PageTransitionEvent) {
      if (e.persisted) window.location.reload();
    }
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", sync);

    function protect(e: BeforeUnloadEvent) {
      if (store.read().saving) {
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

      window.removeEventListener("beforeunload", protect);
    };
  }, [store, prefix, userId]);
  const current = state.conversations.find((c) => c.id === currentId);
  const mode: "assistant" | "agent" = view === "agent" ? "agent" : "assistant";
  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(prefix + "current", current?.id ?? "");
      sessionStorage.setItem(prefix + "mode", current?.mode ?? mode);
    } catch {
      const timer = setTimeout(
        () => setSessionWarning("This tab’s selection cannot be saved."),
        0,
      );
      return () => clearTimeout(timer);
    }
  }, [prefix, ready, current?.id, current?.mode, mode]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.theme === "dark");
    return () => document.documentElement.classList.remove("dark");
  }, [state.theme]);
  return {
    ready: true,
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
