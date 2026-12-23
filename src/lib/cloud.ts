import { decode, storageKey } from "./storage.ts";
import { initialState, type OriveloState } from "./workspace.ts";

export type SyncState = "loading" | "synced" | "error" | "saving" | "offline";

export function mergeWorkspaceStates(
  remote: OriveloState,
  local: OriveloState,
): OriveloState {
  const convMap = new Map(remote.conversations.map((c) => [c.id, c]));
  for (const lc of local.conversations) {
    const rc = convMap.get(lc.id);
    if (!rc) {
      convMap.set(lc.id, lc);
      continue;
    }
    const msgIds = new Set(rc.messages.map((m) => m.id));
    const mergedMessages = [
      ...rc.messages,
      ...lc.messages.filter((m) => !msgIds.has(m.id)),
    ].sort((a, b) => a.createdAt - b.createdAt);
    const localNewer = lc.updatedAt >= rc.updatedAt;
    convMap.set(lc.id, {
      ...(localNewer ? lc : rc),
      messages: mergedMessages,
      updatedAt: Math.max(rc.updatedAt, lc.updatedAt),
    });
  }
  const taskMap = new Map(remote.tasks.map((t) => [t.id, t]));
  for (const lt of local.tasks) {
    if (!taskMap.has(lt.id)) taskMap.set(lt.id, lt);
  }
  return {
    ...remote,
    conversations: [...convMap.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    tasks: [...taskMap.values()],
  };
}

function offlineKey(user: string) {
  return `forge:offline:${user}`;
}

function saveOfflineSnapshot(user: string, state: OriveloState, baseRevision: number) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      offlineKey(user),
      JSON.stringify({ state, baseRevision, savedAt: Date.now() }),
    );
  } catch {
    /* Ignore quota / private browsing errors */
  }
}

function readOfflineSnapshot(
  user: string,
): { state: OriveloState; baseRevision: number; savedAt: number } | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(offlineKey(user));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      state?: unknown;
      baseRevision?: unknown;
      savedAt?: unknown;
    };
    if (!parsed.state || typeof parsed.state !== "object") return null;
    return {
      state: parsed.state as OriveloState,
      baseRevision:
        typeof parsed.baseRevision === "number" ? parsed.baseRevision : -1,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function clearOfflineSnapshot(user: string) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(offlineKey(user));
  } catch {
    /* Ignore */
  }
}

export type ApiOptions = {
  redirectOnAuthError?: boolean;
};

let authRetryPending: Promise<boolean> | null = null;

async function confirmAuthExpired(
  user: string,
  path: string,
  method: string,
  data?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  if (!authRetryPending) {
    authRetryPending = new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(true), 150);
    }).finally(() => {
      authRetryPending = null;
    });
  }
  await authRetryPending;
  return fetch("/api/" + path, {
    method,
    cache: "no-store",
    headers: {
      "x-forge-user": user,
      "Content-Type": "application/json",
      ...headers,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

export async function api(
  user: string,
  path: string,
  method = "GET",
  data?: unknown,
  headers: Record<string, string> = {},
  options: ApiOptions = {},
) {
  const { redirectOnAuthError = true } = options;
  let response = await fetch("/api/" + path, {
    method,
    cache: "no-store",
    headers: {
      "x-forge-user": user,
      "Content-Type": "application/json",
      ...headers,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (response.status === 412 && redirectOnAuthError) {
    if (typeof window !== "undefined") window.location.replace("/auth");
  } else if (response.status === 401 && redirectOnAuthError) {
    // Retry once after a short delay in case a concurrent request just rotated the refresh cookie.
    response = await confirmAuthExpired(user, path, method, data, headers);
    if (
      (response.status === 401 || response.status === 412) &&
      typeof window !== "undefined"
    ) {
      window.location.replace("/auth");
    }
  }
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(result.error || "Request failed."), {
      status: response.status,
    });
  return result;
}
type Edit = (state: OriveloState) => OriveloState;
type Remote = { state: OriveloState; revision: number; imported: boolean };
export class CloudStore {
  private user: string;
  private listeners = new Set<() => void>();
  private edits: Edit[] = [];
  private localEdits: Edit[] = [];
  private saving?: Promise<void>;
  private loaded = false;
  private reading?: Promise<void>;
  private invalidated = false;
  private importing = false;
  private retryCount = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private onlineHandler?: () => void;
  private offlineReconciled = false;
  private remote: Remote = {
    state: initialState,
    revision: -1,
    imported: false,
  };
  private snapshot: {
    state: OriveloState;
    warning: string;
    syncError: string;
    syncState: SyncState;
    ready: boolean;
    saving: boolean;
    imported: boolean;
  } = {
    state: initialState,
    warning: "",
    syncError: "",
    syncState: "loading",
    ready: false,
    saving: false,
    imported: false,
  };
  constructor(user: string) {
    this.user = user;
    if (typeof window !== "undefined") {
      this.onlineHandler = () => {
        this.retryCount = 0;
        this.clearRetry();
        if (this.edits.length || this.localEdits.length) void this.flush();
        else void this.refresh();
      };
      window.addEventListener("online", this.onlineHandler);
    }
  }
  dispose = () => {
    this.clearRetry();
    if (typeof window !== "undefined" && this.onlineHandler) {
      window.removeEventListener("online", this.onlineHandler);
      this.onlineHandler = undefined;
    }
  };
  private clearRetry() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }
  private scheduleRetry() {
    if (this.retryTimer || this.retryCount >= 6) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const delay = Math.min(30_000, 1000 * Math.pow(2, this.retryCount));
    this.retryCount++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.edits.length) void this.flush();
      else void this.refresh();
    }, delay);
  }
  persistOffline = () => {
    if (this.edits.length || this.localEdits.length) {
      saveOfflineSnapshot(this.user, this.snapshot.state, this.remote.revision);
    }
  };
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  read = () => this.snapshot;
  private publish(warning = "", syncState?: SyncState, syncError = "") {
    const base = this.localEdits.reduce(
      (s, edit) => edit(s),
      this.remote.state,
    );
    const derivedState: SyncState =
      syncState ??
      (this.edits.length
        ? "saving"
        : warning
          ? "error"
          : this.loaded
            ? "synced"
            : "loading");
    this.snapshot = {
      state: this.edits.reduce((s, edit) => edit(s), base),
      ready: true,
      warning,
      syncError: syncError || warning,
      syncState: derivedState,
      saving: !!this.edits.length,
      imported: this.remote.imported,
    };
    this.listeners.forEach((fn) => fn());
  }
  refresh = async (): Promise<void> => {
    if (this.saving || this.edits.length || this.reading) {
      this.invalidated = true;
      return this.reading;
    }
    this.invalidated = false;
    this.reading = this.pull().finally(() => {
      this.reading = undefined;
      if (this.invalidated && !this.edits.length) void this.refresh();
    });
    return this.reading;
  };
  private async pull() {
    try {
      const next: Remote = await api(
        this.user,
        "workspace?revision=" + this.remote.revision,
      );
      if (
        next.state &&
        next.revision > this.remote.revision &&
        !this.edits.length
      ) {
        this.remote = next;
        this.retryCount = 0;
        this.clearRetry();
        // Reconcile any durably saved offline edits from an earlier session once.
        if (!this.offlineReconciled) {
          this.offlineReconciled = true;
          const offline = readOfflineSnapshot(this.user);
          if (offline && offline.state.conversations.length) {
            const merged = mergeWorkspaceStates(next.state, offline.state);
            const changed =
              JSON.stringify(merged) !== JSON.stringify(next.state);
            if (changed) {
              this.edits.push(() => merged);
            } else {
              clearOfflineSnapshot(this.user);
            }
          }
        }
        // Rebase temporary startup edits onto the authenticated cloud snapshot.
        // Do not replace the remote history with the initial placeholder state.
        this.edits.push(...this.localEdits);
        this.localEdits = [];
        this.loaded = true;
        if (this.edits.length) {
          this.publish("", "saving", "");
          await this.flush();
        } else {
          this.publish("", "synced", "");
        }
      } else if (next.revision === this.remote.revision && !this.edits.length) {
        this.loaded = true;
        this.retryCount = 0;
        this.clearRetry();
        this.publish("", "synced", "");
      }
    } catch (error) {
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      const detail =
        error instanceof Error && error.message
          ? error.message
          : "Cloud sync unavailable.";
      this.publish(
        offline ? "Offline — changes saved locally" : "Cloud sync unavailable",
        offline ? "offline" : "error",
        detail,
      );
      this.scheduleRetry();
    }
  }
  update = (edit: Edit) => {
    if (!this.loaded) {
      // Keep the workspace responsive and durably persist edits locally until cloud sync reconnects.
      this.localEdits.push(edit);
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      this.publish(
        offline ? "Offline — changes saved locally" : "Cloud sync unavailable",
        offline ? "offline" : "error",
        this.snapshot.syncError ||
          "Changes are saved locally in this browser and will sync automatically when reconnected.",
      );
      saveOfflineSnapshot(this.user, this.snapshot.state, this.remote.revision);
      this.scheduleRetry();
      return Promise.resolve();
    }
    this.edits.push(edit);
    this.publish("", "saving", "");
    return this.flush();
  };
  importLegacy = async () => {
    if (
      this.remote.imported ||
      this.importing ||
      !this.loaded ||
      this.edits.length
    )
      return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) throw Error();
      const legacy = decode(raw).state;
      this.importing = true;
      await this.update((s) => ({
        ...s,
        ...(this.remote.revision === 0
          ? { theme: legacy.theme, name: legacy.name }
          : {}),
        conversations: [
          ...s.conversations,
          ...legacy.conversations.filter(
            (c) => !s.conversations.some((x) => x.id === c.id),
          ),
        ],
        tasks:
          this.remote.revision === 0
            ? legacy.tasks
            : [
                ...s.tasks,
                ...legacy.tasks.filter(
                  (t) => !s.tasks.some((x) => x.id === t.id),
                ),
              ],
      }));
    } catch {
      this.publish(
        "No readable local workspace found. Existing data was left untouched.",
        "error",
      );
    }
  };
  flush = (): Promise<void> => {
    if (!this.saving)
      this.saving = this.save().finally(() => {
        this.saving = undefined;
        if (this.invalidated && !this.edits.length) void this.refresh();
      });
    return this.saving;
  };
  private async save() {
    // Coalesce rapid preference edits before serializing the workspace.
    await new Promise((resolve) => setTimeout(resolve, 100));
    let conflicts = 0,
      skipped = false;
    try {
      while (this.edits.length) {
        const batch = this.edits.slice();
        const state = batch.reduce((s, edit) => {
          const value = edit(s);
          if (value === s) skipped = true;
          return value;
        }, this.remote.state);
        try {
          const { revision } = await api(this.user, "workspace", "PUT", {
            revision: this.remote.revision,
            state,
            importing: this.importing,
          });
          this.remote = {
            state,
            revision,
            imported: this.remote.imported || this.importing,
          };
          this.importing = false;
          this.edits.splice(0, batch.length);
          if (!this.edits.length) {
            clearOfflineSnapshot(this.user);
            this.retryCount = 0;
            this.clearRetry();
          }
          this.publish(
            skipped
              ? "A newer change was kept. Review the item before retrying."
              : "",
            skipped ? "error" : "synced",
          );
        } catch (error) {
          if ((error as { status?: number }).status !== 409 || ++conflicts > 3)
            throw error;
          const latest: Remote = await api(this.user, "workspace");
          if (this.importing && latest.imported) {
            this.edits.shift();
            this.importing = false;
          }
          this.remote = latest;
          this.publish("", "saving", "");
        }
      }
    } catch (error) {
      saveOfflineSnapshot(this.user, this.snapshot.state, this.remote.revision);
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      const detail =
        error instanceof Error && error.message
          ? error.message
          : "Unsaved changes saved locally. Retrying automatically.";
      this.publish(
        offline ? "Offline — changes saved locally" : "Unsaved changes",
        offline ? "offline" : "error",
        detail,
      );
      this.scheduleRetry();
    }
  }
}
