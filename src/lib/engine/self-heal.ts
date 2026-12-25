/**
 * Orivelo Self-Healing Engine — Phase 3.2
 *
 * Coordinated error recovery pipeline:
 * Detect -> Reproduce -> Analyze -> Repair -> Retest -> Review -> Recover
 *
 * Always distinguishes runtime-verified repairs from static-only analysis.
 * Enforces repeated-error fingerprinting and bounded repair attempts.
 */

export type ErrorCategory =
  | "syntax"
  | "reference"
  | "type"
  | "missing_asset"
  | "json_format"
  | "assertion"
  | "security"
  | "dependency"
  | "command_not_found"
  | "port_in_use"
  | "permission"
  | "timeout"
  | "runtime"
  | "unknown";

export type VerificationMode = "runtime_verified" | "static_analysis";

export interface StackFrame {
  path: string;
  line?: number;
  column?: number;
  raw: string;
}

export interface ErrorDiagnosis {
  category: ErrorCategory;
  fingerprint: string;
  summary: string;
  frames: StackFrame[];
  rootCause: string;
  suggestedAction: string;
  autoRepairable: boolean;
}

export interface RepairPlan {
  diagnosis: ErrorDiagnosis;
  targetFiles: string[];
  relatedDependencies: string[];
  risk: "low" | "medium" | "high";
  requiresApproval: boolean;
  steps: string[];
  rollbackCheckpointRequired: boolean;
}

export interface SelfHealState {
  attempt: number;
  maxAttempts: number;
  seenFingerprints: string[];
  preservedFiles: string[];
  rolledBackCheckpoints: string[];
  verificationMode: VerificationMode;
  recovered: boolean;
  repeatedFailure: boolean;
  pipeline: (
    | "detect"
    | "reproduce"
    | "analyze"
    | "diagnose"
    | "plan"
    | "repair"
    | "patch"
    | "retest"
    | "validate"
    | "review"
    | "recover"
  )[];
}

export function parseStackFrames(message: string): StackFrame[] {
  const frames: StackFrame[] = [];
  const seen = new Set<string>();
  const regex =
    /([\w./-]+\.(?:m?jsx?|tsx?|py|html|css|json|sql))(?:[:(](\d+)(?:[,:](\d+))?\)?)?/gi;
  for (const m of message.matchAll(regex)) {
    const raw = m[0];
    if (seen.has(raw)) continue;
    seen.add(raw);
    frames.push({
      path: m[1].replace(/^\.\//, "").replace(/^\/+/, ""),
      line: m[2] ? Number(m[2]) : undefined,
      column: m[3] ? Number(m[3]) : undefined,
      raw,
    });
    if (frames.length >= 12) break;
  }
  return frames;
}

export function classifyError(message: string, target = ""): ErrorDiagnosis {
  const lower = message.toLowerCase();
  const frames = parseStackFrames(message);
  let category: ErrorCategory = "unknown";
  let rootCause = "Unclassified failure detected during validation.";
  let suggestedAction = "Inspect the failing file and surrounding dependencies.";
  let autoRepairable = false;

  if (/secret|private key|api[_-]?key|sb_secret_|kado_live_|akia[0-9a-z]{16}/i.test(message)) {
    category = "security";
    rootCause = "Potential credential or secret literal detected in workspace source.";
    suggestedAction = "Remove hardcoded secret and use environment variables.";
  } else if (/err_pnpm|npm err!|modulenotfounderror|no module named|cannot resolve package|could not find a version/i.test(lower)) {
    category = "dependency";
    rootCause = "Dependency installation or module resolution failed inside the Linux environment.";
    suggestedAction = "Inspect package.json/requirements.txt and re-run dependency install in Daytona.";
    autoRepairable = true;
  } else if (/missing referenced resources?|cannot find asset|404/i.test(message)) {
    category = "missing_asset";
    rootCause = "HTML references a local CSS or JS file that does not exist in the project.";
    suggestedAction = "Create the missing local asset or fix the href/src path.";
    autoRepairable = true;
  } else if (
    target.endsWith(".json") ||
    /invalid json|unexpected token .* json|json\.parse/i.test(lower)
  ) {
    category = "json_format";
    rootCause = "Malformed JSON syntax (e.g., trailing comma or missing brace/quote).";
    suggestedAction = "Repair JSON structure and re-parse.";
    autoRepairable = true;
  } else if (/syntaxerror|unexpected token|unterminated|missing \)|missing }/i.test(lower)) {
    category = "syntax";
    rootCause = "Parser encountered invalid JavaScript/TypeScript syntax.";
    suggestedAction = "Run deterministic syntax repair or inspect the reported line.";
    autoRepairable = true;
  } else if (/referenceerror|is not defined|cannot find module|modulenotfound/i.test(lower)) {
    category = "reference";
    rootCause = "Identifier or imported module is missing or out of scope.";
    suggestedAction = "Check imports, symbol names, and tsconfig path aliases.";
    autoRepairable = /\b(?:consoel|documnet|windwo|reutrn|fucntion)\b/i.test(message);
  } else if (/typeerror|error ts\d+|is not a function|cannot read propert/i.test(lower)) {
    category = "type";
    rootCause = "Value shape or TypeScript contract mismatch at call site.";
    suggestedAction = "Verify argument types, null checks, and exported signatures.";
  } else if (/eaddrinuse|address already in use|port\s+\d+\s+(?:is\s+)?already/i.test(lower)) {
    category = "port_in_use";
    rootCause = "A preview server or process is already bound to the requested port.";
    suggestedAction = "Choose a free port or stop the previous process inside the Daytona sandbox.";
    autoRepairable = true;
  } else if (/command not found|exit(?:ed with)?\s*(?:code\s*)?127|not recognized as/i.test(lower)) {
    category = "command_not_found";
    rootCause = "Required CLI binary or package script is not installed in the Daytona Linux sandbox.";
    suggestedAction = "Install the missing package or run dependency installation before retrying.";
  } else if (/eacces|permission denied/i.test(lower)) {
    category = "permission";
    rootCause = "File or directory permission denied in the sandbox workspace.";
    suggestedAction = "Write files inside /home/daytona/workspace and avoid privileged paths.";
  } else if (/timed out|timeout|etimedout/i.test(lower)) {
    category = "timeout";
    rootCause = "Command exceeded its execution timeout inside the sandbox.";
    suggestedAction = "Optimize the command, run a narrower test target, or raise timeoutSeconds.";
  } else if (/assert|expect|received.*expected/i.test(lower)) {
    category = "assertion";
    rootCause = "Automated test assertion failed.";
    suggestedAction = "Compare expected vs actual output and inspect the tested function.";
  } else if (message.trim()) {
    category = "runtime";
    rootCause = "Runtime exception occurred during isolated execution.";
    suggestedAction = "Reproduce in QuickJS/sandbox with the reported stack frame.";
  }

  const normalized = message
    .toLowerCase()
    .replace(/\d+:\d+/g, "L:C")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const fingerprint = `${category}:${target}:${normalized}`;

  return {
    category,
    fingerprint,
    summary: message.slice(0, 180) || `${category} error in ${target || "project"}`,
    frames,
    rootCause,
    suggestedAction,
    autoRepairable,
  };
}

export function createSelfHealState(
  maxAttempts = 3,
  runtimeAvailable = false,
): SelfHealState {
  return {
    attempt: 0,
    maxAttempts,
    seenFingerprints: [],
    preservedFiles: [],
    rolledBackCheckpoints: [],
    verificationMode: runtimeAvailable ? "runtime_verified" : "static_analysis",
    recovered: false,
    repeatedFailure: false,
    pipeline: ["detect"],
  };
}

/**
 * Generate a minimal, dependency-aware repair plan using CodeGraph context.
 * Destructive or security-related repairs always require explicit approval.
 */
export function planRepair(
  diagnosis: ErrorDiagnosis,
  targetFile: string,
  relatedDependencies: string[] = [],
): RepairPlan {
  const highRisk =
    diagnosis.category === "security" ||
    /(^|\/)(\.env|wrangler\.jsonc|package-lock|pnpm-lock|schema)/i.test(targetFile);
  const mediumRisk =
    diagnosis.category === "type" ||
    diagnosis.category === "reference" ||
    relatedDependencies.length > 2;
  const targetFiles = [
    ...new Set([
      ...(targetFile ? [targetFile] : []),
      ...diagnosis.frames.map((f) => f.path).slice(0, 3),
    ]),
  ];
  return {
    diagnosis,
    targetFiles,
    relatedDependencies: relatedDependencies.slice(0, 8),
    risk: highRisk ? "high" : mediumRisk ? "medium" : "low",
    requiresApproval: highRisk,
    steps: [
      "Create safety checkpoint before editing",
      diagnosis.suggestedAction,
      relatedDependencies.length
        ? `Verify impacted dependents: ${relatedDependencies.slice(0, 4).join(", ")}`
        : "Re-run targeted validation on modified file",
      "Roll back to checkpoint if repair introduces regressions",
    ],
    rollbackCheckpointRequired: true,
  };
}

export function recordPreservedSuccess(
  state: SelfHealState,
  path: string,
): SelfHealState {
  if (state.preservedFiles.includes(path)) return state;
  return {
    ...state,
    preservedFiles: [...state.preservedFiles, path],
  };
}

export function recordRollback(
  state: SelfHealState,
  checkpointId: string,
): SelfHealState {
  return {
    ...state,
    rolledBackCheckpoints: [...state.rolledBackCheckpoints, checkpointId],
    pipeline: [...state.pipeline, "recover"],
  };
}

/**
 * Evaluate whether another repair attempt is allowed or whether we should stop/recover.
 */
export function recordFailureAndCheckLoop(
  state: SelfHealState,
  diagnosis: ErrorDiagnosis,
): { allowRepair: boolean; next: SelfHealState; reason?: string } {
  const repeated = state.seenFingerprints.includes(diagnosis.fingerprint);
  const nextAttempt = state.attempt + 1;
  const next: SelfHealState = {
    ...state,
    attempt: nextAttempt,
    repeatedFailure: repeated,
    seenFingerprints: repeated
      ? state.seenFingerprints
      : [...state.seenFingerprints, diagnosis.fingerprint],
    pipeline: [...state.pipeline, "reproduce", "analyze"],
  };
  if (repeated) {
    return {
      allowRepair: false,
      next: { ...next, pipeline: [...next.pipeline, "recover"] },
      reason: `Repeated ${diagnosis.category} failure detected (${diagnosis.summary}). Stopping to prevent loop.`,
    };
  }
  if (nextAttempt > state.maxAttempts) {
    return {
      allowRepair: false,
      next: { ...next, pipeline: [...next.pipeline, "recover"] },
      reason: `Bounded self-healing limit (${state.maxAttempts}) reached.`,
    };
  }
  return {
    allowRepair: true,
    next: { ...next, pipeline: [...next.pipeline, "repair"] },
  };
}

export function markSelfHealRetest(
  state: SelfHealState,
  passed: boolean,
  runtimeVerified: boolean,
): SelfHealState {
  return {
    ...state,
    verificationMode: runtimeVerified ? "runtime_verified" : "static_analysis",
    recovered: passed,
    pipeline: passed
      ? [...state.pipeline, "retest", "review"]
      : [...state.pipeline, "retest"],
  };
}
