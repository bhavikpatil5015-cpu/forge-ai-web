/**
 * Orivelo AI — Unified Internal Tool & Capability Router
 *
 * Reorganizes Dev Team, Skills, Automations, and Intelligence Lab as internal,
 * on-demand capabilities rather than standalone user-facing pages.
 *
 * Flow:
 * User request -> Intent detection -> Context analysis -> Relevant tool selection
 *   -> Sequential execution -> Validation -> Final response
 *
 * Simple conversations stay fast and activate zero unnecessary tools.
 */

import { researchIntent } from "./router.ts";

export type InternalCapabilityId =
  | "research_engine"
  | "dev_team"
  | "skills_engine"
  | "workflow_automation"
  | "codegraph"
  | "self_healing"
  | "code_studio"
  | "execution_engine"
  | "context_engine";

export type DevTeamRole =
  | "Team Leader"
  | "Architect"
  | "UI/UX Designer"
  | "Developer"
  | "Tester"
  | "Debugger"
  | "Code Reviewer";

export type InternalSkillId =
  | "research"
  | "coding"
  | "debugging"
  | "planning"
  | "writing"
  | "ui_ux"
  | "code_review";

export interface InternalSkill {
  id: InternalSkillId;
  label: string;
  instruction: string;
}

export const INTERNAL_SKILLS: Readonly<Record<InternalSkillId, InternalSkill>> = {
  research: {
    id: "research",
    label: "Research",
    instruction:
      "Cite verified official sources only. Separate facts from assumptions. Never invent URLs.",
  },
  coding: {
    id: "coding",
    label: "Coding",
    instruction:
      "Produce minimal, typed, idiomatic edits that preserve existing architecture and security boundaries.",
  },
  debugging: {
    id: "debugging",
    label: "Debugging",
    instruction:
      "Classify the error, inspect root cause before patching, and verify fixes with actual checks.",
  },
  planning: {
    id: "planning",
    label: "Planning",
    instruction:
      "Break work into ordered, verifiable steps with clear dependencies and risks.",
  },
  writing: {
    id: "writing",
    label: "Writing",
    instruction:
      "Write clear, concise, structured responses without unnecessary preamble.",
  },
  ui_ux: {
    id: "ui_ux",
    label: "UI/UX Design",
    instruction:
      "Prioritize minimal monochrome hierarchy, accessibility, mobile ergonomics, and zero clutter.",
  },
  code_review: {
    id: "code_review",
    label: "Code Review",
    instruction:
      "Check correctness, security, edge cases, regressions, and maintainability.",
  },
};

export interface InternalRoutePlan {
  kind: "simple" | "research" | "bug_fix" | "ui_design" | "review" | "build_app" | "workflow";
  capabilities: InternalCapabilityId[];
  roles: DevTeamRole[];
  skills: InternalSkill[];
  statuses: string[];
  requiresApproval: boolean;
}

/**
 * Deterministically select only the internal capabilities, Dev Team roles,
 * and compact skill instructions needed for a user request.
 */
export function routeInternalCapabilities(
  prompt: string,
  options: { hasProject?: boolean; hasAttachments?: boolean } = {},
): InternalRoutePlan {
  const q = prompt.trim();
  if (!q) {
    return {
      kind: "simple",
      capabilities: [],
      roles: [],
      skills: [],
      statuses: [],
      requiresApproval: false,
    };
  }

  // 1. External research request
  if (researchIntent(q)) {
    return {
      kind: "research",
      capabilities: ["research_engine", "skills_engine"],
      roles: [],
      skills: [INTERNAL_SKILLS.research],
      statuses: ["Researching documentation"],
      requiresApproval: false,
    };
  }

  // 2. Code review / audit
  if (
    /^(?:review|audit|inspect|check)\b/i.test(q) &&
    /\b(?:code|file|pr|diff|security|project|repo|bug)\b/i.test(q)
  ) {
    return {
      kind: "review",
      capabilities: ["dev_team", "codegraph", "context_engine", "skills_engine"],
      roles: ["Code Reviewer"],
      skills: [INTERNAL_SKILLS.code_review],
      statuses: ["Analyzing project", "Running validation"],
      requiresApproval: false,
    };
  }

  // 3. Bug fix / debugging
  if (
    /\b(?:fix|debug|repair|crash|broken|failing|stack\s*trace|error|bug|theek|sudharo)\b/i.test(
      q,
    )
  ) {
    return {
      kind: "bug_fix",
      capabilities: [
        "dev_team",
        "codegraph",
        "self_healing",
        "execution_engine",
        "skills_engine",
      ],
      roles: ["Developer", "Debugger", "Tester"],
      skills: [INTERNAL_SKILLS.debugging, INTERNAL_SKILLS.coding],
      statuses: ["Analyzing project", "Fixing detected errors", "Running validation"],
      requiresApproval: false,
    };
  }

  // 4. UI / UX redesign or layout work
  if (/\b(?:ui|ux|redesign|layout|styling|css|responsive|mobile\s+view|sidebar|navbar|composer)\b/i.test(q)) {
    return {
      kind: "ui_design",
      capabilities: ["dev_team", "code_studio", "skills_engine"],
      roles: ["UI/UX Designer", "Developer", "Code Reviewer"],
      skills: [INTERNAL_SKILLS.ui_ux, INTERNAL_SKILLS.coding],
      statuses: ["Designing architecture", "Editing files"],
      requiresApproval: false,
    };
  }

  // 5. Full application / feature development
  if (
    /\b(?:build|create|implement|develop|scaffold|generate)\b.*\b(?:app|application|website|api|system|dashboard|feature|service|schema|platform)\b/i.test(
      q,
    )
  ) {
    return {
      kind: "build_app",
      capabilities: [
        "dev_team",
        "workflow_automation",
        "codegraph",
        "context_engine",
        "code_studio",
        "execution_engine",
        "skills_engine",
      ],
      roles: [
        "Team Leader",
        "Architect",
        "UI/UX Designer",
        "Developer",
        "Tester",
        "Code Reviewer",
      ],
      skills: [
        INTERNAL_SKILLS.planning,
        INTERNAL_SKILLS.coding,
        INTERNAL_SKILLS.code_review,
      ],
      statuses: [
        "Designing architecture",
        "Editing files",
        "Running validation",
      ],
      requiresApproval: false,
    };
  }

  // 6. Multi-step workflow / automation request
  if (
    /\b(?:automate|workflow|pipeline|multi-?step|schedule|then|step\s+by\s+step)\b/i.test(
      q,
    ) ||
    options.hasAttachments
  ) {
    const needsApproval = /\b(?:delete|deploy|publish|send\s+email|push|drop\s+table)\b/i.test(q);
    return {
      kind: "workflow",
      capabilities: ["workflow_automation", "skills_engine"],
      roles: ["Team Leader"],
      skills: [INTERNAL_SKILLS.planning],
      statuses: ["Designing architecture"],
      requiresApproval: needsApproval,
    };
  }

  // 7. Simple everyday conversation — zero unnecessary tools or roles!
  return {
    kind: "simple",
    capabilities: [],
    roles: [],
    skills: [],
    statuses: [],
    requiresApproval: false,
  };
}
