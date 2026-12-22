import { z } from "zod";
import { routeIntent } from "./router.ts";
import type { inspect } from "./cortex.ts";

const line = z.string().trim().min(1).max(512);
const list = z.array(line).max(12);
export const planSchema = z.strictObject({
  requirements: list.min(1),
  questions: list,
  files: list,
  dependencies: list,
  risks: list,
  steps: list.min(1),
  acceptance: list.min(1),
  verification: list.min(1),
  complexity: z.enum(["focused", "multi-step", "multi-file"]),
});

const domains: [RegExp, string, string][] = [
  [
    /debug|fix|error|crash|bug|ठीक|त्रुटि|बग|theek/i,
    "Reproduce the failure and isolate the first failing boundary",
    "Add a regression test that fails before the fix and passes afterwards",
  ],
  [
    /mobile|android|ios\b|ऐप|मोबाइल|flutter/i,
    "Map screen transitions and offline state",
    "Check permissions, resume and small screens on the target platform",
  ],
  [
    /website|page|frontend|वेबसाइट|पेज|react|html/i,
    "Map components, loading and error states",
    "Check keyboard access and mobile and desktop layouts",
  ],
  [
    /api\b|backend|server|service|एपीआई|बैकएंड/i,
    "Specify request, response and authorization boundaries",
    "Check success, malformed requests and denied access",
  ],
  [
    /database|sql|schema|डेटाबेस|migration/i,
    "Design schema changes and a rollback path",
    "Test migration and rollback on disposable data and check owner isolation",
  ],
  [
    /refactor|improve|update|सुधार|बदल/i,
    "Capture existing public behavior before changing internals",
    "Compare before and after against existing callers",
  ],
];
export function understand(prompt: string, previous = "", hasFiles = false) {
  const follow =
    /^(continue|also|and |now |it\b|that |add |ise |isme|aur |फिर|इसे|इसमें|आगे)/i.test(
      prompt.trim(),
    );
  const request =
    follow && previous ? previous.slice(-500) + "\n" + prompt : prompt;
  const route = routeIntent(request.replaceAll("\n", " "), { hasFiles });
  const parts = [
    ...new Set(
      request
        .split(/\n|[;।]|\s+(?:and|और|aur)\s+/i)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  return { route, request, parts };
}

export function preparePlan(
  request: string,
  info?: ReturnType<typeof inspect>,
  notes: string[] = [],
) {
  const { parts } = understand(request);
  const requirements = parts.slice(0, 8).map((s) => s.slice(0, 500));
  if (!requirements.length) requirements.push("Clarify the requested change");
  const matches = domains.filter(([pattern]) => pattern.test(request));
  const files = info?.focus ?? [];
  const questions = [];
  const hasStack =
    /\b(?:react|next(?:\.?js)?|vue|svelte|node|python|typescript|javascript|html|css|sql|postgres|supabase|api|flutter|android|ios|tailwind|cloudflare)\b/i.test(
      request,
    );
  if (!files.length && !hasStack)
    questions.push("Which existing project or new stack should this target?");
  if (request.length < 18 && parts.length === 1)
    questions.push("What observable outcome should change?");
  if (parts.length > 8 || parts.some((s) => s.length > 500))
    questions.push(
      "Confirm remaining details from the full request before implementation.",
    );
  if (/error|bug|crash|बग|त्रुटि/i.test(request) && !/:\d+|stack|trace|at\s+\w+/i.test(request))
    questions.push(
      "What input, stack trace and environment reproduce the failure?",
    );
  const checks = matches.map((m) => m[2]);
  const relevantTests = info?.tests.slice(0, 3) ?? [];
  for (const test of relevantTests)
    checks.push("Review and explicitly run " + test + " if standalone");
  const changes = requirements
    .slice(0, Math.max(1, 9 - matches.length - notes.slice(0, 2).length))
    .map(
      (r, i) =>
        "Implement " +
        r.slice(0, 260) +
        (files[i] ? " · inspect " + files[i] : ""),
    );

  return planSchema.parse({
    requirements,
    questions,
    files,
    dependencies: [
      ...new Set([
        ...(info?.frameworks ?? []),
        ...files.flatMap((f) => info?.graph[f] ?? []),
      ]),
    ].slice(0, 12),
    risks: [
      ...(info?.issues ?? []).slice(0, 8),
      "Check downstream callers for regressions",
      ...(/auth|login|database|sql/i.test(request)
        ? ["Check access control and sensitive data handling"]
        : []),
    ],
    steps: [
      "Confirm scope and baseline" + (files.length ? " in " + files[0] : ""),
      ...matches.map((m) => m[1]),
      ...notes.slice(0, 2).map((n) => "Apply project constraint · " + n),
      ...changes,
      "Review the diff against acceptance criteria",
    ],
    acceptance: requirements.map((r) => "Demonstrate " + r.slice(0, 495)),
    verification: [
      ...checks,
      "Review each acceptance criterion against reproducible evidence",
    ],
    complexity:
      info?.complexity === "multi-file" || files.length > 2
        ? "multi-file"
        : requirements.length > 1 || matches.length > 1 || request.length > 220
          ? "multi-step"
          : "focused",
  });
}
