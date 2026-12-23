/**
 * Orivelo Conversation Budget & Summarizer — Phase 3.3
 *
 * Compacts long conversation histories while preserving critical technical decisions
 * (file paths, errors, API endpoints, explicit constraints).
 * Always labels whether token counts are provider-reported or estimated.
 */

export interface BudgetMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ConversationBudgetResult {
  recentMessages: BudgetMessage[];
  summary: string | null;
  tokens: number;
  tokenSource: "provider" | "estimated";
  droppedCount: number;
  preservedDecisions: string[];
}

const DECISION_PATTERN =
  /(?:\/api\/[\w/-]+|[\w./-]+\.(?:tsx?|jsx?|mjs|py|sql|css|html|json)|error\b|fix(?:ed)?\b|must\b|never\b|always\b|constraint|migration|rls|checkpoint)/i;

export function estimateTokens(text: string): number {
  return Math.ceil(new TextEncoder().encode(text).length / 4);
}

export function summarizeConversationHistory(
  messages: BudgetMessage[],
  maxBudgetTokens = 2400,
  providerReportedTokens?: number | null,
): ConversationBudgetResult {
  if (messages.length === 0) {
    return {
      recentMessages: [],
      summary: null,
      tokens: providerReportedTokens ?? 0,
      tokenSource:
        typeof providerReportedTokens === "number" ? "provider" : "estimated",
      droppedCount: 0,
      preservedDecisions: [],
    };
  }

  const budget = Math.max(200, maxBudgetTokens);
  const recent: BudgetMessage[] = [];
  let used = 0;

  // Walk newest -> oldest keeping recent turns within 75% of budget
  const recentCap = Math.floor(budget * 0.75);
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    const cost = estimateTokens(msg.content) + 8;
    if (recent.length > 0 && used + cost > recentCap) break;
    recent.unshift(msg);
    used += cost;
  }

  const dropped = messages.slice(0, messages.length - recent.length);
  const preservedDecisions: string[] = [];

  for (const msg of dropped) {
    const lines = msg.content.split(/\r?\n/);
    for (const line of lines) {
      const clean = line.trim();
      if (
        clean.length >= 12 &&
        clean.length <= 160 &&
        DECISION_PATTERN.test(clean) &&
        !preservedDecisions.includes(clean)
      ) {
        preservedDecisions.push(clean);
        if (preservedDecisions.length >= 8) break;
      }
    }
    if (preservedDecisions.length >= 8) break;
  }

  const summary =
    dropped.length > 0
      ? `Earlier context (${dropped.length} message(s) compacted)` +
        (preservedDecisions.length
          ? `: ${preservedDecisions.join(" | ")}`
          : ".")
      : null;

  const estimatedTotal = used + (summary ? estimateTokens(summary) : 0);
  const hasProvider =
    typeof providerReportedTokens === "number" &&
    Number.isFinite(providerReportedTokens) &&
    providerReportedTokens >= 0;

  return {
    recentMessages: recent,
    summary,
    tokens: hasProvider ? providerReportedTokens! : estimatedTotal,
    tokenSource: hasProvider ? "provider" : "estimated",
    droppedCount: dropped.length,
    preservedDecisions,
  };
}
