import {
  createEventDeduplicator,
  events,
  type RuntimeSSEEvent,
} from "./sse.ts";
import type { Job } from "../server/agent";
import type {
  ExecutionTimelineStep,
  TerminalLogEntry,
} from "./cloud-runtime/types.ts";
export type Progress = {
  stage: string;
  content: string;
  site?: string;
  image?: string;
  steps?: string[];
  timeline?: ExecutionTimelineStep[];
  logs?: TerminalLogEntry[];
  previewUrl?: string | null;
  projectId?: string;
  sessionId?: string;
  persistenceMode?: "supabase" | "isolate-memory";
  seq?: number;
};

export interface GenerateOptions {
  sessionId?: string;
  onEvent?: (
    event: RuntimeSSEEvent & {
      persistenceMode?: "supabase" | "isolate-memory";
      toolRequest?: unknown;
    },
  ) => void;
  onToolRequest?: (toolRequest: unknown, signal: AbortSignal) => void | Promise<void>;
}

export async function generateText(
  user: string,
  input: Partial<Job>,
  signal: AbortSignal,
  report: (progress: Progress) => void,
  options?: GenerateOptions,
) {
  signal = AbortSignal.any([signal, AbortSignal.timeout(165000)]);
  const requestId = options?.sessionId ?? crypto.randomUUID();
  const browserTimezone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  })();
  const response = await fetch("/api/run", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", "x-forge-user": user },
    body: JSON.stringify({
      ...input,
      request: requestId,
      clientContext: {
        timezone: browserTimezone,
        ...input.clientContext,
      },
    }),
  });
  if (!response.ok || !response.body)
    throw Error((await response.json()).error || "Unable to start generation.");
  const dedupe = createEventDeduplicator(0);
  let content = "",
    stage = "Starting";
  let site: string | undefined,
    image: string | undefined,
    persistenceMode: "supabase" | "isolate-memory" | undefined;
  const steps: string[] = [];
  for await (const line of events(response.body, signal)) {
    const event = JSON.parse(line) as RuntimeSSEEvent & {
      site?: string;
      image?: string;
      persistenceMode?: "supabase" | "isolate-memory";
      toolRequest?: unknown;
    };
    if (!dedupe.accept(event)) continue;
    if (event.persistenceMode) persistenceMode = event.persistenceMode;
    options?.onEvent?.(event);
    if (event.toolRequest && options?.onToolRequest) {
      void Promise.resolve(options.onToolRequest(event.toolRequest, signal)).catch(
        () => {},
      );
    }
    if (event.error) throw Error(event.error);
    if (event.stage) {
      stage = event.stage;
      steps.push(stage);
      if (event.site && event.site !== site) {
        site = event.site;
        image = undefined;
      }
      if (event.image) image = event.image;
    }
    if (event.delta) content += event.delta;
    if (event.done && content) return content;
    if (event.stage || event.delta) {
      report({
        stage,
        content,
        site,
        image,
        steps: steps.slice(-12),
        sessionId: event.sessionId ?? requestId,
        persistenceMode,
        seq: event.seq,
      });
    }
  }
  throw Error("Stream interrupted. Retry the request.");
}

export async function fetchRuntimeHealth(user: string, signal?: AbortSignal) {
  const response = await fetch("/api/runtime", {
    method: "GET",
    headers: { "x-forge-user": user },
    signal,
  });
  if (!response.ok) return null;
  return (await response.json()) as {
    ok: boolean;
    health?: { active: number; total: number };
    timestamp?: number;
  };
}

export async function replayRuntimeEvents(
  user: string,
  sessionId: string,
  lastSeq = 0,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    sessionId,
    lastSeq: String(Math.max(0, Math.floor(lastSeq))),
  });
  const response = await fetch(`/api/runtime?${params.toString()}`, {
    method: "GET",
    headers: { "x-forge-user": user },
    signal,
  });
  if (!response.ok) return null;
  return (await response.json()) as {
    ok: boolean;
    sessionId: string;
    persistenceMode?: "supabase" | "isolate-memory";
    events?: Array<{ seq: number; type: string; message?: string }>;
  };
}

export async function cancelRuntimeSession(
  user: string,
  sessionId: string,
  reason = "Cancelled by user",
) {
  try {
    await fetch("/api/runtime", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forge-user": user },
      body: JSON.stringify({ action: "cancel", sessionId, reason }),
    });
  } catch {
    // Best-effort server cancellation; AbortSignal already aborts the stream.
  }
}
export function upload(
  user: string,
  file: File,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    if (file.size > 65536 || !file.size || !/\.(txt|csv|md)$/i.test(file.name))
      throw Error("Choose TXT, MD or CSV files up to 64 KiB.");
    const req = new XMLHttpRequest();
    req.open("POST", "/api/files");
    req.timeout = 30000;
    req.setRequestHeader("x-forge-user", user);
    req.setRequestHeader("x-filename", encodeURIComponent(file.name));
    const abort = () => req.abort();
    signal.addEventListener("abort", abort, { once: true });
    req.upload.onprogress = (e) =>
      progress(Math.round((100 * e.loaded) / file.size));
    req.onloadend = () => {
      signal.removeEventListener("abort", abort);
      try {
        const data = JSON.parse(req.responseText);
        if (req.status === 200 && data.id) resolve(data.id);
        else reject(Error(data.error || "Upload rejected."));
      } catch {
        reject(Error("Upload interrupted."));
      }
    };
    req.send(file);
  });
}
