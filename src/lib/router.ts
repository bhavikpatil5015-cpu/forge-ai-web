/**
 * Orivelo Cortex — Deterministic Automatic Intent Router
 *
 * Classifies user prompts instantaneously with zero extra model calls.
 * Supports English, Hindi (Devanagari), and Hinglish requests.
 *
 * Provider honesty rule:
 * - "development" intent never routes autonomous coding loops through Kado.
 * - On the web runtime (no remote shell/coding provider), "development" maps
 *   to bounded text-only "agent" planning with a clear hint to use Code Studio.
 */

import type { Mode } from "./workspace.ts";
import { solveMathPrompt } from "./math.ts";

export type IntentRoute = "assistant" | "agent" | "development";

export interface RouteDecision {
  intent: IntentRoute;
  /** Actual workspace mode sent to the authorized server runtime. */
  executionMode: Mode;
  /** Short human-readable label for compact UI badges. */
  label: string;
  /** Concise reason for the routing decision (deterministic, no hidden CoT). */
  reason: string;
  /** True when the prompt looks like software engineering work best paired with Code Studio. */
  suggestStudio: boolean;
}

const DEVELOPMENT_PATTERNS: RegExp[] = [
  /\b(?:build|create|develop|fix|design|implement|improve|add)\b.*\b(?:mobile|service|microservice|login|dashboard|auth|flutter|android|ios|postgres|ui)\b/i,
  /(?:मोबाइल|सर्वर|लॉगिन|पेज|API|ऐप|वेबसाइट|डेटाबेस).{0,50}(?:बनाएं|बनाएँ|बनाना|जोड़|सुधार|बनाओ|ठीक)/iu,
  /\b(?:app|api|website|database|login|server|bug|code)\b.*\b(?:bana(?:na|o)?|jodo|sudhar|chahiye|fix|karna)\b/i,
  // English engineering / app / debugging / refactoring
  /\b(build|create|develop|implement|code|scaffold|fix|debug|refactor|migrate|deploy|optimize|patch|unit test|integration test|typecheck|lint)\b.*\b(app|website|web\s*app|site|page|landing|component|api|backend|frontend|server|route|endpoint|database|sql|schema|migration|bug|error|crash|build|test|module|repo|project|script|function|hook|css|html|typescript|javascript|python|next\.?js|react)\b/i,
  /\b(code\s*studio|stack\s*trace|traceback|typeerror|syntaxerror|referenceerror|null\s*pointer|undefined\s+is\s+not|hydration\s+error|cors\s+error|build\s+failed|npm\s+run|pnpm\s+(?:build|test|lint|dev)|cloudflare\s+workers|open\s*next|wrangler|supabase\s+rls)\b/i,
  // Hinglish development requests
  /\b(website|app|code|bug|error|backend|frontend|api|component|project|page)\b.*\b(banao|banado|bna|bana\s+do|fix\s+karo|theek\s+karo|thik\s+karo|debug\s+karo|update\s+karo|refactor\s+karo|test\s+karo|likh\s+do)\b/i,
  /\b(banao|banado|fix\s+karo|theek\s+karo|debug\s+karo)\b.*\b(website|app|code|bug|error|backend|frontend|api|component|project|page|script)\b/i,
  // Hindi (Devanagari) development requests
  /(वेबसाइट|ऐप|एप्लिकेशन|कोड|बग|त्रुटि|एरर|एपीआई|बैकएंड|फ्रंटएंड|डेटाबेस|प्रोजेक्ट).{0,24}(बनाओ|बनाइए|बना दें|ठीक|सुधार|डिबग|लिख|बदल|जांच)/u,
];

const AGENT_PATTERNS: RegExp[] = [
  // English multi-step planning / research / structured workflows
  /\b(step[\s-]by[\s-]step|plan|roadmap|milestones|checklist|workflow|strategy|architecture\s+plan|break\s+down|decompose|compare|analyze|analyse|audit|review\s+this|summarize\s+the\s+attached|research\s+plan|launch\s+plan|proposal|specification|prd|technical\s+spec)\b/i,
  // Hinglish multi-step / planning / analysis
  /\b(plan|roadmap|checklist|steps?|research|analysis|compare|review|summary)\b.*\b(banao|banado|karo|do|chahiye|batao)\b/i,
  /\b(step[\s-]by[\s-]step|detail\s+mein|vistar\s+se|poora\s+plan|pura\s+plan)\b/i,
  // Hindi (Devanagari) planning / analysis
  /(योजना|रोडमैप|चरण|चेकलिस्ट|विश्लेषण|तुलना|समीक्षा|रणनीति|प्रस्ताव)/u,
];

const SIMPLE_QA_PATTERNS: RegExp[] = [
  /^(hi|hello|hey|namaste|नमस्ते|hola|yo|good\s+(?:morning|afternoon|evening)|thanks|thank\s+you|shukriya|dhanyawad)[\s!.?]*$/i,
  /^(what\s+is|what's|who\s+is|why\s+is|when\s+did|define|explain\s+briefly|kya\s+hai|matlab\s+kya)\b/i,
];

export function researchIntent(p: string) {
  if (
    /\b(?:offline|without (?:web|search|browsing)|(?:do not|don't|never) (?:browse|search)|no (?:web|search)|research plan|research workflow)\b/i.test(
      p,
    )
  )
    return;
  const urls = [
    ...new Set(
      (p.match(/https?:\/\/[^\s<>"']+/gi) ?? []).map((u) =>
        u.replace(/[.,)]+$/, ""),
      ),
    ),
  ];
  const browser =
    /\b(?:deep research|browse the web|open the website|take a screenshot)\b/i.test(
      p,
    ) ||
    (!!urls.length &&
      /\b(browse|visit|screenshot|scroll|click|read|open|compare|summari[sz]e|analy[sz]e|extract|inspect|check)\b/i.test(
        p,
      ));
  if (
    !browser &&
    !/\b(?:search (?:the )?(?:web|online|for)|web search|look up|find sources|latest (?:news|updates|prices|version)|current (?:price|weather)|research\s+(?!workflow|plan|notes|paper)|with citations|search karo)\b|वेब पर खोज/i.test(
      p,
    )
  )
    return;
  return { urls, browser: browser || urls.length > 0 };
}

export function routeIntent(
  prompt: string,
  options: {
    hasFiles?: boolean;
    hasActiveProject?: boolean;
  } = {},
): RouteDecision {
  const text = prompt.trim();
  const { hasFiles = false, hasActiveProject = false } = options;

  if (!text) {
    return {
      intent: "assistant",
      executionMode: "assistant",
      label: "Auto",
      reason: "Waiting for prompt",
      suggestStudio: false,
    };
  }

  const research = researchIntent(text);
  if (research)
    return {
      intent: "agent",
      executionMode: "agent",
      label: research.browser ? "Auto → Browser" : "Auto → Web Search",
      reason: research.browser
        ? "Read approved public pages"
        : "Search public sources via Tavily",
      suggestStudio: false,
    };

  if (!hasFiles && solveMathPrompt(text)) {
    return {
      intent: "assistant",
      executionMode: "assistant",
      label: "Auto → Calculator",
      reason: "Deterministic calculation (zero model calls)",
      suggestStudio: false,
    };
  }

  // Strong greeting / short factual Q&A stays lightweight unless files or explicit code edits are requested.
  if (
    !hasFiles &&
    text.length < 90 &&
    SIMPLE_QA_PATTERNS.some((p) => p.test(text))
  ) {
    return {
      intent: "assistant",
      executionMode: "assistant",
      label: "Auto → Assistant",
      reason: "Direct question or greeting",
      suggestStudio: false,
    };
  }

  // 1. Development intent (highest priority when building/fixing software)
  if (
    DEVELOPMENT_PATTERNS.some((p) => p.test(text)) ||
    (hasActiveProject &&
      /\b(edit|modify|update|rename|add|remove|fix|check|test|run)\b/i.test(
        text,
      ))
  ) {
    return {
      intent: "development",
      // Respect Kado / web-runtime restriction: bounded text planning only.
      executionMode: "agent",
      label: "Auto → Dev Plan",
      reason:
        "Software engineering intent detected. Runs bounded text planning; use Code Studio for local editing & QuickJS.",
      suggestStudio: true,
    };
  }

  // 2. Multi-step planning / file analysis / structured research
  if (
    hasFiles ||
    text.length > 420 ||
    AGENT_PATTERNS.some((p) => p.test(text))
  ) {
    return {
      intent: "agent",
      executionMode: "agent",
      label: "Auto → Agent",
      reason: hasFiles
        ? "Attached file analysis routed to structured Agent mode"
        : "Multi-step or structured planning request",
      suggestStudio: false,
    };
  }

  // 3. Default lightweight Assistant conversation
  return {
    intent: "assistant",
    executionMode: "assistant",
    label: "Auto → Assistant",
    reason: "General conversation or focused question",
    suggestStudio: false,
  };
}
