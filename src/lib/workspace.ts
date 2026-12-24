import type { ChatArtifact, ExecutionTimelineStep } from "./cloud-runtime/types";

export type Role = "user" | "assistant";
export type Message = {
  id: string;
  role: Role;
  content: string;
  createdAt: number;
  attachments?: string[];
  fileIds?: string[];
  replyTo?: string;
  artifacts?: ChatArtifact[];
  executionTimeline?: ExecutionTimelineStep[];
};
export type Conversation = {
  id: string;
  title: string;
  mode: "assistant" | "agent";
  messages: Message[];
  updatedAt: number;
  project?: string;
  pinned?: boolean;
};
export type Task = { id: string; title: string; owner: string; done: boolean };
export type OriveloState = {
  language?: string;
  instructions?: string;
  shareContext?: boolean;
  conversations: Conversation[];
  tasks: Task[];
  theme: "light" | "dark";
  name: string;
};
export const defaultTasks: Task[] = [
  {
    id: "1",
    title: "Define scope and success criteria",
    owner: "Team Leader",
    done: true,
  },
  {
    id: "2",
    title: "Map the system architecture",
    owner: "Architect",
    done: false,
  },
  {
    id: "3",
    title: "Create interface direction",
    owner: "UI/UX Designer",
    done: false,
  },
  { id: "4", title: "Implement the solution", owner: "Developer", done: false },
  {
    id: "5",
    title: "Validate flows and edge cases",
    owner: "Tester",
    done: false,
  },
  {
    id: "6",
    title: "Inspect and resolve issues",
    owner: "Debugger",
    done: false,
  },
  {
    id: "7",
    title: "Review quality and readiness",
    owner: "Code Reviewer",
    done: false,
  },
];
export const initialState: OriveloState = {
  conversations: [],
  tasks: defaultTasks,
  theme: "dark",
  name: "Guest",
};
export type Mode = Conversation["mode"];
export type View =
  | Mode
  | "studio"
  | "team"
  | "lab"
  | "operations"
  | "skills"
  | "settings"
  | "profile";
export type Update = (fn: (s: OriveloState) => OriveloState) => void;
export type Draft = { text: string; files: File[] };

export function selection(state: OriveloState, id: string | null, mode: Mode) {
  const current = state.conversations.find((c) => c.id === id);
  return { id: current?.id ?? null, mode: current?.mode ?? mode };
}

const VALID_VIEWS: ReadonlySet<string> = new Set<View>([
  "assistant",
  "agent",
  "studio",
  "team",
  "lab",
  "operations",
  "skills",
  "settings",
  "profile",
]);

export function isView(value: unknown): value is View {
  return typeof value === "string" && VALID_VIEWS.has(value);
}

export function restoreSelection(
  state: OriveloState,
  sources: {
    urlView?: string | null;
    urlChat?: string | null;
    sessionView?: string | null;
    sessionChat?: string | null;
    localView?: string | null;
    localChat?: string | null;
  },
): { id: string | null; view: View } {
  const rawChat =
    sources.urlChat || sources.sessionChat || sources.localChat || null;
  const rawView =
    sources.urlView || sources.sessionView || sources.localView || null;
  const current = rawChat
    ? state.conversations.find((c) => c.id === rawChat)
    : undefined;
  if (current) {
    // Allow non-chat views (e.g., settings/profile) to keep context if explicitly chosen,
    // otherwise restore the conversation's own mode.
    const view: View =
      rawView === "settings" || rawView === "profile" ? rawView : current.mode;
    return { id: current.id, view };
  }
  const view: View = isView(rawView) ? rawView : "assistant";
  return { id: null, view };
}
export function makeId() {
  // randomUUID requires a secure context. Local HTTP previews still need IDs.
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
}
export function draftKey(id: string | null, mode: Mode) {
  return id ?? "new:" + mode;
}
export function promptFor(messages: Message[], response: Message) {
  const index = messages.findIndex((m) => m.id === response.id);
  return messages
    .slice(0, index)
    .reverse()
    .find(
      (m) =>
        m.role === "user" && (!response.replyTo || m.id === response.replyTo),
    );
}
export function addPrompt(
  state: OriveloState,
  id: string,
  mode: Mode,
  message: Message,
  isNew: boolean,
) {
  if (
    !isNew &&
    !state.conversations.some((c) => c.id === id && c.mode === mode)
  )
    return state;
  if (
    state.conversations.some(
      (c) =>
        c.id === id && (isNew || c.messages.some((m) => m.id === message.id)),
    )
  )
    return state;
  if (isNew)
    return {
      ...state,
      conversations: [
        {
          id,
          title: message.content.slice(0, 42),
          mode,
          messages: [message],
          updatedAt: message.createdAt,
        },
        ...state.conversations,
      ],
    };
  return {
    ...state,
    conversations: state.conversations.map((c) =>
      c.id === id && c.mode === mode
        ? {
            ...c,
            messages: [...c.messages, message],
            updatedAt: Math.max(c.updatedAt, message.createdAt),
          }
        : c,
    ),
  };
}
export function deliver(
  state: OriveloState,
  id: string,
  answer: Message,
  original?: Message,
) {
  const current = state.conversations.find((c) => c.id === id);
  if (!current || current.messages.some((m) => m.id === answer.id))
    return state;
  const messages = current.messages.slice();
  const index = messages.findIndex(
    (m) => m.id === answer.replyTo && m.role === "user",
  );
  if (index < 0) return state;
  if (original) {
    const target = messages.findIndex(
      (m) =>
        m.id === original.id &&
        m.createdAt === original.createdAt &&
        m.content === original.content,
    );
    if (target <= index || promptFor(messages, original)?.id !== answer.replyTo)
      return state;
    messages[target] = answer;
  } else messages.splice(index + 1, 0, answer);
  return {
    ...state,
    conversations: state.conversations.map((c) =>
      c === current
        ? { ...c, messages, updatedAt: Math.max(c.updatedAt, answer.createdAt) }
        : c,
    ),
  };
}
export function togglePin(state: OriveloState, id: string): OriveloState {
  return {
    ...state,
    conversations: state.conversations.map((c) =>
      c.id === id ? { ...c, pinned: !c.pinned } : c,
    ),
  };
}
export function setConversationProject(
  state: OriveloState,
  id: string,
  project: string | undefined,
): OriveloState {
  const clean = project?.trim() || undefined;
  return {
    ...state,
    conversations: state.conversations.map((c) =>
      c.id === id ? { ...c, project: clean } : c,
    ),
  };
}
export async function copyResponse(content: string) {
  try {
    await navigator.clipboard.writeText(content);
    return "Copied response";
  } catch {
    return "Copy failed. Select the text and copy it manually.";
  }
}
export class Pending {
  private active = new Map<string, AbortController>();
  stop(id: string) {
    this.active.get(id)?.abort();
  }
  begin(id: string) {
    if (this.active.has(id)) return;
    const controller = new AbortController();
    this.active.set(id, controller);
    return controller.signal;
  }
  finish(id: string, signal: AbortSignal) {
    if (this.active.get(id)?.signal === signal) this.active.delete(id);
  }
  cancelMissing(ids: Set<string>) {
    for (const [id, controller] of this.active)
      if (!ids.has(id)) {
        controller.abort();
        this.active.delete(id);
      }
  }
}
