/**
 * Orivelo AI — Centralized Product, Documentation, FAQ & Legal Metadata
 *
 * Keeps all marketing pages, footer links, sitemap entries, and legal
 * disclosures consistent and strictly grounded in actual repository capabilities.
 * Zero invented certifications, addresses, or unavailable feature claims.
 */

import { BRAND } from "./brand";

export type CapabilityStatus = "available" | "configured" | "upcoming";

export interface EcosystemModule {
  id: string;
  name: string;
  category: string;
  status: CapabilityStatus;
  statusLabel: string;
  summary: string;
  highlights: string[];
}

export const ECOSYSTEM_MODULES: EcosystemModule[] = [
  {
    id: "chat",
    name: "Orivelo Chat",
    category: "Intelligent AI Assistant",
    status: "available",
    statusLabel: "Available",
    summary:
      "Fast, streaming conversational workspace with dynamic date/time/timezone awareness and natural Hindi, Hinglish, Gujarati, and English understanding.",
    highlights: [
      "Adaptive word-by-word streaming markdown",
      "Dynamic temporal & active project context",
      "Optional handoff to Agent or IDE",
    ],
  },
  {
    id: "agent",
    name: "Orivelo Agent",
    category: "Autonomous Execution",
    status: "available",
    statusLabel: "Available",
    summary:
      "Sequential execution pipeline (Analyze → Plan → Research → Build → Execute → Test → Fix → Verify → Preview) with approval guards and checkpoints.",
    highlights: [
      "Inline timeline, diffs, logs & live preview",
      "Destructive command approval checks",
      "Safety snapshots and rollback support",
    ],
  },
  {
    id: "ide",
    name: "Orivelo IDE",
    category: "Integrated Development Environment",
    status: "available",
    statusLabel: "Available",
    summary:
      "Monochrome VS Code–style web IDE powered by Monaco Editor, xterm.js terminal, multi-tab workspace, search & replace, and browser-local QuickJS.",
    highlights: [
      "Bidirectional Chat ↔ IDE file sync",
      "Unsaved-edit protection & checkpoints",
      "Command Palette, split view & mobile layout",
    ],
  },
  {
    id: "route",
    name: "Orivelo Route Engine",
    category: "Intelligent Tool Orchestration",
    status: "available",
    statusLabel: "Available",
    summary:
      "Deterministic, zero-inference-overhead routing engine that classifies prompt intent, complexity, and language to select the right pipeline and Kado model.",
    highlights: [
      "13 task categories & typo resilience",
      "Adaptive fallback & circuit breakers",
      "Strictly free-only model enforcement",
    ],
  },
  {
    id: "cloud-runtime",
    name: "Cloud Runtime (E2B)",
    category: "Real Linux Execution",
    status: "configured",
    statusLabel: "Server-Configured",
    summary:
      "Isolated Linux containers via E2B for real Node.js/npm/Python installs, builds, tests, terminal commands, and live HTTPS preview URLs.",
    highlights: [
      "Honest offline state when E2B_API_KEY is unset",
      "Per-user budget & idle-shutdown limits",
      "Durable workspace checkpoints in Supabase",
    ],
  },
  {
    id: "codegraph",
    name: "CodeGraph",
    category: "Codebase Intelligence",
    status: "available",
    statusLabel: "Available",
    summary:
      "Tree-sitter-powered dependency and symbol indexing that ranks relevant files within strict token budgets before planning or editing.",
    highlights: [
      "TS/JS, Python, HTML, CSS & JSON parsing",
      "Focused context packs to cut token waste",
      "Excludes secrets & binary assets automatically",
    ],
  },
  {
    id: "research",
    name: "Research Engine",
    category: "Web Search & Inspection",
    status: "configured",
    statusLabel: "Server-Configured",
    summary:
      "Read-only web search via Tavily and optional approved-domain Browser Run for grounded citations without exposing credentials.",
    highlights: [
      "Strict URL allowlist & read-only guardrails",
      "Explicit unavailable status when keys are unset",
      "Cited Markdown summaries & comparisons",
    ],
  },
  {
    id: "self-heal",
    name: "Self-Healing Engine",
    category: "Bounded Error Recovery",
    status: "available",
    statusLabel: "Available",
    summary:
      "Classifies build, test, syntax, type, and asset errors with failure fingerprinting to apply targeted fixes and stop infinite retry loops.",
    highlights: [
      "Repeated-error loop detection",
      "Distinguishes runtime-verified vs static checks",
      "Rollback checkpoints before risky repairs",
    ],
  },
  {
    id: "automation",
    name: "Intelligent Automation",
    category: "Connected Workflows",
    status: "upcoming",
    statusLabel: "In Progress",
    summary:
      "Persistent multi-step workflows, reconnection recovery, and expanded runtime adapters built on the unified Orivelo runtime controller.",
    highlights: [
      "Session replay & monotonic SSE deduplication",
      "Planned Cloudflare Linux runtime adapter",
      "Scheduled & background workspace jobs (upcoming)",
    ],
  },
];

export const SITE_ROUTES = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/features", label: "Features" },
  { href: "/how-it-works", label: "How It Works" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/docs", label: "Documentation" },
  { href: "/faq", label: "FAQ" },
  { href: "/contact", label: "Contact" },
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/cookies", label: "Cookie Policy" },
  { href: "/security", label: "Security" },
] as const;

export const FOOTER_COLUMNS = [
  {
    heading: "Product",
    links: [
      { href: "/features", label: "Features" },
      { href: "/how-it-works", label: "How It Works" },
      { href: "/roadmap", label: "Roadmap" },
      { href: "/workspace", label: "Launch Workspace" },
    ],
  },
  {
    heading: "Resources",
    links: [
      { href: "/docs", label: "Documentation" },
      { href: "/faq", label: "FAQ" },
      { href: "/about", label: "About Orivelo AI" },
      { href: "/contact", label: "Contact & Support" },
    ],
  },
  {
    heading: "Legal & Trust",
    links: [
      { href: "/privacy", label: "Privacy Policy" },
      { href: "/terms", label: "Terms of Service" },
      { href: "/cookies", label: "Cookie Policy" },
      { href: "/security", label: "Security & Data" },
    ],
  },
] as const;

export const ROADMAP_PHASES = [
  {
    phase: "Phase 1 – 4",
    status: "available" as CapabilityStatus,
    label: "Completed",
    title: "Core Workspace, Auth & CodeGraph Foundation",
    items: [
      "Supabase Auth with Row-Level Security & account-isolated cloud sync",
      "Streaming Markdown chat, attachments, drafts & mobile-responsive shell",
      "CodeGraph tree-sitter indexing, Cortex static checks & QuickJS local runner",
      "Kado model registry with deterministic free-only routing",
    ],
  },
  {
    phase: "Phase 5",
    status: "available" as CapabilityStatus,
    label: "Completed",
    title: "Orivelo Route Engine & Unified Runtime",
    items: [
      "Zero-overhead prompt classifier across 13 categories & Indic languages",
      "Monotonic SSE event streaming, deduplication & crash recovery checkpoints",
      "Self-Healing Engine with error fingerprinting and bounded retries",
      "Cross-tab session consistency and mobile suspension recovery",
    ],
  },
  {
    phase: "Phase 6",
    status: "available" as CapabilityStatus,
    label: "Completed",
    title: "E2B Cloud Runtime, Web IDE & System Awareness",
    items: [
      "E2B Cloud Linux Runtime integration with budget limits & HTTPS previews",
      "VS Code–style Orivelo IDE powered by Monaco Editor & xterm.js",
      "Bidirectional Chat ↔ IDE ↔ Cloud sync with unsaved-edit protection",
      "Unified dynamic date/time/timezone, multilingual & live status awareness",
    ],
  },
  {
    phase: "Next",
    status: "upcoming" as CapabilityStatus,
    label: "Upcoming",
    title: "Expanded Runtimes & Persistent Automation",
    items: [
      "Optional Cloudflare Linux Runtime adapter alongside E2B",
      "Scheduled background workflows with explicit user approval gates",
      "Richer collaborative project sharing & review workflows",
      "Expanded automated browser E2E checks across deployed previews",
    ],
  },
];

export const FAQ_ITEMS = [
  {
    q: "What works right now in Orivelo AI?",
    a: "Orivelo Chat (streaming AI assistant), Orivelo Agent (sequential autonomous workflow), Orivelo IDE (Monaco Editor, xterm.js terminal, search, diffs, checkpoints, ZIP import/export, QuickJS local runner), Orivelo Route Engine, CodeGraph, Self-Healing Engine, and Supabase-backed persistence.",
  },
  {
    q: "How does real Linux execution work?",
    a: "When E2B_API_KEY is configured on the server, Orivelo provisions isolated E2B Linux containers for package installation, builds, tests, terminal commands, and live HTTPS previews. When unconfigured, the UI reports it honestly as offline while local editing and QuickJS continue working.",
  },
  {
    q: "Which AI provider powers Orivelo AI?",
    a: "Kado is the sole AI inference provider. Orivelo Route Engine analyzes each request deterministically and routes it to an eligible free-tier Kado model without silently falling back to paid providers or third-party AI vendors.",
  },
  {
    q: "Does Orivelo AI understand Hindi, Hinglish, and Gujarati?",
    a: "Yes. Prompt routing and system context detect English, Hindi (Devanagari), Hinglish (Roman Hindi), and Gujarati — including short messages and common spelling mistakes — and instruct the model to reply naturally and concisely in your preferred language.",
  },
  {
    q: "Do I have to leave Chat to use the IDE?",
    a: "No. Agent activity, file changes, terminal logs, build/test reports, and live previews appear directly inside Chat. An optional “Open in IDE” button lets you jump directly into the exact project and file whenever you want.",
  },
  {
    q: "Where is my data stored and how can I delete it?",
    a: "Conversations, preferences, and private attachments are stored in Supabase scoped by per-user Row-Level Security (RLS). IDE projects stay browser-local by default with optional checkpoints and cloud sync. You can export or delete your account from Settings.",
  },
  {
    q: "How do you protect against destructive actions?",
    a: "Potentially destructive shell commands (such as rm -rf, git reset --hard, git push --force, DROP TABLE, or sudo) and file deletions require explicit user approval before execution. Safety checkpoints protect rollbacks and unsaved IDE edits are never overwritten automatically.",
  },
  {
    q: "Are there any compliance certifications like SOC 2 or ISO 27001?",
    a: "No. Orivelo AI does not claim SOC 2, ISO 27001, HIPAA, or similar third-party certifications. See our Security & Data Protection page for exact technical controls implemented in the codebase.",
  },
];

export const DOCS_SECTIONS = [
  {
    id: "quickstart",
    title: "Quickstart",
    body: "Sign in or create an account via /auth, then open /workspace. Start in Chat for everyday questions, or describe a software task (e.g., “Build a React todo app” or “Website bana do”) to trigger sequential autonomous execution.",
    code: `# Local development (pnpm)\npnpm install\npnpm dev        # Next.js webpack dev server\npnpm typecheck  # TypeScript check\npnpm lint       # ESLint check\npnpm test       # Automated unit & integration tests\npnpm build      # Production webpack build`,
  },
  {
    id: "chat-agent",
    title: "Chat, Agent & Route Engine",
    body: "Every request passes through the deterministic Orivelo Route Engine with zero extra inference overhead. Short factual questions stay on the fast Assistant pipeline; coding, debugging, and project tasks activate the sequential Agent lifecycle (Analyze → Plan → Research → Build → Execute → Test → Fix → Verify → Preview).",
  },
  {
    id: "ide",
    title: "Orivelo IDE",
    body: "Open the IDE from the navigation rail or click “Open in IDE” on any Chat artifact card. The IDE combines Monaco Editor, xterm.js, a QuickJS local WebAssembly runner, workspace-wide search & replace, checkpoints, line-level diffs, and optional live preview — all in a monochrome, mobile-responsive shell.",
  },
  {
    id: "cloud-runtime",
    title: "Cloud Runtime (E2B)",
    body: "Cloud Runtime connects via /api/cloud-runtime using server-side E2B_API_KEY secrets. The key is never exposed to the browser. Per-user concurrency, idle shutdown, and daily/monthly compute budgets protect resources. When unconfigured, the terminal and status bar display an honest offline state.",
  },
  {
    id: "research",
    title: "Research Engine",
    body: "Web search uses Tavily (when TAVILY_API_KEY is configured) and optional read-only Browser Run (when ORIVELO_BROWSER_FREE=1). Queries containing sensitive keywords, credentials, or non-allowlisted URLs are rejected before leaving the server.",
  },
  {
    id: "security-model",
    title: "Security & Approvals",
    body: "All user data in Supabase is isolated via RLS. Destructive runtime commands require explicit user confirmation. Tool outputs, attachments, and history are framed as untrusted data and redacted for common secret patterns before logging.",
  },
];

export const LAST_UPDATED = "December 25, 2026";
export const BRAND_PRODUCTION_URL = BRAND.productionUrl;
