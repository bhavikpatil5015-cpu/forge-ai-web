import { decode, storageKey } from "./storage.ts";
import { initialState, type OriveloState } from "./workspace.ts";

export type SyncState = "loading" | "synced" | "error" | "saving";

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
  }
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
        this.publish("", "synced", "");
      }
    } catch (error) {
      const detail =
        error instanceof Error && error.message
          ? error.message
          : "Cloud sync unavailable.";
      this.publish(
        "Cloud sync unavailable",
        "error",
        detail,
      );
    }
  }
  update = (edit: Edit) => {
    if (!this.loaded) {
      // Keep the workspace responsive in memory while cloud sync is unavailable.
      this.localEdits.push(edit);
      this.publish(
        "Cloud sync unavailable",
        "error",
        this.snapshot.syncError || "Changes are queued in this tab until cloud sync reconnects. Keep this tab open.",
      );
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
      const detail =
        error instanceof Error && error.message
          ? error.message
          : "Unsaved changes. Keep this tab open and retry.";
      this.publish("Unsaved changes", "error", detail);
    }
  }
}
