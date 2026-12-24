/**
 * Orivelo AI — Phase 5.4.1 Authenticated Server ↔ Browser Tool Execution Bridge
 *
 * Allows server-side `@cline/agents` / OpenRouter inference inside `/api/run`
 * to dispatch typed Sandbox tool requests over the active SSE stream, execute
 * them against the user's authoritative browser filesystem, and receive genuine
 * tool results back via authenticated `POST /api/runtime` (`action: "tool_result"`).
 *
 * Security invariants:
 * - Every call is correlated by unique `callId` + `sessionId` + `userId`.
 * - Replies from any other user or stale/unknown session are rejected.
 * - Duplicate replies are ignored idempotently (no double continuation).
 * - Provider credentials never leave the server or enter tool payloads.
 * - Bounded timeouts & AbortSignal cleanup prevent leaked pending promises.
 */

import {
  sandboxToolResponseSchema,
  type SandboxToolName,
  type SandboxToolRequest,
  type SandboxToolResponse,
} from "../lib/sandbox/types.ts";

interface PendingToolCall {
  callId: string;
  sessionId: string;
  userId: string;
  tool: SandboxToolName;
  resolve: (response: SandboxToolResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  createdAt: number;
}

const DEFAULT_TOOL_TIMEOUT_MS = 25_000;

class ServerToolBridge {
  private pending = new Map<string, PendingToolCall>();
  private completedIds = new Set<string>();

  /**
   * Dispatch a typed Sandbox tool request to the browser over SSE and await
   * the authenticated tool result.
   */
  dispatch(
    options: {
      userId: string;
      sessionId: string;
      tool: SandboxToolName;
      input: Record<string, unknown>;
      projectId?: string;
      emit: (event: Record<string, unknown>) => void;
      signal?: AbortSignal;
      timeoutMs?: number;
      idempotencyKey?: string;
    },
  ): Promise<SandboxToolResponse> {
    const callId = crypto.randomUUID();
    const request: SandboxToolRequest = {
      callId,
      sessionId: options.sessionId,
      idempotencyKey: options.idempotencyKey ?? `${options.sessionId}:${callId}`,
      tool: options.tool,
      input: options.input,
      projectId: options.projectId,
      timestamp: Date.now(),
    };

    if (options.signal?.aborted) {
      return Promise.reject(new Error("Tool dispatch cancelled."));
    }

    return new Promise<SandboxToolResponse>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.pending.delete(callId);
        options.signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(new Error(`Tool ${options.tool} cancelled.`));
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(
          new Error(
            `Browser sandbox timed out waiting for tool "${options.tool}".`,
          ),
        );
      }, options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS);

      this.pending.set(callId, {
        callId,
        sessionId: options.sessionId,
        userId: options.userId,
        tool: options.tool,
        createdAt: Date.now(),
        timer,
        resolve: (res) => {
          cleanup();
          resolve(res);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      });

      options.signal?.addEventListener("abort", onAbort, { once: true });

      options.emit({
        event: "tool_call_request",
        stage: `Executing ${options.tool}`,
        toolRequest: request,
      });
    });
  }

  /**
   * Resolve an outstanding tool call with an authenticated result posted by
   * the browser to `POST /api/runtime`.
   */
  resolveResult(
    userId: string,
    rawResult: unknown,
  ): { ok: boolean; status: number; message: string } {
    const parsed = sandboxToolResponseSchema.safeParse(rawResult);
    if (!parsed.success) {
      return { ok: false, status: 400, message: "Malformed tool result payload." };
    }
    const result = parsed.data;
    if (this.completedIds.has(result.callId)) {
      return { ok: true, status: 200, message: "Duplicate tool result ignored." };
    }
    const entry = this.pending.get(result.callId);
    if (!entry) {
      return {
        ok: false,
        status: 404,
        message: "Unknown or expired tool callId.",
      };
    }
    if (entry.userId !== userId || entry.sessionId !== result.sessionId) {
      return {
        ok: false,
        status: 403,
        message: "Unauthorized tool result for this session.",
      };
    }
    if (entry.tool !== result.tool) {
      return {
        ok: false,
        status: 400,
        message: "Tool name mismatch in tool result.",
      };
    }
    this.completedIds.add(result.callId);
    if (this.completedIds.size > 500) {
      const oldest = this.completedIds.values().next().value;
      if (oldest) this.completedIds.delete(oldest);
    }
    entry.resolve(result);
    return { ok: true, status: 200, message: "Tool result accepted." };
  }

  /**
   * Cancel all outstanding tool calls for a disconnected or cancelled session.
   */
  cancelSession(sessionId: string, reason = "Session disconnected") {
    for (const [callId, entry] of this.pending.entries()) {
      if (entry.sessionId === sessionId) {
        this.pending.delete(callId);
        entry.reject(new Error(reason));
      }
    }
  }

  stats() {
    return {
      pending: this.pending.size,
      completedTracked: this.completedIds.size,
    };
  }
}

export const globalToolBridge = new ServerToolBridge();
