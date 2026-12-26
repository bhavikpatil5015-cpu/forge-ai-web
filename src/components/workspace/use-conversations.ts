import { syntaxWarning } from "@/lib/syntax";
import { type ModelPreference } from "@/lib/models";
import { makeId } from "@/lib/workspace";
import { classifyPrompt } from "@/lib/route-engine";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelRuntimeSession,
  generateText,
  upload,
  type Progress,
} from "@/lib/orivelo-service";
import { UnifiedRuntimeController } from "@/lib/engine/unified-runtime";
import { handleBrowserToolRequest } from "@/lib/sandbox/bridge-client";
import { getLocalProjectFileSummary } from "@/lib/ide/sync-bridge";
import { runDaytonaChatAgent } from "@/lib/daytona-chat-agent";
import type { ChatArtifact, ExecutionTimelineStep } from "@/lib/artifacts";
import {
  AdaptiveStreamBuffer,
  prefersReducedMotion,
} from "@/lib/stream-buffer";
import {
  Pending,
  addPrompt,
  deliver,
  draftKey,
  promptFor,
  type Message,
  type Draft,
  type Conversation,
  type Mode,
  type OriveloState,
} from "@/lib/workspace";

export function useConversations(
  conversations: Conversation[],
  current: Conversation | undefined,
  mode: Mode,
  update: (edit: (s: OriveloState) => OriveloState) => Promise<void>,
  userId: string,
  select: (id: string) => void,
) {
  const [streams, setStreams] = useState<Record<string, Progress>>({});
  const [structured, setStructured] = useState(false);
  const [autoMode, setAutoMode] = useState(true);
  const assistantModelKey = `forge:${userId}:model:assistant`;
  const agentModelKey = `forge:${userId}:model:agent`;
  const loadPref = (k: string): ModelPreference => {
    if (typeof window === "undefined") {
      return { mode: "auto", modelId: "" };
    }
    try {
      const raw = localStorage.getItem(k);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ModelPreference>;
        if (
          (parsed.mode === "auto" ||
            parsed.mode === "free" ||
            parsed.mode === "manual") &&
          typeof parsed.modelId === "string"
        ) {
          return { mode: parsed.mode, modelId: parsed.modelId };
        }
      }
    } catch {
      /* Ignore corrupt preference */
    }
    return { mode: "auto", modelId: "" };
  };
  const [assistantModelPref, setAssistantModelPref] = useState<ModelPreference>(
    () => loadPref(assistantModelKey),
  );
  const [agentModelPref, setAgentModelPref] = useState<ModelPreference>(() =>
    loadPref(agentModelKey),
  );
  const setModelPref = useCallback(
    (target: Mode, pref: ModelPreference) => {
      if (target === "agent") {
        setAgentModelPref(pref);
        try {
          localStorage.setItem(agentModelKey, JSON.stringify(pref));
        } catch {
          /* Ignore storage errors */
        }
      } else {
        setAssistantModelPref(pref);
        try {
          localStorage.setItem(assistantModelKey, JSON.stringify(pref));
        } catch {
          /* Ignore storage errors */
        }
      }
    },
    [assistantModelKey, agentModelKey],
  );
  const activeModelPref = mode === "agent" ? agentModelPref : assistantModelPref;
  const selectedModel =
    !autoMode && activeModelPref.mode === "manual"
      ? activeModelPref.modelId
      : undefined;
  const [pending] = useState(() => new Pending());
  const runtimeRef = useRef<UnifiedRuntimeController | null>(null);
  const buffersRef = useRef<Map<string, AdaptiveStreamBuffer>>(new Map());
  const streamMetaRef = useRef<Map<string, Progress>>(new Map());
  const activeRunRef = useRef<
    Map<string, { promptId: string; original?: Message }>
  >(new Map());
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>());
  const [notice, setNotice] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(false);
  const key = draftKey(current?.id ?? null, mode);
  const draft = drafts.get(key) ?? { text: "", files: [] };
  const flash = useCallback((text: string) => {
    if (!mounted.current) return;
    clearTimeout(timer.current);
    setNotice(text);
    timer.current = setTimeout(() => setNotice(""), 3000);
  }, []);
  useEffect(() => {
    mounted.current = true;
    const controller = new UnifiedRuntimeController({
      userId,
      engine: "orivelo",
    });
    controller.initialize();
    runtimeRef.current = controller;
    const buffers = buffersRef.current;
    const streamMeta = streamMetaRef.current;
    const activeRuns = activeRunRef.current;
    const onVisibility = () => {
      for (const buffer of buffers.values()) {
        buffer.handleVisibilityChange();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      for (const buffer of buffers.values()) {
        buffer.stop();
      }
      buffers.clear();
      streamMeta.clear();
      activeRuns.clear();
      pending.cancelMissing(new Set());
      controller.dispose();
      runtimeRef.current = null;
    };
  }, [pending, userId]);
  useEffect(() => {
    const ids = new Set(conversations.map((c) => c.id));
    pending.cancelMissing(ids);
  }, [conversations, pending]);
  function edit(change: Partial<Draft>) {
    setDrafts((previous) =>
      new Map(previous).set(key, { ...draft, ...change }),
    );
  }
  const discard = useCallback((id: string) => {
    setDrafts((previous) => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }, []);
  const generate = useCallback(
    async function generate(
      id: string,
      prompt: Message,
      signal: AbortSignal,
      original?: Message,
      files: File[] = [],
      saved?: Promise<void>,
      resolvedMode?: Mode,
    ) {
      setBusy((s) => new Set(s).add(id));
      let finalStage = "Failed";
      let delivered = false;
      activeRunRef.current.set(id, { promptId: prompt.id, original });
      const initialMeta: Progress = { stage: "Starting", content: "" };
      streamMetaRef.current.set(id, initialMeta);
      setStreams((old) => ({
        ...old,
        [id]: initialMeta,
      }));
      const prevBuffer = buffersRef.current.get(id);
      if (prevBuffer) prevBuffer.stop();
      let resolveDrain: (() => void) | null = null;
      const buffer = new AdaptiveStreamBuffer({
        reducedMotion: prefersReducedMotion(),
        onUpdate: (rendered) => {
          if (!mounted.current || signal.aborted) return;
          const meta = streamMetaRef.current.get(id) ?? {
            stage: "Responding",
            content: "",
          };
          const next = { ...meta, content: rendered };
          streamMetaRef.current.set(id, next);
          setStreams((old) => ({ ...old, [id]: next }));
        },
        onComplete: () => {
          resolveDrain?.();
          resolveDrain = null;
        },
      });
      buffersRef.current.set(id, buffer);
      const waitForDrain = (finalText: string) =>
        new Promise<void>((resolve) => {
          if (signal.aborted || !mounted.current) {
            resolve();
            return;
          }
          resolveDrain = resolve;
          buffer.complete(finalText);
        });
      try {
        const report = (status: Progress) => {
          if (signal.aborted) return;
          const currentMeta = streamMetaRef.current.get(id);
          const nextMeta: Progress = {
            ...status,
            content: currentMeta?.content ?? "",
          };
          streamMetaRef.current.set(id, nextMeta);
          const metaChanged =
            !currentMeta ||
            currentMeta.stage !== nextMeta.stage ||
            currentMeta.site !== nextMeta.site ||
            currentMeta.image !== nextMeta.image ||
            (currentMeta.steps?.length ?? 0) !== (nextMeta.steps?.length ?? 0) ||
            (currentMeta.logs?.length ?? 0) !== (nextMeta.logs?.length ?? 0) ||
            currentMeta.timeline !== nextMeta.timeline ||
            currentMeta.previewUrl !== nextMeta.previewUrl;
          if (metaChanged) {
            setStreams((old) => ({ ...old, [id]: nextMeta }));
          }
          if (status.content) {
            buffer.push(status.content);
          }
        };
        await saved;
        signal.throwIfAborted();
        const fileIds = prompt.fileIds?.slice() ?? [];
        for (const file of files) {
          const fileId = await upload(userId, file, signal, (percent) =>
            report({
              stage: "Uploading " + file.name + " · " + percent + "%",
              content: "",
            }),
          );
          fileIds.push(fileId);
          const uploaded = [...fileIds];
          await update((s) => ({
            ...s,
            conversations: s.conversations.map((c) =>
              c.id === id
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === prompt.id ? { ...m, fileIds: uploaded } : m,
                    ),
                  }
                : c,
            ),
          }));
        }
        const requestId = crypto.randomUUID();
        const runtime = runtimeRef.current;
        runtime?.startSession("orivelo", requestId);
        runtime?.recordEvent("task_started", {
          sessionId: requestId,
          message: `Started ${resolvedMode ?? current?.mode ?? mode} run`,
        });
        const onAbortRuntime = () => {
          runtime?.cancel("Cancelled by user", requestId);
          void cancelRuntimeSession(userId, requestId, "Cancelled by user");
        };
        signal.addEventListener("abort", onAbortRuntime, { once: true });
        const convProjectId =
          current?.project ||
          `proj_${id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`;
        const localProjSummary = getLocalProjectFileSummary(userId, convProjectId);
        const promptCheck = classifyPrompt({
          prompt: prompt.content,
          hasFiles: fileIds.length > 0,
          hasActiveProject: localProjSummary.count > 0,
          projectFileCount: localProjSummary.count,
        });
        const isActionableDev =
          !promptCheck.isCodeQuestionOnly &&
          !promptCheck.requiresResearch &&
          promptCheck.pipeline === "agent" &&
          [
            "software_development",
            "project_modification",
            "debugging",
            "multi_step_dev",
            "code_generation",
          ].includes(promptCheck.category);

        let cloudArtifacts: ChatArtifact[] | undefined;
        let cloudTimeline: ExecutionTimelineStep[] | undefined;
        const ranDaytonaAgent = isActionableDev && !structured;

        const generated = ranDaytonaAgent
          ? await runDaytonaChatAgent({
              userId,
              conversationId: id,
              sessionId: requestId,
              projectId: convProjectId,
              prompt: prompt.content,
              signal,
              model: selectedModel,
              onApprovalRequired: async ({ detail }) =>
                typeof window !== "undefined"
                  ? window.confirm(`Orivelo Agent approval required:\n\n${detail}`)
                  : false,
              onProgress: (p) => {
                report({
                  stage: p.stage,
                  content: "",
                  steps: p.steps,
                  timeline: p.timeline,
                  logs: p.logs,
                  previewUrl: p.previewUrl,
                  projectId: p.projectId,
                  sessionId: requestId,
                });
              },
            })
              .then((res) => {
                cloudArtifacts = res.artifacts;
                cloudTimeline = res.timeline;
                return res.text;
              })
              .finally(() => {
                signal.removeEventListener("abort", onAbortRuntime);
              })
          : await generateText(
          userId,
          {
            kind: resolvedMode ?? current?.mode ?? mode,
            prompt: prompt.content,
            conversation: id,
            promptId: prompt.id,
            files: fileIds,
            structured,
            automatic: autoMode,
            sandboxCapable: false,
            model: selectedModel,
            clientContext: {
              projectId: localProjSummary.count > 0 ? convProjectId : undefined,
              projectName: localProjSummary.projectName ?? undefined,
              projectFileCount: localProjSummary.count,
            },
          },
          signal,
          report,
          {
            sessionId: requestId,
            onToolRequest: async (toolRequest, reqSignal) => {
              await handleBrowserToolRequest({
                userId,
                rawRequest: toolRequest,
                signal: reqSignal,
                onStatus: (stage) => {
                  if (!reqSignal.aborted) {
                    setStreams((old) => ({
                      ...old,
                      [id]: {
                        ...(old[id] ?? { content: "" }),
                        stage,
                        steps: [...(old[id]?.steps ?? []).slice(-11), stage],
                      },
                    }));
                  }
                },
              });
            },
            onEvent: (ev) => {
              if (ev.stage) {
                runtime?.recordEvent("tool_executed", {
                  sessionId: requestId,
                  externalSeq: ev.seq,
                  message: ev.stage,
                  data: { persistenceMode: ev.persistenceMode },
                });
              } else if (ev.heartbeat) {
                runtime?.recordHeartbeat(requestId);
              }
            },
          },
        ).finally(() => {
          signal.removeEventListener("abort", onAbortRuntime);
        });
        runtime?.recordEvent("task_completed", {
          sessionId: requestId,
          message: "Response completed",
        });
        runtime?.saveCheckpoint(
          "Response completed",
          { conversationId: id, promptId: prompt.id },
          requestId,
        );
        if (signal.aborted) return;
        const content =
          structured || ranDaytonaAgent
            ? generated
            : generated + (await syntaxWarning(generated));
        if (signal.aborted) return;
        // Smoothly finish draining buffered content before committing to the message list
        // so there is zero flash, raw-text swap, or component jump on completion.
        if (!structured && content.trim()) {
          await waitForDrain(content);
          if (signal.aborted) return;
        } else {
          buffer.flush();
        }
        const answer: Message = {
          id: makeId(),
          role: "assistant",
          content,
          createdAt: Date.now(),
          replyTo: prompt.id,
          ...(cloudArtifacts?.length ? { artifacts: cloudArtifacts } : {}),
          ...(cloudTimeline?.length ? { executionTimeline: cloudTimeline } : {}),
        };
        finalStage = "Completed";
        delivered = true;
        await update((state) => {
          const next = deliver(state, id, answer, original);
          if (!ranDaytonaAgent) return next;
          return {
            ...next,
            conversations: next.conversations.map((c) =>
              c.id === id && !c.project ? { ...c, project: convProjectId } : c,
            ),
          };
        });
      } catch (error) {
        if (!signal.aborted) {
          const partial = buffer.stop().trim();
          const msg = error instanceof Error ? error.message : "Response failed.";
          flash((original ? "Original response preserved. " : "") + msg);
          if (!original) {
            const failureAnswer: Message = {
              id: makeId(),
              role: "assistant",
              content: partial
                ? `${partial}\n\n*Connection interrupted — partial response preserved.*`
                : `**Execution failed**\n\n${msg}\n\nCheck the error above and retry once resolved.`,
              createdAt: Date.now(),
              replyTo: prompt.id,
            };
            delivered = true;
            await update((state) => deliver(state, id, failureAnswer));
          }
        }
      } finally {
        const activeBuffer = buffersRef.current.get(id);
        if (activeBuffer === buffer) {
          buffer.stop();
          buffersRef.current.delete(id);
        }
        streamMetaRef.current.delete(id);
        activeRunRef.current.delete(id);
        pending.finish(id, signal);
        if (mounted.current)
          setStreams((old) => {
            const next = { ...old };
            if (
              !delivered &&
              (old[id]?.site ||
                old[id]?.steps?.some((s) => s.startsWith("Planned ")))
            ) {
              next[id] = {
                ...old[id],
                stage: signal.aborted ? "Cancelled" : finalStage,
                content: "",
              };
              const inactive = Object.keys(next).filter(
                (k) =>
                  k !== id &&
                  ["Completed", "Cancelled", "Failed"].includes(next[k].stage),
              );
              for (const k of inactive.slice(0, -2)) delete next[k];
            } else delete next[id];
            return next;
          });
        if (mounted.current)
          setBusy((s) => {
            const next = new Set(s);
            next.delete(id);
            return next;
          });
      }
    },
    [
      current?.mode,
      current?.project,
      mode,
      update,
      flash,
      pending,
      userId,
      structured,
      autoMode,
      selectedModel,
    ],
  );
  const submitting = useRef(false);
  function handleSend(text = draft.text) {
    const content = text.trim();
    if (!content || submitting.current) return;
    if (current && busy.has(current.id)) return;
    if (content.length > 12000 || draft.files.length > 3)
      return flash("Use at most 12,000 characters and three attachments.");
    if (
      draft.files.some(
        (file) =>
          !file.size ||
          file.size > 65536 ||
          !/^([\p{L}\p{N}_ -]{1,100})\.(txt|csv|md)$/iu.test(file.name),
      )
    )
      return flash(
        "Choose nonempty TXT, MD or CSV files with simple names up to 64 KiB.",
      );
    const lastMessage = current?.messages.at(-1);
    const sameAttachmentNames =
      (lastMessage?.attachments ?? []).join(",") ===
      draft.files.map((f) => f.name).join(",");
    if (
      current &&
      lastMessage?.role === "user" &&
      lastMessage.content.trim() === content &&
      sameAttachmentNames
    ) {
      const signal = pending.begin(current.id);
      if (!signal) return;
      discard(key);
      void generate(current.id, lastMessage, signal, undefined, draft.files);
      return;
    }
    const classification =
      !current && autoMode
        ? classifyPrompt({
            prompt: content,
            hasFiles: draft.files.length > 0,
            conversationTurns: 0,
          })
        : null;
    const effectiveMode: Mode =
      current?.mode ?? classification?.pipeline ?? mode;
    const id = current?.id ?? makeId();
    const signal = pending.begin(id);
    if (!signal) return;
    submitting.current = true;
    setTimeout(() => {
      submitting.current = false;
    }, 250);
    const prompt: Message = {
      id: makeId(),
      role: "user",
      content,
      createdAt: Date.now(),
      attachments: draft.files.map((f) => f.name),
    };
    const saved = update((s) =>
      addPrompt(s, id, effectiveMode, prompt, !current),
    );
    select(id);
    discard(key);
    void generate(
      id,
      prompt,
      signal,
      undefined,
      draft.files,
      saved,
      effectiveMode,
    );
  }
  const regenerate = useCallback(
    (response: Message) => {
      if (!current) return;
      const prompt = promptFor(current.messages, response);
      if (!prompt) return flash("The original prompt is unavailable.");
      const signal = pending.begin(current.id);
      if (signal) void generate(current.id, prompt, signal, response);
    },
    [current, pending, flash, generate],
  );
  const retry = useCallback(
    (prompt: Message, edit = false) => {
      if (!current) return;
      const index = current.messages.findIndex((m) => m.id === prompt.id);
      if (index < 0) return;
      const content = edit
        ? window.prompt("Edit message", prompt.content)?.trim()
        : prompt.content;
      if (!content || content.length > 12000) return;
      if (
        index < current.messages.length - 1 &&
        !window.confirm("Replace this message and its later replies?")
      )
        return;
      const signal = pending.begin(current.id);
      if (!signal) return;
      if (!edit && index === current.messages.length - 1) {
        void generate(current.id, prompt, signal);
        return;
      }
      const replacement = {
        ...prompt,
        content,
        id: makeId(),
        createdAt: Date.now(),
      };
      const saved = update((s) => {
        const latest = s.conversations.find((c) => c.id === current.id);
        if (
          JSON.stringify(latest?.messages) !== JSON.stringify(current.messages)
        )
          return s;
        return {
          ...s,
          conversations: s.conversations.map((c) =>
            c.id === current.id
              ? {
                  ...c,
                  messages: [...c.messages.slice(0, index), replacement],
                  updatedAt: replacement.createdAt,
                }
              : c,
          ),
        };
      });
      void generate(current.id, replacement, signal, undefined, [], saved);
    },
    [current, pending, generate, update],
  );
  const stop = useCallback(() => {
    if (!current) return;
    const id = current.id;
    const buffer = buffersRef.current.get(id);
    const rendered = buffer ? buffer.stop().trim() : "";
    const meta = activeRunRef.current.get(id);
    pending.stop(id);
    if (rendered && meta && !meta.original) {
      const partialAnswer: Message = {
        id: makeId(),
        role: "assistant",
        content: rendered,
        createdAt: Date.now(),
        replyTo: meta.promptId,
      };
      void update((state) => deliver(state, id, partialAnswer));
    }
  }, [current, pending, update]);
  return {
    progress: current ? streams[current.id] : undefined,
    stop,
    retry,
    structured,
    setStructured,
    autoMode,
    setAutoMode,
    selectedModel,
    assistantModelPref,
    agentModelPref,
    setModelPref,
    draft,
    edit,
    discard,
    clearDrafts: () => setDrafts(new Map()),
    handleSend,
    regenerate,
    busy: !!current && busy.has(current.id),
    notice,
    flash,
  };
}
export type Chat = ReturnType<typeof useConversations>;
