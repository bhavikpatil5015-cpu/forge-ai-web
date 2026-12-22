"use client";
import { useEffect, useState } from "react";
import { browserClient } from "@/lib/supabase-browser";
import { api } from "@/lib/cloud";

type Topic = "workspace" | "team" | "runs" | "lab" | "operations" | "files";
const topics: Topic[] = [
  "workspace",
  "team",
  "runs",
  "lab",
  "operations",
  "files",
];
const eventName = (user: string, topic: Topic) => "orivelo:" + user + ":" + topic;

// Panels listen locally. Only the workspace owns a socket and auth renewal.
export function useSignal(user: string, topic: Topic) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const name = eventName(user, topic);
    const changed = () => setRevision((n) => n + 1);
    window.addEventListener(name, changed);
    return () => window.removeEventListener(name, changed);
  }, [user, topic]);
  return revision;
}

export function watchWorkspace(user: string, sync: () => void) {
  let disposed = false,
    subscribed = false,
    connecting = false;
  let client: ReturnType<typeof browserClient> | undefined;
  let token: string | null = null,
    expires = 0;
  let renewal: ReturnType<typeof setTimeout> | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 5000;
  const pending = new Set<Topic>();
  function announce(topic: Topic) {
    pending.add(topic);
    if (document.hidden || debounce) return;
    debounce = setTimeout(() => {
      debounce = undefined;
      if (disposed || document.hidden) return;
      for (const topic of pending) {
        if (topic === "workspace") sync();
        else window.dispatchEvent(new Event(eventName(user, topic)));
      }
      pending.clear();
    }, 180);
  }
  function catchUp() {
    for (const topic of topics) announce(topic);
  }
  function schedule(ms: number) {
    clearTimeout(renewal);
    renewal = setTimeout(() => void connect(), ms);
  }
  async function connect() {
    if (disposed || document.hidden || connecting || !navigator.onLine) return;
    connecting = true;
    try {
      const session: { token: string; expiresAt: number } = await api(
        user,
        "realtime",
        "POST",
        undefined,
        {},
        { redirectOnAuthError: false },
      );
      if (disposed) return;
      token = session.token;
      expires = session.expiresAt * 1000;
      if (!client) {
        client = browserClient(async () => token);
        const filter = {
          schema: "public",
          table: "workspace_signals",
          filter: "user_id=eq." + user,
        };
        function change({ new: row }: { new: Record<string, unknown> }) {
          if (
            disposed ||
            row.user_id !== user ||
            !topics.includes(row.topic as Topic)
          )
            return;
          announce(row.topic as Topic);
        }
        client
          .channel("workspace:" + user)
          .on("postgres_changes", { ...filter, event: "INSERT" }, change)
          .on("postgres_changes", { ...filter, event: "UPDATE" }, change)
          .subscribe((status) => {
            if (disposed) return;
            subscribed = status === "SUBSCRIBED";
            if (subscribed) catchUp();
          });
      } else await client.realtime.setAuth(token);
      retryDelay = 5000;
      if (!disposed) schedule(Math.max(10000, expires - Date.now() - 45000));
    } catch {
      subscribed = false;
      if (!disposed) {
        schedule(retryDelay);
        retryDelay = Math.min(60000, retryDelay * 2);
      }
    } finally {
      connecting = false;
    }
  }
  function resume() {
    if (document.hidden) return;
    if (!client || Date.now() >= expires - 45000) void connect();
    catchUp();
  }
  // Only poll when changes cannot be delivered, and only on visible tabs.
  const fallback = setInterval(() => {
    if (!subscribed && !document.hidden && navigator.onLine) catchUp();
  }, 60000);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  // Defer allocation so development strict-mode remounts don't open two sockets.
  schedule(0);
  return () => {
    disposed = true;
    token = null;
    clearTimeout(renewal);
    clearTimeout(debounce);
    clearInterval(fallback);
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("online", resume);
    if (client) {
      const active = client;
      void active
        .removeAllChannels()
        .finally(() => active.realtime.disconnect());
    }
  };
}
