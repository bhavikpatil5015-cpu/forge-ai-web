import { checkResearchAccess } from "@/server/research";
import { verify } from "@/server/verification";
import { identity } from "@/server/auth";
import { body, route, Problem, privateHeaders } from "@/server/security";
import { database, checked } from "@/server/database";
import { readWorkspace } from "@/server/conversations";
import {
  runtime,
  complete,
  context,
  sanitizeErrorMessage,
  type Turn,
} from "@/server/intelligence";
import { job, orchestrate } from "@/server/agent";
import { documentText } from "@/server/files";
import {
  reserve,
  finish,
  checkSearchQuota,
  recordSearchUsage,
} from "@/server/usage";
import {
  appendDurableEvent,
  ensureDurableSession,
  saveDurableCheckpoint,
} from "@/server/runtime-store";
import { globalRuntimeSessions } from "@/lib/engine/session-manager";
export const POST = route(async (req) => {
  const { id, client } = await identity(req);
  const input = await body(req, job);
  if (
    ((input.kind === "team" || input.kind === "workflow") && !input.approved) ||
    (input.kind === "workflow" && !input.steps.length)
  )
    throw new Problem(400, "Approve a valid execution plan first.");
  if (
    (input.kind === "assistant" || input.kind === "agent") &&
    !input.conversation
  )
    throw new Problem(400, "A saved conversation is required.");
  if (input.kind === "team" || input.kind === "workflow") {
    if (!input.project) throw new Problem(400, "A saved project is required.");
    const project = checked(
      await client
        .from(
          input.kind === "team" ? "dev_team_projects" : "automation_workflows",
        )
        .select("title,body")
        .eq("user_id", id)
        .eq("id", input.project)
        .maybeSingle(),
    );
    if (!project) throw new Problem(404, "Project unavailable.");
    input.prompt = [project.title, project.body.brief, project.body.assignments]
      .filter(Boolean)
      .join("\n");
    input.steps = project.body.steps ?? [];
  }
  job.parse(input);
  const { state } = await readWorkspace(client, id);
  let projectLabel = "";
  let history: Turn[] = [];
  if (input.conversation) {
    const chat = state.conversations.find((c) => c.id === input.conversation);
    const index = chat?.messages.findIndex(
      (m) =>
        m.id === input.promptId &&
        m.role === "user" &&
        m.content.trim() === input.prompt,
    );
    if (!chat || index === undefined || index < 0 || chat.mode !== input.kind)
      throw new Problem(409, "Save the conversation before retrying.");
    if (state.shareContext !== false) projectLabel = chat.project ?? "";
    if (state.shareContext !== false)
      history = context(chat.messages.slice(0, index), 8000, input.prompt);
  }
  const pipeline = orchestrate(input, history);
  checkResearchAccess(pipeline.web);
  const provider =
    pipeline.web ? undefined : runtime();
  const requestId = input.request;
  console.info("[orivelo:run] request_validated", {
    requestId,
    kind: input.kind,
    provider: pipeline.web
      ? "research"
      : provider?.openrouter
        ? "openrouter"
        : provider?.kado
          ? "kado"
          : "legacy",
    hasConversation: Boolean(input.conversation),
    fileCount: input.files.length,
    structured: input.structured,
  });
  if (provider?.kado && (input.kind === "team" || input.kind === "workflow"))
    throw new Problem(
      503,
      "Kado supports interactive Assistant and Agent requests. Dev Team and automation execution require a separately approved runtime.",
    );
  const db = database(),
    key = input.request;
  console.info("[orivelo:run] workspace_loaded", {
    requestId: key,
    historyTurns: history.length,
  });
  await reserve(id, key, input.kind);
  console.info("[orivelo:run] usage_reserved", {
    requestId: key,
    kind: input.kind,
  });
  const cancel = new AbortController();
  const signal = AbortSignal.any([
    req.signal,
    cancel.signal,
    AbortSignal.timeout(150000),
  ]);
  const sessionSummary = await ensureDurableSession(
    client,
    id,
    key,
    "orivelo",
    input.project,
    key,
  );
  const localSession = globalRuntimeSessions.getSession(key);
  const combinedSignal = localSession
    ? AbortSignal.any([signal, localSession.controller.signal])
    : signal;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      cancel.abort();
      globalRuntimeSessions.cancelSession(key, "Client disconnected");
    },
    start(controller) {
      let closed = false;
      let seq = sessionSummary.lastSeq;
      void processJob();
      async function processJob() {
        function send(event: object) {
          if (closed || cancel.signal.aborted || req.signal.aborted) return;
          try {
            seq += 1;
            controller.enqueue(
              encoder.encode(
                "data: " +
                  JSON.stringify({
                    seq,
                    sessionId: key,
                    engine: "orivelo",
                    persistenceMode: sessionSummary.persistenceMode,
                    timestamp: Date.now(),
                    ...event,
                  }) +
                  "\n\n",
              ),
            );
          } catch {
            closed = true;
          }
        }
        const heartbeat = setInterval(() => {
          if (!combinedSignal.aborted) send({ heartbeat: true });
        }, 15000);
        try {
          send({
            event: "task_started",
            stage: "Task started",
            capabilities: pipeline.internalPlan.capabilities,
            roles: pipeline.internalPlan.roles,
          });
          void appendDurableEvent(client, key, "task_started", {
            message: "Task started",
            data: { kind: input.kind, capabilities: pipeline.internalPlan.capabilities },
            idempotencyKey: `start:${key}`,
          }).catch(() => {});
          if (history.length > 0) {
            send({
              event: "context_retrieved",
              stage: "Context retrieved",
              turns: history.length,
            });
          }
          if(input.files.length) send({ stage: "Reading attachments" });
          const docs = await Promise.all(
            input.files.map(async (file) =>
              (await documentText(client, id, file)).slice(
                0,
                Math.floor(10000 / input.files.length),
              ),
            ),
          );
          const result = await pipeline.run(
            JSON.stringify([id, input.conversation]),
            docs,
            [state.language, state.instructions, projectLabel]
              .filter(Boolean)
              .join(". "),
            combinedSignal,
            send,
            provider?.kado ?? false,
            async (label, messages, last, step, proposal) => {
              console.info("[orivelo:run] stage_start", {
                requestId: key,
                step,
                stage: label,
              });
              send({ stage: label, step });
              const base = { user_id: id, task_id: key, step };
              const answer = await complete(
                messages,
                combinedSignal,
                () => {},
                input.structured && last,
                id,
                input.model,
              );
              checked(
                await db.from("usage_records").insert({
                  ...base,
                  input_tokens: answer.input,
                  output_tokens: answer.output,
                }),
              );
              combinedSignal.throwIfAborted();
              send({ event: "validation_started", stage: "Validating response" });
              const validated = verify(
                answer.text,
                input.structured && last,
                last ? proposal : undefined,
              );
              if (input.kind !== "assistant")
                checked(
                  await db
                    .from("agent_execution_events")
                    .insert({ ...base, label, result: validated }),
                );
              console.info("[orivelo:run] stage_done", {
                requestId: key,
                step,
                stage: label,
              });
              if (last) send({ delta: validated });
              return validated;
            },
            pipeline.web
              ? {
                  check: () => checkSearchQuota(id),
                  record: () => recordSearchUsage(id, key),
                }
              : undefined,
          );
          combinedSignal.throwIfAborted();
          if (result) send({ delta: result });
          await finish(id, key, "done");
          void saveDurableCheckpoint(client, key, "Run completed", {
            kind: input.kind,
            seq,
          }).catch(() => {});
          void appendDurableEvent(client, key, "task_completed", {
            message: "Completed",
            idempotencyKey: `done:${key}`,
          }).catch(() => {});
          console.info("[orivelo:run] completed", {
            requestId: key,
            kind: input.kind,
          });
          send({ event: "task_completed", done: true });
        } catch (err) {
          const stopped =
            cancel.signal.aborted ||
            req.signal.aborted ||
            Boolean(localSession?.controller.signal.aborted);
          console.error("[orivelo:run] failed", {
            requestId: key,
            kind: input.kind,
            stopped,
            aborted: combinedSignal.aborted,
            isProblem: err instanceof Problem,
            status: err instanceof Problem ? err.status : null,
            errorName: err instanceof Error ? err.name : "UnknownError",
            detail: sanitizeErrorMessage(err),
          });
          await finish(id, key, stopped ? "cancelled" : "failed").catch(
            () => {},
          );
          void appendDurableEvent(
            client,
            key,
            stopped ? "task_cancelled" : "task_failed",
            {
              message: sanitizeErrorMessage(err),
              idempotencyKey: `${stopped ? "cancel" : "fail"}:${key}`,
            },
          ).catch(() => {});
          send({
            event: stopped ? "task_cancelled" : "task_failed",
            error: combinedSignal.aborted
              ? "Generation timed out or was stopped."
              : err instanceof Problem
                ? err.message
                : "Generation failed. Please retry.",
          });
        } finally {
          clearInterval(heartbeat);
          if (!closed && !cancel.signal.aborted) {
            closed = true;
            controller.close();
          }
        }
      }
    },
  });
  return new Response(stream, {
    headers: {
      ...privateHeaders,
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Accel-Buffering": "no",
    },
  });
});
