import {
  initialState,
  type OriveloState,
  type Conversation,
  type Message,
  type Task,
} from "./workspace.ts";

// Reuse the legacy key so migration is a single atomic setItem.
export const storageKey = "forge-ai-phase1-v1";
type Change = (state: OriveloState) => OriveloState;
type Snapshot = { version: 2; revision: number; state: OriveloState };
type Lock = (name: string, work: () => void) => Promise<void>;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === "string";
function records<T extends { id: string }>(
  value: unknown,
  valid: (v: unknown) => v is T,
): value is T[] {
  return (
    Array.isArray(value) &&
    value.every(valid) &&
    new Set(value.map((v) => v.id)).size === value.length
  );
}
function message(v: unknown): v is Message {
  return (
    object(v) &&
    string(v.id) &&
    !!v.id &&
    (v.role === "user" || v.role === "assistant") &&
    string(v.content) &&
    Number.isFinite(v.createdAt) &&
    (v.attachments === undefined ||
      (Array.isArray(v.attachments) && v.attachments.every(string))) &&
    (v.replyTo === undefined || string(v.replyTo))
  );
}
function conversation(v: unknown): v is Conversation {
  return (
    object(v) &&
    string(v.id) &&
    !!v.id &&
    string(v.title) &&
    (v.mode === "agent" || v.mode === "assistant") &&
    Number.isFinite(v.updatedAt) &&
    records(v.messages, message)
  );
}
function task(v: unknown): v is Task {
  return (
    object(v) &&
    string(v.id) &&
    !!v.id &&
    string(v.title) &&
    string(v.owner) &&
    typeof v.done === "boolean"
  );
}
function valid(v: unknown): v is OriveloState {
  return (
    object(v) &&
    records(v.conversations, conversation) &&
    records(v.tasks, task) &&
    string(v.name) &&
    (v.theme === "light" || v.theme === "dark")
  );
}
export function decode(raw: string | null): Snapshot {
  if (raw === null) return { version: 2, revision: 0, state: initialState };
  const data: unknown = JSON.parse(raw);
  if (object(data)) {
    if ((data.version === undefined || data.version === 1) && valid(data))
      return { version: 2, revision: 0, state: data };
    if (
      data.version === 2 &&
      typeof data.revision === "number" &&
      Number.isSafeInteger(data.revision) &&
      data.revision >= 0 &&
      valid(data.state)
    )
      return { version: 2, revision: data.revision, state: data.state };
  }
  throw new SyntaxError("Unsupported workspace format");
}

// Salvage independent records for a temporary session only. Never write a
// partial reconstruction over the original string or interpret a future schema.
function salvage(raw: string): OriveloState {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return initialState;
  }
  if (!object(value)) return initialState;
  const data =
    value.version === 2
      ? value.state
      : value.version === undefined || value.version === 1
        ? value
        : null;
  if (!object(data)) return initialState;
  function intact<T extends { id: string }>(
    list: unknown,
    check: (v: unknown) => v is T,
  ): T[] {
    const ids = new Set<string>();
    return Array.isArray(list)
      ? list.filter(check).filter((item) => {
          if (ids.has(item.id)) return false;
          ids.add(item.id);
          return true;
        })
      : [];
  }
  return {
    name: string(data.name) ? data.name : initialState.name,
    theme: data.theme === "dark" ? "dark" : "light",
    conversations: intact(data.conversations, conversation),
    tasks: intact(data.tasks, task),
  };
}

// Local changes are optimistic. Replay only pending edits on the latest snapshot
// inside an origin-wide lock, including when a storage event arrives mid-edit.
export class WorkspaceStore {
  private snapshot = { state: initialState, warning: "" };
  private listeners = new Set<() => void>();
  private pending: Change[] = [];
  private revision = 0;
  private offline = false;
  private storage: Pick<Storage, "getItem" | "setItem">;
  private lock: Lock;
  constructor(storage: Pick<Storage, "getItem" | "setItem">, lock: Lock) {
    this.storage = storage;
    this.lock = lock;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  read = () => this.snapshot;
  private publish(state: OriveloState, warning = "") {
    this.snapshot = { state, warning };
    this.listeners.forEach((listener) => listener());
  }
  private fail(error: unknown, state = this.snapshot.state) {
    this.offline = true;
    this.pending = [];
    const reason =
      error instanceof SyntaxError
        ? "Saved data is damaged or from another version. Keep a copy before restoring it."
        : error instanceof Error && error.name === "QuotaExceededError"
          ? "Browser storage is full. Free space before reloading."
          : "Browser storage or safe tab synchronization is unavailable. Check site permissions.";
    this.publish(
      state,
      reason +
        " Saved data was left untouched. Changes in this tab are temporary. Copy them before leaving.",
    );
  }
  refresh = () => {
    if (this.offline) return;
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(storageKey);
      const latest = decode(raw);
      if (latest.revision < this.revision) throw new SyntaxError();
      this.revision = latest.revision;
      this.publish(
        this.pending.reduce((state, edit) => edit(state), latest.state),
      );
    } catch (error) {
      this.fail(
        error,
        raw && this.snapshot.state === initialState
          ? salvage(raw)
          : this.snapshot.state,
      );
    }
  };
  update = (edit: Change) => {
    this.publish(edit(this.snapshot.state), this.snapshot.warning);
    if (this.offline) return Promise.resolve();
    this.pending.push(edit);
    return this.flush();
  };
  private async flush() {
    try {
      await this.lock(storageKey, () => {
        if (this.offline || !this.pending.length) return;
        const latest = decode(this.storage.getItem(storageKey));
        if (latest.revision < this.revision) throw new SyntaxError();
        // A guarded edit returns its input if another tab changed its target.
        let conflict = false;
        const state = this.pending.reduce((value, edit) => {
          const next = edit(value);
          if (next === value) conflict = true;
          return next;
        }, latest.state);
        const revision = latest.revision + 1;
        const raw = JSON.stringify({ version: 2, revision, state });
        decode(raw);
        this.storage.setItem(storageKey, raw);
        this.revision = revision;
        this.pending = [];
        this.publish(
          state,
          conflict
            ? "Another tab changed this item. The newer version was kept. Review it before trying again."
            : "",
        );
      });
    } catch (error) {
      this.fail(error);
    }
  }
}
