/**
 * Orivelo AI — Phase 5.3 Intelligent Route Engine
 *
 * Centralized, zero-dependency, deterministic routing engine that analyzes
 * every prompt, classifies intent/complexity/requirements, filters strictly
 * for verified free models, ranks eligible models with task-aware weights,
 * selects the appropriate Assistant / Agent / Cline / Research pipeline,
 * plans sequential multi-model stages when beneficial, and tracks bounded,
 * privacy-preserving operational performance telemetry.
 *
 * Strict guarantees:
 * - Zero extra model inference calls for routing (sub-millisecond local logic)
 * - Never selects or falls back to paid models or unverified pricing
 * - Never fabricates model benchmark scores
 * - Never stores raw prompts, source code, credentials, or personal data
 */

import {
  KADO_MODELS,
  isFreeModelId,
  isVerifiedFreeModel,
  type ModelOption,
} from "./models.ts";
import { researchIntent } from "./router.ts";

export type RouteTaskCategory =
  | "conversation"
  | "writing"
  | "translation"
  | "math"
  | "reasoning"
  | "image_analysis"
  | "research"
  | "code_generation"
  | "software_development"
  | "debugging"
  | "codebase_analysis"
  | "project_modification"
  | "multi_step_dev";

export type RouteComplexity = "low" | "medium" | "high";

export type RoutePipeline = "assistant" | "agent";

export type RouteExecutionEngine =
  | "assistant"
  | "research"
  | "cline"
  | "native-agent";

export type RouteWorkflowStage =
  | "planning"
  | "architecture"
  | "code_generation"
  | "research"
  | "debugging"
  | "code_review"
  | "validation";

export interface RouteContextSignals {
  prompt: string;
  hasFiles?: boolean;
  hasImages?: boolean;
  hasActiveProject?: boolean;
  conversationTurns?: number;
  estimatedHistoryTokens?: number;
  attachmentBytes?: number;
  structuredOutput?: boolean;
  projectFileCount?: number;
  freeOnly?: boolean;
  clineAvailable?: boolean;
  daytonaAvailable?: boolean;
}

export interface PromptClassification {
  category: RouteTaskCategory;
  complexity: RouteComplexity;
  pipeline: RoutePipeline;
  requiresReasoning: boolean;
  requiresCoding: boolean;
  requiresTools: boolean;
  requiresVision: boolean;
  requiresResearch: boolean;
  requiresStructuredOutput: boolean;
  requiredContextWindow: number;
  isCodeQuestionOnly: boolean;
  requiresAuthorization: boolean;
  suggestedWorkflow: RouteWorkflowStage[];
  confidence: number;
  reason: string;
  suggestStudio: boolean;
}

export interface ModelEligibilityResult {
  model: ModelOption;
  eligible: boolean;
  exclusionReasons: string[];
}

export interface ScoredModel {
  model: ModelOption;
  score: number;
  breakdown: {
    capability: number;
    categoryMatch: number;
    toolReliability: number;
    contextFit: number;
    telemetryAdjustment: number;
    availability: number;
  };
}

export interface RouteStageAssignment {
  stage: RouteWorkflowStage;
  model: ModelOption;
  switchedFromPrevious: boolean;
  reason: string;
}

export interface RouteDecisionResult {
  id: string;
  classification: PromptClassification;
  executionPipeline: RoutePipeline;
  executionEngine: RouteExecutionEngine;
  selectedModel: ModelOption | null;
  rankedCandidates: ScoredModel[];
  excludedCount: number;
  workflowStages: RouteStageAssignment[];
  routingOverheadMs: number;
  error?: string;
}

export interface RouteOutcomeRecord {
  modelId: string;
  category: RouteTaskCategory;
  success: boolean;
  latencyMs?: number;
  toolCallAttempted?: boolean;
  toolCallSucceeded?: boolean;
  validationPassed?: boolean;
  repairAttempted?: boolean;
  errorCategory?:
    | "rate_limit"
    | "provider_unavailable"
    | "unsupported_tools"
    | "invalid_output"
    | "context_limit"
    | "network"
    | "stream_interrupted"
    | "model_removed"
    | "unknown";
  retryAfterSeconds?: number;
  fallbackTriggered?: boolean;
}

export interface RouteModelStats {
  modelId: string;
  category: RouteTaskCategory;
  attempts: number;
  successes: number;
  toolCalls: number;
  toolSuccesses: number;
  validationsPassed: number;
  repairs: number;
  rateLimits: number;
  errors: number;
  fallbacks: number;
  emaLatencyMs: number | null;
  consecutiveFailures: number;
  cooldownUntil: number;
  circuitOpenUntil: number;
  lastUpdatedAt: number;
}

const IMAGE_PATTERNS: RegExp[] = [
  /\b(?:image|screenshot|photo|picture|diagram|chart|ui\s+capture|attached\s+image|what\s+is\s+in\s+this|read\s+this\s+image)\b/i,
  /(?:इमेज|तस्वीर|फोटो|स्क्रीनशॉट|चित्र).{0,24}(?:देख|बता|विश्लेषण|समझा|पढ़)/u,
];

const TRANSLATION_PATTERNS: RegExp[] = [
  /\b(?:translate|translation|convert\s+to\s+(?:hindi|english|spanish|french|german|japanese|chinese|arabic|bengali|tamil|marathi|urdu|portuguese|russian))\b/i,
  /\b(?:hindi\s+mein|english\s+mein|hinglish\s+mein)\s+(?:translate|likho|batao|badlo)\b/i,
  /(?:अनुवाद|ट्रांसलेट)/u,
];

const MATH_PATTERNS: RegExp[] = [
  /\b(?:solve|calculate|compute|evaluate|derive|integrate|differentiate|prove|simplify|equation|integral|derivative|matrix|eigenvalue|probability|combinatorics|theorem|algebra|calculus|geometry|trigonometry)\b/i,
  /[\d]+\s*[\+\-\*\/\^=]\s*[\d]+/,
];

const WRITING_PATTERNS: RegExp[] = [
  /\b(?:write|draft|compose|rewrite|paraphrase|proofread|edit\s+this\s+text|summarize|summarise|summary|tldr|tl;dr|email|blog|essay|article|readme|changelog|documentation|copywriting|headline|caption|cover\s+letter|proposal)\b/i,
  /(?:सारांश|निबंध|ईमेल|लेख|पत्र).{0,24}(?:लिख|बना|संक्षेप)/u,
];

const DEBUGGING_PATTERNS: RegExp[] = [
  /\b(?:debug|fix|repair|patch|crash|broken|failing|failed|exception|stack\s*trace|traceback|typeerror|syntaxerror|referenceerror|null\s*pointer|undefined\s+is\s+not|hydration\s+error|cors\s+error|build\s+failed|500\s+error|404\s+error|regression|not\s+working|doesn't\s+work|does\s+not\s+work)\b/i,
  /\b(?:bug|error)\b.*\b(?:fix|theek|thik|debug|solve|hatado|nikalo)\b/i,
  /(?:बग|एरर|त्रुटि).{0,24}(?:ठीक|सुधार|डिबग|हटा)/u,
];

const CODEBASE_ANALYSIS_PATTERNS: RegExp[] = [
  /\b(?:analyze|analyse|audit|review|inspect|explore|trace|map|summarize)\b.*\b(?:codebase|repo|repository|project|architecture|files?|modules?|dependencies|security|pr|diff|pull\s+request)\b/i,
  /\b(?:how\s+does\s+this\s+(?:project|repo|codebase|app|module)\s+work)\b/i,
];

const PROJECT_MOD_PATTERNS: RegExp[] = [
  /\b(?:modify|update|edit|change|rename|move|delete|remove|add|integrate|wire\s+up|hook\s+up|migrate|upgrade|refactor|replace|patch)\b.*\b(?:files?|components?|routes?|endpoints?|pages?|navbar|sidebar|composer|header|footer|button|style|css|schema|migration|config|hook|module|function|class|test|project|repo|codebase)\b/i,
  /\b(?:code\s*studio)\b/i,
];

const SOFTWARE_DEV_PATTERNS: RegExp[] = [
  /\b(?:build|create|make|develop|implement|scaffold|architect|design|ship|generate|code)\b.*\b(?:app|application|web\s*app|web\s*page|webapp|webpage|website|webiste|websit|wbsite|site|landing\s+page|dashboard|api|microservice|service|backend|frontend|server|database|postgres|supabase|auth|login|component|feature|ui|extension|cli|bot|pipeline|system|platform|calculator|todo|to-do|timer|stopwatch|clock|alarm|counter|converter|calendar|notes?|notebook|kanban|portfolio|game|quiz|weather|tracker|planner|widget|tool|utility|player|editor|gallery|form|survey|clone|store|shop|blog|resume|invoice|budget|expense|habit|pomodoro|chart|visualizer|generator|simulator|viewer|page)\b/i,
  /\b(?:app|ap|website|webiste|websit|wbsite|backend|frontend|api|login|dashboard|database|feature|page|calculator|todo|timer|game|portfolio)\b.*\b(?:banao|bnao|banado|bnado|bana\s+do|bna\s+do|banwao|bnana|chahiye)\b/i,
  /(?:मोबाइल|सर्वर|लॉगिन|पेज|ऐप|वेबसाइट|डेटाबेस|प्रोजेक्ट|कैलकुलेटर|गेम|पोर्टफोलियो).{0,40}(?:बनाएं|बनाएँ|बनाना|बनाओ|जोड़|सुधार|बना दें)/iu,
  /(?:વેબસાઇટ|એપ|પેજ|ડેટાબેઝ|પ્રોજેક્ટ|ગેમ|પોર્ટફોલિયો).{0,40}(?:બનાવો|બનાવી|બનાવ|ઉમેરો)/iu,
];

const CODE_QUESTION_ONLY_PATTERNS: RegExp[] = [
  /^(?:what\s+is|what's|what\s+does|why\s+does|why\s+is|how\s+does|how\s+do\s+i|explain|can\s+you\s+explain|difference\s+between|when\s+should\s+i\s+use|compare)\b/i,
];

const CODE_GEN_PATTERNS: RegExp[] = [
  /\b(?:write|generate|give\s+me|show\s+me|create)\b.*\b(?:code|function|snippet|script|regex|sql|query|type|interface|class|hook|component|test|dockerfile|yaml|json|algorithm|program)\b/i,
  /\b(?:typescript|javascript|python|rust|go|java|kotlin|swift|sql|html|css|react|next\.?js|node\.?js|bash)\b/i,
];

const REASONING_PATTERNS: RegExp[] = [
  /\b(?:reason|analyze|analyse|evaluate|trade[\s-]?offs?|strategy|decision|root\s+cause|compare|pros\s+and\s+cons|design\s+a\s+system|architecture\s+plan|step[\s-]?by[\s-]?step|complex|puzzle|logic|contradiction|optimize|plan|roadmap|specification|prd)\b/i,
  /(?:योजना|रणनीति|विश्लेषण|तुलना|रोडमैप)/u,
];

const MULTI_STEP_PATTERNS: RegExp[] = [
  /\b(?:end[\s-]?to[\s-]?end|full[\s-]?stack|multi[\s-]?step|complete\s+(?:app|system|project|rewrite|migration)|phase\s+\d+|and\s+then|plus\s+(?:tests?|docs?|deploy|auth|ui)|architecture.*implement.*test)\b/i,
];

const DESTRUCTIVE_OR_WRITE_AUTH_PATTERNS: RegExp[] = [
  /\b(?:delete|drop\s+table|truncate|rm\s+-rf|force\s+push|git\s+reset|deploy|publish|production\s+database|apply\s+migration|send\s+email|modify\s+files?|overwrite)\b/i,
];

const GREETING_PATTERNS: RegExp[] = [
  /^(?:hi|hello|hey|namaste|नमस्ते|hola|yo|sup|good\s+(?:morning|afternoon|evening)|thanks|thank\s+you|shukriya|dhanyawad|ok|okay|cool|great)[\s!.?]*$/i,
];

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 3.5));
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/**
 * Deterministic, zero-inference prompt classifier covering all 13 Orivelo
 * task categories and context signals.
 */
export function classifyPrompt(signals: RouteContextSignals): PromptClassification {
  const prompt = signals.prompt.trim();
  const hasFiles = Boolean(signals.hasFiles);
  const hasImages = Boolean(signals.hasImages);
  const hasActiveProject = Boolean(signals.hasActiveProject);
  const conversationTurns = signals.conversationTurns ?? 0;
  const attachmentTokens = Math.ceil((signals.attachmentBytes ?? 0) / 3.5);
  const historyTokens = signals.estimatedHistoryTokens ?? conversationTurns * 180;
  const promptTokens = estimateTokens(prompt);
  const projectTokens = hasActiveProject ? Math.min(20000, (signals.projectFileCount ?? 10) * 350) : 0;
  const requiredContextWindow = Math.max(
    4096,
    promptTokens + historyTokens + attachmentTokens + projectTokens + 1536,
  );
  const requiresStructuredOutput = Boolean(signals.structuredOutput);
  const requiresAuthorization = DESTRUCTIVE_OR_WRITE_AUTH_PATTERNS.some((p) =>
    p.test(prompt),
  );

  if (!prompt && !hasImages) {
    return {
      category: "conversation",
      complexity: "low",
      pipeline: "assistant",
      requiresReasoning: false,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow: 4096,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: [],
      confidence: 1,
      reason: "Empty prompt defaults to Assistant.",
      suggestStudio: false,
    };
  }

  // 1. Image understanding (strict multimodal requirement)
  if (hasImages || IMAGE_PATTERNS.some((p) => p.test(prompt))) {
    const explicitlyImage = hasImages || /\b(?:this|attached|uploaded)\s+(?:image|screenshot|photo|picture|diagram|chart)\b/i.test(prompt);
    if (explicitlyImage) {
      return {
        category: "image_analysis",
        complexity: prompt.length > 260 ? "high" : "medium",
        pipeline: "assistant",
        requiresReasoning: prompt.length > 160 || /\b(?:analyze|debug|explain|compare)\b/i.test(prompt),
        requiresCoding: /\b(?:ui|code|error|bug|css|layout)\b/i.test(prompt),
        requiresTools: false,
        requiresVision: true,
        requiresResearch: false,
        requiresStructuredOutput,
        requiredContextWindow,
        isCodeQuestionOnly: true,
        requiresAuthorization: false,
        suggestedWorkflow: [],
        confidence: hasImages ? 0.99 : 0.85,
        reason: "Image or screenshot analysis requires verified multimodal support.",
        suggestStudio: false,
      };
    }
  }

  // 2. Greeting / short general chat
  if (!hasFiles && !hasActiveProject && prompt.length < 60 && GREETING_PATTERNS.some((p) => p.test(prompt))) {
    return {
      category: "conversation",
      complexity: "low",
      pipeline: "assistant",
      requiresReasoning: false,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow: 4096,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: [],
      confidence: 0.98,
      reason: "Simple greeting or conversational turn.",
      suggestStudio: false,
    };
  }

  // 3. Research intent (reuses existing deterministic research detector)
  const web = researchIntent(prompt);
  if (web) {
    return {
      category: "research",
      complexity: web.browser || prompt.length > 240 ? "high" : "medium",
      pipeline: "assistant",
      requiresReasoning: true,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: true,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: true,
      requiresAuthorization: false,
      suggestedWorkflow: ["research", "validation"],
      confidence: 0.94,
      reason: web.browser
        ? "Web browsing or URL analysis routed to research pipeline."
        : "External factual or technical research detected.",
      suggestStudio: false,
    };
  }

  // 4. Distinguish conceptual code questions from actual project modifications
  const startsAsQuestion = CODE_QUESTION_ONLY_PATTERNS.some((p) => p.test(prompt));
  const explicitActionVerb = /\b(?:fix|debug|repair|patch|build|create|implement|develop|scaffold|modify|update|edit|rename|delete|remove|refactor|migrate|write\s+(?:the\s+)?file|apply)\b/i.test(prompt);
  const isCodeQuestionOnly = startsAsQuestion && !explicitActionVerb;

  // 5. Debugging / repair (Agent pipeline)
  if (!isCodeQuestionOnly && DEBUGGING_PATTERNS.some((p) => p.test(prompt))) {
    const isComplex = prompt.length > 280 || hasActiveProject || MULTI_STEP_PATTERNS.some((p) => p.test(prompt));
    return {
      category: "debugging",
      complexity: isComplex ? "high" : "medium",
      pipeline: "agent",
      requiresReasoning: true,
      requiresCoding: true,
      requiresTools: true,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization,
      suggestedWorkflow: isComplex
        ? ["debugging", "code_generation", "validation"]
        : ["debugging", "validation"],
      confidence: 0.92,
      reason: "Error, bug, or repair task routed to Agent debugging pipeline.",
      suggestStudio: true,
    };
  }

  // 6. Codebase analysis / review (Agent pipeline, read-only intent)
  if (CODEBASE_ANALYSIS_PATTERNS.some((p) => p.test(prompt))) {
    return {
      category: "codebase_analysis",
      complexity: prompt.length > 260 || hasActiveProject || (signals.projectFileCount ?? 0) > 5 ? "high" : "medium",
      pipeline: "agent",
      requiresReasoning: true,
      requiresCoding: true,
      requiresTools: hasActiveProject,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow: Math.max(requiredContextWindow, hasActiveProject ? 16384 : 8192),
      isCodeQuestionOnly: true,
      requiresAuthorization: false,
      suggestedWorkflow: ["code_review", "validation"],
      confidence: 0.9,
      reason: "Codebase analysis or architecture review routed to Agent.",
      suggestStudio: true,
    };
  }

  // 7. Multi-step development / full-stack / architecture + implementation
  const isSoftwareDev = !isCodeQuestionOnly && SOFTWARE_DEV_PATTERNS.some((p) => p.test(prompt));
  const isProjectMod =
    !isCodeQuestionOnly &&
    (PROJECT_MOD_PATTERNS.some((p) => p.test(prompt)) ||
      (hasActiveProject &&
        /\b(?:edit|modify|update|rename|add|remove|fix|check|test|run|patch|replace)\b/i.test(prompt)));
  const isMultiStep = MULTI_STEP_PATTERNS.some((p) => p.test(prompt)) || (isSoftwareDev && prompt.length > 260);

  if (isSoftwareDev && isMultiStep) {
    return {
      category: "multi_step_dev",
      complexity: "high",
      pipeline: "agent",
      requiresReasoning: true,
      requiresCoding: true,
      requiresTools: true,
      requiresVision: false,
      requiresResearch: /\b(?:latest|docs?|official|api\s+version)\b/i.test(prompt),
      requiresStructuredOutput,
      requiredContextWindow: Math.max(requiredContextWindow, 16384),
      isCodeQuestionOnly: false,
      requiresAuthorization,
      suggestedWorkflow: ["planning", "architecture", "code_generation", "code_review", "validation"],
      confidence: 0.93,
      reason: "Complex multi-step development task routed to sequential Agent workflow.",
      suggestStudio: true,
    };
  }

  // 8. Project modification (Agent pipeline)
  if (isProjectMod) {
    return {
      category: "project_modification",
      complexity: prompt.length > 240 ? "high" : "medium",
      pipeline: "agent",
      requiresReasoning: prompt.length > 180,
      requiresCoding: true,
      requiresTools: true,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow: Math.max(requiredContextWindow, hasActiveProject ? 16384 : 8192),
      isCodeQuestionOnly: false,
      requiresAuthorization,
      suggestedWorkflow: prompt.length > 240
        ? ["planning", "code_generation", "validation"]
        : ["code_generation", "validation"],
      confidence: 0.91,
      reason: "Project modification request routed to Agent pipeline.",
      suggestStudio: true,
    };
  }

  // 9. Software development (Agent pipeline)
  if (isSoftwareDev) {
    return {
      category: "software_development",
      complexity: prompt.length > 200 ? "high" : "medium",
      pipeline: "agent",
      requiresReasoning: true,
      requiresCoding: true,
      requiresTools: true,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization,
      suggestedWorkflow: ["planning", "code_generation", "validation"],
      confidence: 0.91,
      reason: "Software or website development routed to Agent pipeline.",
      suggestStudio: true,
    };
  }

  // 10. Code generation vs asking about code
  if (CODE_GEN_PATTERNS.some((p) => p.test(prompt))) {
    if (isCodeQuestionOnly) {
      return {
        category: "reasoning",
        complexity: prompt.length > 200 ? "medium" : "low",
        pipeline: "assistant",
        requiresReasoning: true,
        requiresCoding: true,
        requiresTools: false,
        requiresVision: false,
        requiresResearch: false,
        requiresStructuredOutput,
        requiredContextWindow,
        isCodeQuestionOnly: true,
        requiresAuthorization: false,
        suggestedWorkflow: [],
        confidence: 0.87,
        reason: "Conceptual coding question stays in Assistant without file operations.",
        suggestStudio: false,
      };
    }
    return {
      category: "code_generation",
      complexity: prompt.length > 260 ? "high" : "medium",
      pipeline: "assistant",
      requiresReasoning: true,
      requiresCoding: true,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: [],
      confidence: 0.86,
      reason: "Standalone code generation or snippet request.",
      suggestStudio: true,
    };
  }

  // 11. Translation (Assistant pipeline)
  if (TRANSLATION_PATTERNS.some((p) => p.test(prompt))) {
    return {
      category: "translation",
      complexity: prompt.length > 500 ? "medium" : "low",
      pipeline: "assistant",
      requiresReasoning: false,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: [],
      confidence: 0.92,
      reason: "Translation request routed to fast multilingual Assistant.",
      suggestStudio: false,
    };
  }

  // 12. Mathematical reasoning (Assistant pipeline with reasoning priority)
  if (MATH_PATTERNS.some((p) => p.test(prompt))) {
    return {
      category: "math",
      complexity: prompt.length > 180 || /\b(?:prove|derive|integral|eigenvalue|theorem|combinatorics)\b/i.test(prompt) ? "high" : "medium",
      pipeline: "assistant",
      requiresReasoning: true,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: [],
      confidence: 0.88,
      reason: "Mathematical reasoning routed to reasoning-capable Assistant model.",
      suggestStudio: false,
    };
  }

  // 13. Writing and summarization (Assistant pipeline)
  if (WRITING_PATTERNS.some((p) => p.test(prompt))) {
    return {
      category: "writing",
      complexity: hasFiles || prompt.length > 600 ? "medium" : "low",
      pipeline: "assistant",
      requiresReasoning: false,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: [],
      confidence: 0.88,
      reason: "Writing or summarization task routed to Assistant.",
      suggestStudio: false,
    };
  }

  // 14. Complex reasoning / planning / file analysis
  if (hasFiles || prompt.length > 420 || REASONING_PATTERNS.some((p) => p.test(prompt))) {
    return {
      category: "reasoning",
      complexity: prompt.length > 420 || hasFiles ? "high" : "medium",
      pipeline: hasFiles || prompt.length > 600 ? "agent" : "assistant",
      requiresReasoning: true,
      requiresCoding: false,
      requiresTools: false,
      requiresVision: false,
      requiresResearch: false,
      requiresStructuredOutput,
      requiredContextWindow,
      isCodeQuestionOnly: false,
      requiresAuthorization: false,
      suggestedWorkflow: hasFiles ? ["planning", "validation"] : [],
      confidence: 0.82,
      reason: hasFiles
        ? "Attached file analysis routed to structured Agent pipeline."
        : "Complex reasoning or planning routed to reasoning-capable model.",
      suggestStudio: false,
    };
  }

  // 15. General conversation (default fast Assistant)
  return {
    category: "conversation",
    complexity: prompt.length > 220 ? "medium" : "low",
    pipeline: "assistant",
    requiresReasoning: false,
    requiresCoding: false,
    requiresTools: false,
    requiresVision: false,
    requiresResearch: false,
    requiresStructuredOutput,
    requiredContextWindow,
    isCodeQuestionOnly: false,
    requiresAuthorization,
    suggestedWorkflow: [],
    confidence: 0.78,
    reason: "General conversation routed to responsive free Assistant model.",
    suggestStudio: false,
  };
}

/**
 * Privacy-preserving, bounded rolling performance telemetry tracker.
 * Stores only aggregated model/category metrics — never raw prompts, code,
 * credentials, or user identifiers.
 */
export class RoutePerformanceTracker {
  private stats = new Map<string, RouteModelStats>();
  private readonly maxEntries: number;
  private readonly halfLifeMs: number;
  private readonly cooldownBaseMs: number;
  private readonly circuitThreshold: number;
  private readonly circuitOpenMs: number;

  constructor(options?: {
    maxEntries?: number;
    halfLifeMs?: number;
    cooldownBaseMs?: number;
    circuitThreshold?: number;
    circuitOpenMs?: number;
  }) {
    this.maxEntries = options?.maxEntries ?? 256;
    this.halfLifeMs = options?.halfLifeMs ?? 30 * 60 * 1000;
    this.cooldownBaseMs = options?.cooldownBaseMs ?? 15_000;
    this.circuitThreshold = options?.circuitThreshold ?? 3;
    this.circuitOpenMs = options?.circuitOpenMs ?? 120_000;
  }

  private key(modelId: string, category: RouteTaskCategory): string {
    return `${modelId}::${category}`;
  }

  record(outcome: RouteOutcomeRecord, now = Date.now()): RouteModelStats {
    const k = this.key(outcome.modelId, outcome.category);
    const existing = this.stats.get(k) ?? {
      modelId: outcome.modelId,
      category: outcome.category,
      attempts: 0,
      successes: 0,
      toolCalls: 0,
      toolSuccesses: 0,
      validationsPassed: 0,
      repairs: 0,
      rateLimits: 0,
      errors: 0,
      fallbacks: 0,
      emaLatencyMs: null,
      consecutiveFailures: 0,
      cooldownUntil: 0,
      circuitOpenUntil: 0,
      lastUpdatedAt: now,
    };

    const elapsed = Math.max(0, now - existing.lastUpdatedAt);
    const decay = Math.pow(0.5, elapsed / this.halfLifeMs);

    existing.attempts = existing.attempts * decay + 1;
    existing.successes = existing.successes * decay + (outcome.success ? 1 : 0);
    if (outcome.toolCallAttempted) {
      existing.toolCalls = existing.toolCalls * decay + 1;
      existing.toolSuccesses =
        existing.toolSuccesses * decay + (outcome.toolCallSucceeded ? 1 : 0);
    }
    if (outcome.validationPassed) {
      existing.validationsPassed = existing.validationsPassed * decay + 1;
    }
    if (outcome.repairAttempted) {
      existing.repairs = existing.repairs * decay + 1;
    }
    if (outcome.fallbackTriggered) {
      existing.fallbacks = existing.fallbacks * decay + 1;
    }
    if (typeof outcome.latencyMs === "number" && Number.isFinite(outcome.latencyMs) && outcome.latencyMs >= 0) {
      existing.emaLatencyMs =
        existing.emaLatencyMs === null
          ? outcome.latencyMs
          : existing.emaLatencyMs * 0.7 + outcome.latencyMs * 0.3;
    }

    if (outcome.success) {
      existing.consecutiveFailures = 0;
      existing.cooldownUntil = 0;
      if (now >= existing.circuitOpenUntil) existing.circuitOpenUntil = 0;
    } else {
      existing.errors = existing.errors * decay + 1;
      existing.consecutiveFailures += 1;
      if (outcome.errorCategory === "rate_limit") {
        existing.rateLimits = existing.rateLimits * decay + 1;
        const retryMs =
          typeof outcome.retryAfterSeconds === "number" && outcome.retryAfterSeconds > 0
            ? Math.min(180_000, outcome.retryAfterSeconds * 1000)
            : Math.min(120_000, this.cooldownBaseMs * Math.pow(2, Math.min(3, existing.consecutiveFailures - 1)));
        existing.cooldownUntil = Math.max(existing.cooldownUntil, now + retryMs);
      } else if (
        outcome.errorCategory === "provider_unavailable" ||
        outcome.errorCategory === "network" ||
        outcome.errorCategory === "stream_interrupted"
      ) {
        const expMs = Math.min(
          90_000,
          this.cooldownBaseMs * Math.pow(2, Math.min(3, existing.consecutiveFailures - 1)),
        );
        existing.cooldownUntil = Math.max(existing.cooldownUntil, now + expMs);
      } else if (outcome.errorCategory === "model_removed") {
        existing.circuitOpenUntil = Math.max(existing.circuitOpenUntil, now + this.circuitOpenMs * 5);
      }
      if (existing.consecutiveFailures >= this.circuitThreshold) {
        existing.circuitOpenUntil = Math.max(existing.circuitOpenUntil, now + this.circuitOpenMs);
      }
    }

    existing.lastUpdatedAt = now;
    this.stats.set(k, existing);

    if (this.stats.size > this.maxEntries) {
      const oldestKey = this.stats.keys().next().value;
      if (oldestKey) this.stats.delete(oldestKey);
    }
    return { ...existing };
  }

  getStats(modelId: string, category: RouteTaskCategory): RouteModelStats | null {
    const s = this.stats.get(this.key(modelId, category));
    return s ? { ...s } : null;
  }

  isTemporarilyBlocked(modelId: string, category: RouteTaskCategory, now = Date.now()): boolean {
    const s = this.stats.get(this.key(modelId, category));
    if (!s) return false;
    return now < s.cooldownUntil || now < s.circuitOpenUntil;
  }

  /**
   * Returns a tightly bounded score adjustment in [-3, +3] using conservative
   * Laplace smoothing so isolated failures never permanently distort rankings.
   */
  getScoreAdjustment(modelId: string, category: RouteTaskCategory, now = Date.now()): number {
    const s = this.stats.get(this.key(modelId, category));
    if (!s || s.attempts < 0.5) return 0;

    const elapsed = Math.max(0, now - s.lastUpdatedAt);
    const freshness = Math.pow(0.5, elapsed / this.halfLifeMs);
    // Laplace-smoothed success rate (conservative prior of 2 successes / 3 attempts)
    const successRate = (s.successes + 2) / (s.attempts + 3);
    const successDelta = (successRate - 0.67) * 4.5;

    let latencyBonus = 0;
    if (s.emaLatencyMs !== null) {
      if (s.emaLatencyMs < 1500) latencyBonus = 1.0;
      else if (s.emaLatencyMs < 3500) latencyBonus = 0.4;
      else if (s.emaLatencyMs > 9000) latencyBonus = -1.0;
    }

    const toolDelta =
      s.toolCalls >= 1
        ? (((s.toolSuccesses + 1) / (s.toolCalls + 2)) - 0.5) * 2
        : 0;

    const raw = (successDelta + latencyBonus + toolDelta) * freshness;
    return Math.max(-3, Math.min(3, Number(raw.toFixed(3))));
  }

  /** Sanitized snapshot safe for developer diagnostics APIs. */
  snapshot(): Array<Omit<RouteModelStats, "attempts" | "successes" | "toolCalls" | "toolSuccesses" | "validationsPassed" | "repairs" | "rateLimits" | "errors" | "fallbacks"> & {
    attempts: number;
    successRate: number;
    toolSuccessRate: number | null;
    rateLimits: number;
    errors: number;
    fallbacks: number;
  }> {
    return [...this.stats.values()].map((s) => ({
      modelId: s.modelId,
      category: s.category,
      attempts: Number(s.attempts.toFixed(2)),
      successRate: Number(((s.successes + 2) / (s.attempts + 3)).toFixed(3)),
      toolSuccessRate:
        s.toolCalls >= 0.5
          ? Number(((s.toolSuccesses + 1) / (s.toolCalls + 2)).toFixed(3))
          : null,
      rateLimits: Number(s.rateLimits.toFixed(2)),
      errors: Number(s.errors.toFixed(2)),
      fallbacks: Number(s.fallbacks.toFixed(2)),
      emaLatencyMs: s.emaLatencyMs !== null ? Math.round(s.emaLatencyMs) : null,
      consecutiveFailures: s.consecutiveFailures,
      cooldownUntil: s.cooldownUntil,
      circuitOpenUntil: s.circuitOpenUntil,
      lastUpdatedAt: s.lastUpdatedAt,
    }));
  }

  clear() {
    this.stats.clear();
  }
}

interface CategoryWeights {
  coding: number;
  reasoning: number;
  vision: number;
  tools: number;
  context: number;
  categoryBonus: number;
  latencySensitivity: number;
}

const CATEGORY_WEIGHTS: Record<RouteTaskCategory, CategoryWeights> = {
  conversation: { coding: 0, reasoning: 1, vision: 0, tools: 0, context: 1, categoryBonus: 6, latencySensitivity: 1.5 },
  writing: { coding: 0, reasoning: 2, vision: 0, tools: 0, context: 2, categoryBonus: 5, latencySensitivity: 1.0 },
  translation: { coding: 0, reasoning: 1, vision: 0, tools: 0, context: 2, categoryBonus: 5, latencySensitivity: 1.2 },
  math: { coding: 1, reasoning: 12, vision: 0, tools: 0, context: 2, categoryBonus: 6, latencySensitivity: 0.4 },
  reasoning: { coding: 1, reasoning: 11, vision: 0, tools: 0, context: 3, categoryBonus: 6, latencySensitivity: 0.5 },
  image_analysis: { coding: 0, reasoning: 3, vision: 14, tools: 0, context: 2, categoryBonus: 6, latencySensitivity: 0.8 },
  research: { coding: 0, reasoning: 6, vision: 0, tools: 1, context: 5, categoryBonus: 4, latencySensitivity: 0.7 },
  code_generation: { coding: 11, reasoning: 4, vision: 0, tools: 2, context: 4, categoryBonus: 6, latencySensitivity: 0.6 },
  software_development: { coding: 12, reasoning: 5, vision: 0, tools: 9, context: 5, categoryBonus: 6, latencySensitivity: 0.4 },
  debugging: { coding: 11, reasoning: 8, vision: 0, tools: 9, context: 5, categoryBonus: 5, latencySensitivity: 0.5 },
  codebase_analysis: { coding: 8, reasoning: 6, vision: 0, tools: 4, context: 10, categoryBonus: 4, latencySensitivity: 0.4 },
  project_modification: { coding: 11, reasoning: 4, vision: 0, tools: 10, context: 6, categoryBonus: 5, latencySensitivity: 0.5 },
  multi_step_dev: { coding: 12, reasoning: 7, vision: 0, tools: 10, context: 8, categoryBonus: 6, latencySensitivity: 0.3 },
};

/**
 * Mandatory eligibility filter. Rejects paid, unknown pricing, unavailable,
 * incompatible, cooldown-blocked, or capability-deficient models.
 */
export function evaluateModelEligibility(
  model: ModelOption,
  classification: PromptClassification,
  options?: {
    freeOnly?: boolean;
    excludeIds?: ReadonlySet<string>;
    tracker?: RoutePerformanceTracker;
    now?: number;
  },
): ModelEligibilityResult {
  const freeOnly = options?.freeOnly ?? true;
  const reasons: string[] = [];

  if (options?.excludeIds?.has(model.id)) {
    reasons.push("already_tried_or_excluded");
  }
  if (model.status !== "available") {
    reasons.push(`status_${model.status}`);
  }
  if (freeOnly && (!isVerifiedFreeModel(model) || !isFreeModelId(model.id))) {
    reasons.push("not_verified_free");
  }
  if (
    !Number.isFinite(model.pricing.promptPerMillion) ||
    !Number.isFinite(model.pricing.completionPerMillion) ||
    model.pricing.promptPerMillion < 0 ||
    model.pricing.completionPerMillion < 0
  ) {
    reasons.push("unknown_pricing");
  }
  if (model.contextLimit < Math.min(classification.requiredContextWindow, 4096)) {
    reasons.push("context_window_too_small");
  } else if (
    classification.requiredContextWindow > 4096 &&
    model.contextLimit < classification.requiredContextWindow
  ) {
    reasons.push("insufficient_context_for_request");
  }
  if (classification.requiresVision && !model.capabilities.vision) {
    reasons.push("missing_vision_capability");
  }
  if (classification.requiresTools && !model.capabilities.tools) {
    reasons.push("missing_tool_calling");
  }
  if (
    classification.requiresStructuredOutput &&
    model.capabilities.structuredOutputs === false
  ) {
    reasons.push("missing_structured_output");
  }
  if (
    options?.tracker?.isTemporarilyBlocked(
      model.id,
      classification.category,
      options.now,
    )
  ) {
    reasons.push("temporarily_in_cooldown");
  }

  return { model, eligible: reasons.length === 0, exclusionReasons: reasons };
}

/**
 * Task-aware scoring algorithm over strictly eligible models.
 * Uses conservative defaults when telemetry is absent. Never fabricates benchmarks.
 */
export function rankEligibleModels(
  catalog: readonly ModelOption[],
  classification: PromptClassification,
  options?: {
    freeOnly?: boolean;
    excludeIds?: ReadonlySet<string>;
    tracker?: RoutePerformanceTracker;
    now?: number;
  },
): { ranked: ScoredModel[]; excludedCount: number } {
  const weights = CATEGORY_WEIGHTS[classification.category];
  const eligible: ModelOption[] = [];
  let excludedCount = 0;

  for (const model of catalog) {
    const check = evaluateModelEligibility(model, classification, options);
    if (check.eligible) eligible.push(model);
    else excludedCount += 1;
  }

  const ranked = eligible.map((model): ScoredModel => {
    const capability =
      (model.capabilities.coding ? weights.coding : 0) +
      (model.capabilities.reasoning ? weights.reasoning : 0) +
      (model.capabilities.vision ? weights.vision : 0);

    let categoryMatch = 0;
    if (
      (classification.category === "code_generation" ||
        classification.category === "software_development" ||
        classification.category === "debugging" ||
        classification.category === "project_modification" ||
        classification.category === "multi_step_dev") &&
      model.category === "coding"
    ) {
      categoryMatch = weights.categoryBonus;
    } else if (
      (classification.category === "math" || classification.category === "reasoning") &&
      model.category === "reasoning"
    ) {
      categoryMatch = weights.categoryBonus;
    } else if (
      classification.category === "image_analysis" &&
      model.category === "multimodal"
    ) {
      categoryMatch = weights.categoryBonus;
    } else if (
      (classification.category === "conversation" ||
        classification.category === "writing" ||
        classification.category === "translation") &&
      model.category === "general"
    ) {
      categoryMatch = weights.categoryBonus;
    } else if (
      classification.category === "research" &&
      (model.category === "general" || model.category === "reasoning")
    ) {
      categoryMatch = weights.categoryBonus;
    }

    const toolReliability = model.capabilities.tools ? weights.tools : 0;
    const contextRatio = Math.min(2, model.contextLimit / Math.max(16384, classification.requiredContextWindow));
    const contextFit = Number((contextRatio * (weights.context / 2)).toFixed(3));
    const availability = isVerifiedFreeModel(model) ? 2 : 0;

    const rawAdj = options?.tracker
      ? options.tracker.getScoreAdjustment(model.id, classification.category, options.now)
      : 0;
    const telemetryAdjustment = Number(
      (rawAdj * (0.7 + weights.latencySensitivity * 0.25)).toFixed(3),
    );

    const total = Number(
      (
        capability +
        categoryMatch +
        toolReliability +
        contextFit +
        availability +
        telemetryAdjustment
      ).toFixed(3),
    );

    return {
      model,
      score: total,
      breakdown: {
        capability,
        categoryMatch,
        toolReliability,
        contextFit,
        telemetryAdjustment,
        availability,
      },
    };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.model.id.localeCompare(b.model.id);
  });

  return { ranked, excludedCount };
}

function stageCategory(stage: RouteWorkflowStage, base: RouteTaskCategory): RouteTaskCategory {
  switch (stage) {
    case "planning":
    case "architecture":
      return "reasoning";
    case "research":
      return "research";
    case "debugging":
      return "debugging";
    case "code_review":
      return "codebase_analysis";
    case "validation":
      return base === "debugging" ? "debugging" : "codebase_analysis";
    case "code_generation":
    default:
      return base === "multi_step_dev" ? "software_development" : base;
  }
}

/**
 * Plans sequential multi-model stages for complex tasks while avoiding
 * unnecessary model switches (only switches when a specialized model scores
 * meaningfully higher than keeping the previous compatible model).
 */
export function planWorkflowStages(
  catalog: readonly ModelOption[],
  classification: PromptClassification,
  primaryModel: ModelOption | null,
  options?: {
    freeOnly?: boolean;
    tracker?: RoutePerformanceTracker;
  },
): RouteStageAssignment[] {
  if (!primaryModel || classification.suggestedWorkflow.length === 0) return [];
  const assignments: RouteStageAssignment[] = [];
  let prev: ModelOption = primaryModel;

  for (const stage of classification.suggestedWorkflow) {
    const stageCat = stageCategory(stage, classification.category);
    const stageClass: PromptClassification = {
      ...classification,
      category: stageCat,
      // Keep tool requirement active during code_generation / debugging stages
      requiresTools:
        stage === "code_generation" || stage === "debugging"
          ? classification.requiresTools
          : false,
      requiresReasoning:
        stage === "planning" || stage === "architecture" || stage === "debugging"
          ? true
          : classification.requiresReasoning,
    };

    const { ranked } = rankEligibleModels(catalog, stageClass, {
      freeOnly: options?.freeOnly ?? true,
      tracker: options?.tracker,
    });
    const best = ranked[0];
    const prevEntry = ranked.find((r) => r.model.id === prev.id);

    // Avoid unnecessary model switching unless the specialist clearly beats current model
    const shouldSwitch =
      best &&
      prevEntry &&
      best.model.id !== prev.id &&
      best.score - prevEntry.score >= 4;
    const chosen = shouldSwitch ? best.model : prevEntry ? prev : best?.model ?? prev;

    assignments.push({
      stage,
      model: chosen,
      switchedFromPrevious: assignments.length > 0 && chosen.id !== prev.id,
      reason: shouldSwitch
        ? `Switched to ${chosen.shortLabel} for stronger ${stage} fit`
        : `Kept ${chosen.shortLabel} to preserve stage continuity`,
    });
    prev = chosen;
  }

  return assignments;
}

/**
 * Full deterministic Route Engine decision.
 * Runs in < 1 ms locally with zero external API calls.
 */
export function decideExecutionRoute(
  signals: RouteContextSignals,
  catalog: readonly ModelOption[] = KADO_MODELS,
  options?: {
    tracker?: RoutePerformanceTracker;
    excludeIds?: ReadonlySet<string>;
    now?: number;
  },
): RouteDecisionResult {
  const start = nowMs();
  const freeOnly = signals.freeOnly ?? true;
  const classification = classifyPrompt(signals);

  const { ranked, excludedCount } = rankEligibleModels(catalog, classification, {
    freeOnly,
    excludeIds: options?.excludeIds,
    tracker: options?.tracker,
    now: options?.now,
  });

  const selectedModel = ranked[0]?.model ?? null;
  let executionEngine: RouteExecutionEngine = "assistant";
  if (classification.requiresResearch) {
    executionEngine = "research";
  } else if (classification.pipeline === "agent") {
    executionEngine =
      signals.clineAvailable && classification.requiresTools && selectedModel?.capabilities.tools
        ? "cline"
        : "native-agent";
  }

  const workflowStages =
    classification.complexity === "high" && selectedModel
      ? planWorkflowStages(catalog, classification, selectedModel, {
          freeOnly,
          tracker: options?.tracker,
        })
      : [];

  const routingOverheadMs = Number(Math.max(0, nowMs() - start).toFixed(3));
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `route_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (!selectedModel) {
    const reqs: string[] = [];
    if (freeOnly) reqs.push("verified free pricing");
    if (classification.requiresVision) reqs.push("vision support");
    if (classification.requiresTools) reqs.push("tool calling");
    if (classification.requiredContextWindow > 4096) {
      reqs.push(`${Math.ceil(classification.requiredContextWindow / 1024)}K+ context`);
    }
    return {
      id,
      classification,
      executionPipeline: classification.pipeline,
      executionEngine,
      selectedModel: null,
      rankedCandidates: [],
      excludedCount,
      workflowStages: [],
      routingOverheadMs,
      error: `No compatible free model is currently available${reqs.length ? ` matching: ${reqs.join(", ")}` : ""}. Retry shortly or shorten your request.`,
    };
  }

  return {
    id,
    classification,
    executionPipeline: classification.pipeline,
    executionEngine,
    selectedModel,
    rankedCandidates: ranked,
    excludedCount,
    workflowStages,
    routingOverheadMs,
  };
}
