/**
 * Orivelo AI — Phase 5.4.1 Browser Tool Bridge Client
 *
 * Receives authenticated `tool_call_request` events from `/api/run`,
 * executes them sequentially against the user's shared `SandboxEngine`,
 * and submits genuine results back to `POST /api/runtime`.
 */

import { getSharedSandboxEngine } from "./engine.ts";
import {
  sandboxToolRequestSchema,
  type SandboxToolRequest,
  type SandboxToolResponse,
} from "./types.ts";

export interface HandleToolRequestOptions {
  userId: string;
  rawRequest: unknown;
  signal?: AbortSignal;
  onOpenStudio?: () => void;
  onStatus?: (message: string) => void;
}

export async function handleBrowserToolRequest(
  options: HandleToolRequestOptions,
): Promise<SandboxToolResponse | null> {
  const parsed = sandboxToolRequestSchema.safeParse(options.rawRequest);
  if (!parsed.success) return null;
  const request: SandboxToolRequest = parsed.data;

  const engine = getSharedSandboxEngine(options.userId);
  await engine.initialize();

  // Keep in sync with any manual edits in Code Studio before running a tool.
  engine.fs.syncFromStorage();

  options.onStatus?.(`Sandbox · ${request.tool}`);

  // Phase 6.1.1: Never auto-redirect users to Code Studio.
  // Chat remains the primary interface; Code Studio stays manual until Phase 6.2.

  const response = await engine.executeTool(request, options.signal);

  // Post the genuine result back to the authenticated server runtime bridge.
  try {
    await fetch("/api/runtime", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forge-user": options.userId,
      },
      body: JSON.stringify({
        action: "tool_result",
        sessionId: request.sessionId,
        toolResult: response,
      }),
      signal: options.signal,
    });
  } catch {
    // Stream cancellation or disconnect will clean up server-side.
  }

  return response;
}
