import { researchPlan, research } from "./research.ts";
import type { Activity } from "./browser.ts";
import { understand, preparePlan } from "../lib/planning.ts";
import { routeInternalCapabilities } from "../lib/internal-router.ts";
import { classifyPrompt, type PromptClassification } from "../lib/route-engine.ts";
import {
  buildOriveloSystemPrompt,
  type VerifiedToolStatus,
} from "../lib/system-context.ts";
import { Problem } from "./security.ts";

import { team } from "./team.ts";
import { z } from "zod";
import type { Turn } from "./intelligence.ts";
export const job = z.object({
  request: z.uuid(),
  project: z.uuid().optional(),
  kind: z.enum(["assistant", "agent", "team", "workflow"]),
  prompt: z.string().trim().min(1).max(12000),
  conversation: z.string().max(128).optional(),
  promptId: z.string().max(128).optional(),
  files: z.array(z.uuid()).max(3).default([]),
  steps: z.array(z.string().trim().min(1).max(800)).max(5).default([]),
  approved: z.boolean().default(false),
  automatic: z.boolean().optional(),
  sandboxCapable: z.boolean().optional(),
  structured: z.boolean().default(false),
  model: z.string().trim().min(3).max(120).optional(),
  clientContext: z
    .object({
      timezone: z.string().max(80).optional(),
      projectId: z.string().max(120).optional(),
      projectName: z.string().max(120).optional(),
      projectFileCount: z.number().int().min(0).max(5000).optional(),
      ideViewOpen: z.boolean().optional(),
    })
    .optional(),
});
export type Job = z.infer<typeof job>;
export type AgentTaskStatus =
  | "queued"
  | "planning"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "cancelled"
  | "failed";
// Only a validated user request can select a tool. No model-driven dispatch.
export function orchestrate(
  input: Job,
  history: Turn[],
  options?: {
    classification?: PromptClassification;
    toolStatus?: VerifiedToolStatus;
  },
) {
  const decision = understand(
    input.prompt,
    history.findLast((t) => t.role === "user")?.content,
    input.files.length > 0,
  );
  const classification =
    options?.classification ??
    classifyPrompt({
      prompt: input.prompt,
      hasFiles: input.files.length > 0,
      hasActiveProject: Boolean(input.project),
      conversationTurns: history.length,
      structuredOutput: input.structured,
    });
  const web = researchPlan(input);
  if (
    input.automatic &&
    input.conversation &&
    (input.kind === "assistant" || input.kind === "agent")
  )
    input.kind = classification.pipeline;
  const development =
    input.kind === "agent" &&
    (decision.route.intent === "development" ||
      classification.category === "software_development" ||
      classification.category === "debugging" ||
      classification.category === "project_modification" ||
      classification.category === "multi_step_dev");
  const internalPlan = routeInternalCapabilities(input.prompt, {
    hasProject: Boolean(input.project),
    hasAttachments: input.files.length > 0,
  });
  return {
    web,
    classification,
    internalPlan,
    async run(
      scope: string,
      docs: string[],
      preferences: string,
      signal: AbortSignal,
      send: Activity,
      managed: boolean,
      step: Parameters<typeof execute>[5],
      searchQuota?: {
        check: () => Promise<void>;
        record: () => Promise<void>;
      },
    ) {
      if (web)
        return research(
          web,
          scope,
          input.structured,
          signal,
          send,
          undefined,
          searchQuota,
        );
      if (development)
        send({ stage: "Understanding requirements and preparing plan" });
      else if (internalPlan.statuses.length > 0)
        send({ stage: internalPlan.statuses[0] });
      const proposal = development ? preparePlan(decision.request) : undefined;
      await execute(
        input,
        history,
        docs,
        preferences,
        signal,
        step,
        managed,
        proposal,
        internalPlan,
        options?.toolStatus,
      );
    },
  };
}

export { tools as toolRegistry } from "../lib/tools.ts";
export function stages(input: Job): readonly (readonly [string, string])[] {
  switch (input.kind) {
    case "assistant":
      return [["Assistant", "Answer the request."]];
    case "team":
      return team;
    case "agent":
      return [
        ["Analysis", "Identify requirements, assumptions and constraints."],
        [
          "Planning",
          "Decompose the request into ordered subtasks with acceptance criteria.",
        ],
        [
          "Execution",
          "Work through each planned subtask in order using text and reasoning only.",
        ],
        [
          "Verification",
          "Check the draft against the criteria. Identify errors and uncertainties.",
        ],
        [
          "Result",
          "Provide a final Markdown report with Summary, Deliverables, Verification and Limitations.",
        ],
      ];
    case "workflow":
      if (!input.approved || !input.steps.length)
        throw Error("Approval required");
      return input.steps.map((step, i) => ["Step " + (i + 1), step] as const);
  }
}
export async function execute(
  input: Job,
  history: Turn[],
  documents: string[],
  preferences: string,
  signal: AbortSignal,
  run: (
    label: string,
    messages: Turn[],
    last: boolean,
    index: number,
    proposal?: ReturnType<typeof preparePlan>,
  ) => Promise<string>,
  managedKado = false,
  proposal?: ReturnType<typeof preparePlan>,
  internalPlan?: ReturnType<typeof routeInternalCapabilities>,
  toolStatus?: VerifiedToolStatus,
) {
  // Kado is intended for interactive, everyday assistance rather than heavy
  // coding-agent loops. Produce a useful plan and response in one bounded turn.
  const plan =
    (managedKado || input.automatic) && input.kind === "agent"
      ? ([
          [
            "Plan and response",
            "Identify the goal, outline actionable steps, answer or draft the requested deliverable, and state what still requires human action. Use text only. Do not claim external execution.",
          ],
        ] as const)
      : stages(input);
  const skillContext = internalPlan?.skills.length
    ? " " +
      internalPlan.skills
        .map((s) => `${s.label}: ${s.instruction}`)
        .join(" ")
    : "";
  let result = "";
  const shared: string[] = [];
  for (const [i, [label, task]] of plan.entries()) {
    signal.throwIfAborted();
    const last = i === plan.length - 1;
    const system = buildOriveloSystemPrompt({
      mode: input.kind,
      prompt: input.prompt,
      timezone: input.clientContext?.timezone,
      tools: toolStatus ?? {
        e2bConfigured: Boolean(process.env.E2B_API_KEY?.trim()),
        tavilyConfigured: Boolean(process.env.TAVILY_API_KEY?.trim()),
        browserEnabled: process.env.ORIVELO_BROWSER_FREE === "1",
        supabaseConfigured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()),
        codeGraphAvailable: true,
        selfHealAvailable: true,
        ideAvailable: true,
        activeProjectName: input.clientContext?.projectName ?? null,
        activeProjectFileCount: input.clientContext?.projectFileCount ?? 0,
        ideViewOpen: input.clientContext?.ideViewOpen,
      },
      skillContext,
      structured: input.structured && last,
      textOnlyTurn: true,
    });
    const messages: Turn[] = [
      { role: "system", content: system },
      ...history,
      {
        role: "user",
        content: JSON.stringify({
          request: input.prompt,
          preferences,
          documents,
          proposal,
          previous: shared,
          role: label,
          task,
        }),
      },
    ];
    for (let attempt = 0; ; attempt++) {
      try {
        result = await run(label, messages, last, i, proposal);
        break;
      } catch (err) {
        if (
          attempt === 0 &&
          !signal.aborted &&
          err instanceof Problem &&
          (err.status === 502 || err.status === 503 || err.status === 504)
        ) {
          continue;
        }
        throw err;
      }
    }
    signal.throwIfAborted();
    shared.push(label + ": " + result.slice(0, 2200));
  }
  return result;
}
