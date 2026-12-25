# Orivelo AI — Development Roadmap

Single source of truth for Orivelo AI Web development. Phases are fixed unless a concrete technical blocker requires changing them.

Status legend:
- `verified` — implemented and confirmed by automated checks or live verification.
- `implemented` — present in source, awaiting live/hosted or environment-specific verification.
- `partial` — working core exists with known gaps or pending completion.
- `blocked` — waiting on an external dependency, environment, approval, or provider.
- `pending` — scheduled for a later phase; not started.

---

## Phase 1 — Production Foundation (Current)

Goal: Consolidate, stabilize, verify, and deploy a clean, secure production website on zero-budget infrastructure.

| Module | Status | Notes |
| --- | --- | --- |
| Hallmark v2.0.0 UI/UX (dual-mode light/dark) | verified | Preserved across landing, auth, and workspace. |
| Font loading (`next/font/google`) | implemented | Replaced `<link>` tags in `src/app/layout.tsx` to resolve `@next/next/no-page-custom-font` warning while keeping Red Hat Display / Text / Mono. |
| Landing page & Auth (email + recovery + Google OAuth route) | implemented | `src/server/auth.ts` and `supabase/functions/forge-private/index.ts` now consistently allow `email` and `google` verified accounts. Live Google provider setup & SMTP remain pending dashboard approval. |
| Assistant, Agent & streaming SSE | verified | Unit/regression tests pass (`pnpm test`); live Kado smoke test pending runtime secret & deployed Worker check. |
| Automatic Orivelo Cortex intent routing | verified | English, Hinglish, and Hindi routing verified by `tests/router.test.mjs`. |
| Code Studio (CodeMirror, tree, search, diffs, checkpoints, rollback) | verified | Core flows verified by `tests/dev-platform.test.mjs` and `tests/phase2.test.mjs`; local browser checks passed at three viewport widths. |
| ZIP import/export & archive safety | verified | Deflate/ratio/path/symlink/size checks pass in `tests/phase2.test.mjs`. |
| QuickJS WASM isolated execution & cancellation | verified | Real QuickJS evaluation, memory/stack/deadline limits, and worker cancellation verified. |
| Sandboxed HTML/CSS website preview | verified | Scriptless iframe sandbox with deny-by-default CSP and safe DOM bridge. |
| Supabase core schema (`20261221162439`, `20261222000000`) & RLS | verified | Verified locally in PGlite (`tests/database.test.mjs`); live hosted state requires separate verification. |
| Pending Studio migration (`20261222010000_studio.sql`) | partial | Verified locally in PGlite (owner isolation, CAS, quotas, rate limit). Awaiting approval to apply to hosted `xmcbdyslpsnjkkqphpvx`. |
| Edge Function (`forge-private`) | partial | Updated to allow verified Google OAuth users alongside email users and reject anonymous users. Deployment awaiting approval. |
| OpenNext Cloudflare build & Wrangler | blocked | Local Termux Android arm64 lacks native `@ast-grep/napi` and `workerd` binaries. Requires Linux CI / Cloudflare Workers Linux build environment. |
| Production build (`next build --webpack`) | verified | Passes locally with Next.js 16.5.3. |
| Chromium browser regression suites | verified | `tests/studio-browser.mjs` and `pnpm test:browser` both pass on 390, 768, and 1440px viewports. |
| Live deployment & post-deploy smoke test | pending | Requires explicit approval before merging, applying DB migrations, or deploying. |

---

## Phase 2 — Intelligence & Model Engine

| Module | Status | Notes |
| --- | --- | --- |
| Multilingual routing and continuity | verified | English, Hindi and Hinglish fixtures cover general chat, planning, development, debugging and follow-ups. Auto routing reevaluates the strategy per turn while retaining the saved conversation. |
| Model orchestration | implemented | Configuration and capability checks, upstream SSE, usage accounting, estimated context and output budgets, cancellation and timeouts. Legacy requests have one retry on selected transient HTTP failures before streaming. No automatic provider fallback. |
| Kado workload restrictions | verified | Local fixtures check the pinned endpoint, pseudonymous identifier, managed key, disabled search, no tools, bounded planning and rate-limit handling. No live Kado calls. |
| Project context | verified | Cortex caches symbol and import scans by file identity and content. It reranks focus, follows local import edges and retrieves bounded excerpts. Regex analysis has limited language and alias coverage. Studio code stays local. |
| Requirements and structured plans | verified | Bounded local plans include questions, risks, candidate files, dependencies, steps, criteria and verification. Strict Zod schema checks run before use. Domain rules cover web, mobile, APIs, services, data, repairs and improvements. |
| Tool selection | verified | The local registry checks workspace, file, dependency, preview and QuickJS inputs and outputs. Planning is read-only. Runtime execution stays in the existing browser flows. |
| Account and project memory | partial | Opt-in predefined notes across six categories, relevance ranking, limits and deletion. Workspace session only. No free-text memory, automatic summarization or durable cross-session retrieval. |
| Response quality | partial | Structured checks, coverage warnings, unsupported action filters and JSON and JS/TS syntax diagnostics. Heuristics can miss false claims or reject legitimate text. No general factual verification. Progress streams while final text waits for validation. |
| Workspace integration | verified | Existing Hallmark chat activity and Studio Run & debug controls. Browser tests cover preparing a local plan, applying and clearing a note, QuickJS and preview. |
| Hosted verification | blocked | Phase 1 remains open. Studio migration, Edge Function, OAuth/SMTP setup and hosted smoke tests remain unconfirmed. No local Kado runtime key. OpenNext packaging failed loading the native @ast-grep/napi binding on Termux. |
| Additional providers and remote tools | pending | [Official-source review and operating limits](PHASE2.md#intelligence-evaluation-on-2026-12-22). No additional provider enabled. See Phase 2.5 for web research. External MCP, executable skills and remote code execution remain disabled. |
| Production integration and Phase 3 | blocked | Isolated on phase2/intelligence-local. Requires Phase 1 completion, hosted verification and explicit approval. No deployment or autonomous development work. |

### Local evaluation — 2026-12-22

The baseline passed 49 tests. The expanded suite passed 68 of 68. TypeScript, ESLint and the Next.js webpack production build passed. Next.js warned about the missing metadataBase setting. Both Chromium suites passed at 390, 768 and 1440 px using fixture Auth and local PGlite. The browser tests use the current product names from the brand module.

The following measurements come from one run of `node tests/benchmark.mjs` on the local device. Cached inspections use the same 100 TypeScript file objects. Times exclude browser rendering, full Studio static analysis and network latency.

| Operation | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Intent and requirement extraction | 3,000 | 0.0014 ms | 0.0040 ms |
| Warm project inspection | 100 | 1.9711 ms | 2.4386 ms |
| Warm inspection plus plan | 100 | 1.9909 ms | 2.2630 ms |

The fixture contained 333,190 bytes of source. Selected excerpts with their metadata occupied 584 bytes for one targeted symbol query. Routing and local planning required zero model requests. Processing and verifying 100 in-memory SSE responses made 100 mock fetch calls and averaged 1.67 ms per response. Live throughput, accuracy and token consumption remain unmeasured.

---

## Phase 2.5 — Agent Orchestrator & Autonomous Browser

**Status — partial.** Local implementation and controlled Chromium checks are available. Hosted search and Browser Run require verification before Phase 3.

| Module | Status | Notes |
| --- | --- | --- |
| Routing and planning | implemented | The composer and server share deterministic research and calculation intent detection (`src/lib/router.ts`, `src/lib/math.ts`). The authenticated run route verifies the saved prompt, scopes history and project context, and delegates to deterministic calculation, the agent executor, or read-only research. `preparePlan()` asks clarification questions only when genuinely needed. |
| Scheduling and recovery | implemented | Research orders ready tasks by priority and dependency, runs sequentially, and stops after 35 seconds. One transient HTTP retry for search and one bounded transient retry for agent execution stages. Retry in the same account and conversation can reuse validated evidence for 60 seconds on the same worker (with expired checkpoint pruning). No durable queue or screenshot storage. |
| Search and comparison | implemented | Tavily basic search (`TAVILY_API_KEY` trimmed), up to five results. Ranked, cited excerpts or a comparison table, with JSON for structured requests. Search receives only the current public request. Web content cannot invoke tools and is never passed to a model during research. |
| Browser | partial | Cloudflare Puppeteer sessions (`browseMany` reuses one browser session across multi-URL comparisons, `browse` delegates to it), exact approved HTTPS hosts, GET only, blocked redirects and page scripts, 32 requests per session, up to two initial URLs. One named same-site link and a scroll are supported. Script-dependent pages may be unreadable. |
| Activity | implemented | Actual SSE stages, URL, cancellation, and expandable JPEG captures for requested visual or interaction steps. Only the latest frame is retained per recent conversation in memory. |
| Deterministic math & verification | verified | Safe recursive-descent evaluator (`src/lib/math.ts`) handles direct calculations with zero model calls, and `verify()` (`src/server/verification.ts`) checks inline arithmetic claims in model responses. |
| Auth & mobile stability | implemented | `auth-client.tsx` resets OAuth/submit busy state on `pageshow` (bfcache/back-navigation fix), complementing 401 single-retry, `proxy.ts` cookie preservation, and `restoreSelection` across reloads/mode switches. |
| Tool permissions | partial | Existing local tools and approved text workflows remain separate. No sensitive web actions, authenticated browsing, external MCP servers or executable third-party skills are enabled. No change to Kado tool or coding permissions. |

Local verification passed all 85 unit tests (`pnpm test`), `pnpm lint`, `pnpm typecheck`, and the Next.js webpack production build (`pnpm build`). Both Chromium suites (`pnpm test:browser` and `node tests/studio-browser.mjs`) passed at 390, 768 and 1440 px. Browser checks covered navigation, a real link click, scrolling, JPEG capture, expanding the captured frame in chat and the unavailable-browser error. The existing `metadataBase` warning remains. Remaining blockers for live production verification: missing local/hosted secrets (`TAVILY_API_KEY`, `ORIVELO_BROWSER_FREE`, `KADO_API_KEY`, `SUPABASE_SECRET_KEY`) and Linux CI required for OpenNext/Wrangler packaging.

### Free-tier setup and verification

- Use [Tavily's free account](https://docs.tavily.com/documentation/api-credits) with pay-as-you-go disabled and set server secret `TAVILY_API_KEY`. The free allowance is 1,000 credits per month.
- Use [Cloudflare Browser Run on Workers Free](https://developers.cloudflare.com/browser-run/pricing/) with the `ORIVELO_BROWSER` binding in `wrangler.jsonc`. Set `ORIVELO_BROWSER_FREE=1` only after confirming Workers Free. The free allowance is 10 browser minutes per day. The flag is operator confirmation and cannot detect the billing plan. [Session guardrails](https://developers.cloudflare.com/browser-run/features/guardrails/) supplement request interception.
- Leave both settings unset to disable research. No paid fallback. No deployment, hosted credential changes or live provider calls were made during local checks.
- Try “Search the web for current React releases”, “Take a screenshot of https://react.dev/” or “Compare https://react.dev/ and https://nextjs.org/”. The reviewed host list is in `src/server/browser.ts`. Use only public information. Never include secrets in search prompts.
- Before releasing, verify the OpenNext build on Linux, live citations, free-tier limits, browser isolation, cancellation and screenshot delivery with an authorized test account. Local Chromium uses controlled HTML and a Playwright adapter. Search tests use fixture responses.

---

## Phase 2.6 — Clean UI & Web Search Integration

**Status — implemented (local verification complete; live hosted verification pending).**

| Module | Status | Notes |
| --- | --- | --- |
| Minimal chat header & empty state | verified | Removed the synced status badge, theme toggle, and right-side activity panel toggle from `.app-top`. Removed suggested prompt cards, introductory descriptions, agent preview pills, and the persistent Kado notice below the composer. Centered the new chat welcome heading and composer while preserving Auto, Assistant, and Agent modes. |
| Settings & Privacy consolidation | verified | Moved live cloud sync status (with retry) and appearance controls into Settings (`General` and `Data & Privacy`), and moved Kado provider and sponsored-content disclosures into Settings (`Intelligence` and `Data & Privacy`) while retaining response-level sponsorship rules. |
| Layout stability & session restoration | verified | Fixed `useWorkspace` `ready` state gating to eliminate session-restoration view/conversation flickering on reload, and tightened `.app-main` / `.chat-shell.is-empty` flex sizing to prevent overflow and unnecessary scrolling across 390, 768, and 1440 px viewports. |
| Tavily Web Search integration | implemented | Added bounded 5-minute query caching, per-account hourly and global daily free-tier quota protection, 12s per-request fetch timeouts, fast-fail 429/432/433 quota handling, title-enriched source citations, query-string URL support for search results (`publicLink`), and combined Web Search + Browser Run evidence merging. Live Tavily calls remain unverified locally because `TAVILY_API_KEY` is not set in `.env.local`. |
| Autonomous Browser preservation | verified | Preserved `ORIVELO_BROWSER` binding in `wrangler.jsonc` and `ORIVELO_BROWSER_FREE=1` server check in `src/server/research.ts`. |

Local verification after final edits passed `pnpm typecheck`, `pnpm lint` (0 errors, 0 warnings), all 86 unit tests (`pnpm test`), `pnpm build` (`next build --webpack`), and both Chromium suites (`pnpm test:browser` and `node tests/studio-browser.mjs`) at 390, 768, and 1440 px. Remaining items for live production verification: setting `TAVILY_API_KEY` in the server environment, confirming `ORIVELO_BROWSER_FREE=1` on Workers Free, and deploying via Linux CI for OpenNext/Wrangler.

---

## Phase 3 — Autonomous Development Agent

**Status — implemented (local verification complete; remote execution & authorized coding model remain deferred).**

| Module | Status | Notes |
| --- | --- | --- |
| Unified Development Agent & sequential roles (`src/lib/dev-agent.ts`) | verified | State-driven workflow (`understand → inspect → plan → implement → validate → debug → review → complete`) invoking only needed sequential roles (`Architect`, `Developer`, `Debugger`, `Tester`, `Reviewer`). Enforces bounded retries (`3`), step cap (`14`), loop detection, and history summarization. |
| Secure Studio tool layer (`src/lib/dev-tools.ts`) | verified | Schema-validated `readFileTool`, `createFileTool`, `editFileTool`, `applyPatchTool`, `renameFileTool`, `deleteFileTool`, `searchProjectTool`, `createCheckpointTool`, `restoreCheckpointTool`, and ZIP import/export. Enforces path normalization, sensitive-file protection (`.env`, `wrangler.jsonc`, keys/locks), revision checks, and explicit confirmation for destructive edits. |
| Multi-file creation, debugging & review (`src/lib/dev-agent.ts`) | verified | Verified by `tests/phase3-agent.test.mjs`: multi-file website scaffolding (`index.html`, `styles.css`, `app.js`, `README.md`), API/SQL schema scaffolding, targeted patching, deterministic JSON/JS/missing-asset debugging (`Debugger`), QuickJS/Preview/Cortex validation (`Tester`), and secret/change-verification gating (`Reviewer`). |
| Live Development Experience (`src/components/workspace/dev-agent-panel.tsx`) | implemented | Integrated into Agent mode in `chat-workspace.tsx` and synced with Code Studio (`forge:dev-projects:<userId>`). Displays active role, workflow stages, expandable diffs, real validation results, destructive-action confirmation, and Stop / Resume / Rollback controls. |
| Provider restriction honesty & execution limits | verified | Respects `codingRoute()` (`src/server/providers.ts`): never routes autonomous coding loops through Kado; surfaces provider limitation notice instead of simulating LLM coding. Uses QuickJS WASM + Preview + Cortex static analysis only (Node/Python/shell/build execution deferred to Phase 4). |

Local verification passed `pnpm typecheck`, `pnpm lint` (0 errors, 0 warnings), **91/91** unit tests (`pnpm test`, including `tests/phase3-agent.test.mjs`), `pnpm build` (`next build --webpack`), `pnpm test:browser` (`390px`, `768px`, `1440px`), and `node tests/studio-browser.mjs` (`390px`, `768px`, `1440px`). Remaining blockers before full LLM-driven autonomous coding: configuring an authorized `coding-runtime` provider slot and Phase 4 isolated execution sandbox.

---

## Phase 3.2 — Advanced Autonomous Development Engine

**Status — implemented (local verification complete; hosted migrations, queue consumer, and remote sandbox remain gated).** See [PHASE3.2.md](PHASE3.2.md) for full details and benchmarks.

| Module | Status | Notes |
| --- | --- | --- |
| CodeGraph 2.0 (`src/lib/engine/graph.ts`) | verified | `tsconfig.json` path aliases, verified vs heuristic edge confidence, barrel re-exports, `get_reverse_dependencies`, `detect_cycles`, `get_component_tree`, `get_api_db_map`, `analyze_change_impact_detail`. |
| Intelligent Context Engine (`src/lib/engine/context.ts`) | verified | Personalized PageRank power-iteration ranking, BM25 + symbol + path + stack-trace + recency weighting, deduplication, progressive expansion (`0/1/2`), strict UTF-8 byte budget. Zero embeddings required. |
| Self-Healing Engine (`src/lib/engine/self-heal.ts`, `src/lib/dev-agent.ts`) | verified | Error classification (9 categories), stack-trace frame parsing, repeated-error fingerprinting, bounded attempts, explicit `runtime_verified` vs `static_analysis` mode. |
| Persistent Autonomous Operations (`supabase/migrations/20261223010000_engine_v2.sql`) | partial | Verified locally in PGlite (leases, visibility-timeout reclaim, heartbeats, idempotent enqueue, stale-worker rejection, RLS). Awaiting approval to apply to hosted DB and activate consumer. |
| Unified Execution Engine (`src/lib/engine/runtime.ts`) | verified | Full capability matrix covering JS/TS (QuickJS), preview, logs, cancellation, and honest unavailability for Node/Python/terminal/install/build/server. |
| Technical Research Engine (`src/server/technical.ts`) | verified | `verifyCitationUrl()`, `analyzePackageCompatibility()`, and `instructionIsolation: "data-only"` untrusted framing. |
| Advanced Git Engine (`src/lib/engine/git.ts`, `src/lib/engine/registry.ts`) | verified | `git_checkout` with uncommitted-change protection and non-destructive `git_merge_preview` conflict detection. |

Local verification passed `pnpm typecheck`, `pnpm lint` (0 errors, 0 warnings), **101/101** unit tests (`pnpm test`, including `tests/phase3.2.test.mjs`), `pnpm build` (`next build --webpack`), and `pnpm benchmark:engine` (cold indexing `-18.6%`, incremental `-16.9%`, PPR context pack `6.01 ms`).

---

## Phase 3.3 — Reliability, Research 2.0, Session Recovery, Mobile UX & Deployment Tracking

**Status — implemented (local verification complete; hosted migrations and production deployment remain gated).** See [PHASE3.3.md](PHASE3.3.md) for root causes, changes, and verification matrix.

| Module | Status | Notes |
| --- | --- | --- |
| Offline-first Supabase sync (`src/lib/cloud.ts`) | verified (local) | Durable `forge:offline:<user>` snapshots, `mergeWorkspaceStates()` deduplication, `online` reconnection, and exponential backoff retries (`1s–30s`). |
| Research Engine 2.0 (`src/server/research.ts`) | verified (local) | URL canonicalization, query decomposition, content fingerprinting, semantic citation deduplication, official-doc authority ranking, and outdated-year warnings. |
| Session restoration (`src/components/workspace/use-workspace.ts`) | verified (local) | `visibilitychange` / `pagehide` background suspension safety, independent `assistantChat` / `agentChat` persistence, clean `store.dispose()`. |
| Self-Healing Engine 2.0 (`src/lib/engine/self-heal.ts`) | verified (local) | Dependency-aware `planRepair()`, high-risk approval gating, rollback checkpoint tracking, and preserved-success tracking. |
| Deployment version tracking (`/api/version`) | verified (local) | Build-time real Git SHA/branch/env/timestamp metadata (`scripts/build-meta.mjs`), `no-store` caching, mismatch detection, live display in Settings → About. |
| Conversation budget summarizer (`src/lib/engine/conversation-budget.ts`) | verified (local) | Compacts older turns while preserving technical decisions; explicit `provider` vs `estimated` token labeling. |
| Code Studio mobile UX (`src/app/globals.css`) | implemented | `100dvh`, `overflow-x: hidden`, `overscroll-behavior: contain`, touch scrolling momentum, `36px` tree touch targets. |

---

## Phase 3.3.1 — Production Activation & Verification

**Status — audit complete; hosted migrations and production deploy awaiting explicit approval.** See [PHASE3.3.1.md](PHASE3.3.1.md) for migration audit, rollback SQL, CI status, and approval gates.

- Audited `20261222010000_studio.sql`, `20261223000000_engine.sql`, and `20261223010000_engine_v2.sql` (purely additive, RLS enforced, `service_role`-only consumer RPCs, rollback SQL documented).
- Verified latest GitHub Actions Linux CI runs on `main` (`5/5` green, `Phase 3.2` passed in `2m9s` including OpenNext & Wrangler dry-run).
- Added `ORIVELO_COMMIT_SHA`, `ORIVELO_BRANCH`, and `ORIVELO_ENV` to `.github/workflows/ci.yml` so deployed builds report the exact commit SHA on `/api/version`.
- No hosted database changes or production deployments were performed.

---

## Phase 4 — OpenRouter Integration & Model Selector (Local)

**Status — implemented & verified locally; production activation consolidated with Phase 3.3.1.** See [PHASE4.md](PHASE4.md) for architecture, free-only policy, and consolidated activation plan.

| Module | Status | Notes |
| --- | --- | --- |
| OpenRouter model catalog (`src/lib/models.ts`, `/api/models`) | verified (local) | Curated `:free` allowlist with `ORIVELO_OPENROUTER_FREE_ONLY` enabled by default (`!== "0"`). |
| Provider routing & isolation (`src/server/providers.ts`, `intelligence.ts`) | verified (local) | OpenRouter selected first when `OPENROUTER_API_KEY` is set; endpoint isolation, `HTTP-Referer`/`X-Title`, `sk-or-*` redaction, no silent cross-provider fallback. |
| Composer Model Selector (`composer.tsx`, `use-conversations.ts`) | verified (local) | Monochrome per-account persisted selector (`forge:<user>:model`) labeled `(Free)`. |
| Metering migration (`20261223020000_openrouter_models.sql`) | verified (PGlite) | Additive `provider` and `model_id` columns on `usage_records`; awaiting consolidated hosted DB activation. |
| Tests & CI | verified (local) | `110/110` tests passed, `typecheck` & `lint` clean. |

---

## Phase 4.1 — Intelligent Model Engine & Monochrome Model Picker (Local)

**Status — verified locally (`113/113` tests, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE4.1.md](PHASE4.1.md) for full details.

| Module | Status | Notes |
| --- | --- | --- |
| Live OpenRouter discovery (`src/server/model-registry.ts`, `/api/models`) | implemented | Cached 10m live fetch, strict zero-cost pricing check (`prompt === 0 && completion === 0`), deprecation/context flags, honest fallback allowlist. |
| Capability-aware router (`src/lib/models.ts`) | implemented | `Auto` / `Free` / `Manual` modes across `coding`, `reasoning`, `general`, `multimodal`, and `tools`. Never silently falls back to paid models. |
| Independent model prefs (`use-conversations.ts`) | implemented | Separate `forge:<user>:model:assistant` and `forge:<user>:model:agent` persistence. |
| Monochrome Model Picker (`model-picker.tsx`, `globals.css`) | verified (local) | Searchable modal/mobile drawer, capability filters, `44px` touch targets, safe-area insets, reduced-motion support. |

---

## Phase 4.2 — Product UI/UX Refinement & Live Provider Status (Local)

**Status — verified locally (`113/113` tests, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE4.2.md](PHASE4.2.md) for details.

- Added global monochrome `:focus-visible` outlines, thin monochrome scrollbars, `overflow-x: hidden` guards, refined composer focus border, and `<= 380px` mobile tightening in `src/app/globals.css`.
- Added live `GET /api/models` provider/free-only/catalog status inside `Settings → Intelligence` (`src/components/workspace/account.tsx`).
- Preserved landing page, OpenRouter free-only protections, CodeGraph/Research/Self-Healing/Execution engines, and pending migrations.

---

## Phase 4.3 — UI/UX Audit Fixes & Refinement (Local)

**Status — verified locally (`117/117` tests, `pnpm build` 0 warnings, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE4.3.md](PHASE4.3.md) for per-item status matrix.

- Fixed all 6 undefined `var(--color-surface)` references in `src/app/globals.css` (`--color-paper-2` / `--color-paper-3`).
- Moved welcome + composer first in empty Agent view with collapsible development panels below (`chat-workspace.tsx`).
- Added validated `metadataBase` in `src/app/layout.tsx` (eliminating OpenGraph/Twitter build warning) and updated landing FAQ for OpenRouter free-only (`src/app/page.tsx`).
- Added zero-dependency safe React syntax highlighting (`src/lib/code-highlight.ts`) in chat code blocks (`messages.tsx`).
- Converted mobile Code Studio explorer into a collapsible overlay drawer with backdrop (`code-studio.tsx`, `globals.css`).
- Added regression tests (`tests/phase4.3-ui.test.mjs`). Component splits for `code-studio.tsx` / `account.tsx` and desktop drag-resizing remain explicitly marked pending.

---

## Phase 4.4 — Final UI/UX Cleanup (Local)

**Status — verified locally (`117/117` tests, `0` warnings, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE4.4.md](PHASE4.4.md) for details.

- Unified single-container Composer with compact mode dropdown, integrated model trigger, and `30px` visual icon controls (`44px` mobile hit area).
- Minimal `Select model` menu / adaptive `65dvh` mobile bottom sheet replacing the bulky picker; opt-in `i` details toggle.
- Removed square sparkle/bot icon above Chat welcome heading; anchored Settings & Profile at the bottom of `sidebar.tsx`.
- Extracted `IntelligenceSection` and `AboutSection` into `src/components/workspace/settings/` (cutting ~172 lines from `account.tsx`) and removed outdated Kado-only copy.

---

## Phase 4.5 — Sidebar, Settings, Profile & Studio Resizer (Local)

**Status — verified locally (`0` errors, `0` warnings, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE4.5.md](PHASE4.5.md) for details.

- Reorganized Settings into 9 categories (`Profile`, `General`, `Appearance`, `Intelligence`, `Usage`, `Development`, `Data & Privacy`, `Security`, `About`) with flat hairline `.settings-section` rows.
- Extracted `ProfileSection` (with explicit Save changes) and `UsageSection` into `src/components/workspace/settings/`.
- Added dedicated mobile Settings category screens (`<= 768px`) with `← Settings` back navigation.
- Added desktop draggable explorer resizer (`180px`–`420px`) in `code-studio.tsx`, preserving mobile overlay drawer.
- Preserved completed Composer, Model Picker, Chat Home (`a8ba0f2`), backend, and pending migrations.

---

## Internal Tools & Workspace Architecture Cleanup (Local)

**Status — verified locally (`124/124` tests, `0` warnings, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.**

- Removed standalone **Intelligence Lab**, **Dev Team**, **Skills**, and **Automations** pages from primary user-facing navigation (`src/components/workspace/nav-rail.tsx`). Navigation now contains only **Assistant**, **Agent**, **Code Studio**, **Settings**, and **Profile** (plus sidebar search/history/new chat).
- Legacy `?view=team|operations` routes cleanly into the unified **Agent** workspace; `?view=lab|skills` routes into **Assistant** (`src/components/workspace/layout.tsx`) without destructive database changes or deleting backend capabilities.
- Created centralized **Internal Tool & Capability Router** (`src/lib/internal-router.ts`) connecting `research_engine`, `dev_team` (7 roles activated selectively), `skills_engine` (compact task-scoped instructions), `workflow_automation`, `codegraph`, `self_healing`, `code_studio`, `execution_engine`, and `context_engine`.
- Added unit tests (`tests/internal-router.test.mjs`) verifying zero unnecessary tool activation on simple chats, selective role activation, and approval gating for sensitive workflows.

---

## Phase 5 — Cline SDK Audit, Runtime Adapter & Settings Integrations (Local)

**Status — verified locally (`127/127` tests, `0` warnings, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE5-CLINE.md](PHASE5-CLINE.md) for exact npm version/size audit and remaining Node 22+ runtime blocker.

- Audited official `@cline/*@0.2.3` (`Apache-2.0`, `node >= 22`) packages: `@cline/agents` directly depends on `@cline/llms` (`14.56 MB` unpacked with AWS/Vertex/SAP providers), which exceeds Cloudflare Workers Free bundle budgets.
- Built zero-bloat Cline-compatible runtime adapter (`src/lib/engine/cline-adapter.ts`) with single-engine invariant, honest Worker fallback, `ToolLoopGuard`, and typed safe tool registry.
- Added `GET /api/integrations` (zero secrets, live `?check=1` reachability test) and Settings → **Integrations** (`src/components/workspace/settings/integrations-section.tsx`) with dedicated **Cline** and **OpenRouter** cards.
- Added unit tests (`tests/phase5-cline.test.mjs`). No standalone Cline sidebar page, no hosted DB mutations, no production deployment.

---

## Landing Experience Redesign — Cinematic Monochrome (Local)

**Status — implemented & visually verified locally; deployment awaiting approval.** See [LANDING-EXPERIENCE.md](LANDING-EXPERIENCE.md) for the design system, motion architecture, measured Web Vitals, and limitations.

- Transformed `/` into a monochrome editorial landing experience (`src/app/landing.css`, `src/components/landing/`) using existing `framer-motion` v15 (`<MotionConfig reducedMotion="user">`) plus a zero-dependency 3D-projected HTML5 Canvas intelligence core (`intelligence-core.tsx`, lazy-loaded via `next/dynamic` with static SVG fallback).
- Added skippable first-visit opening sequence (`opening-sequence.tsx`), minimal sticky header with scroll progress (`landing-header.tsx`), interactive Assistant / Agent / Code Studio product demos (`product-showcase.tsx`, clearly labeled simulated/interactive), seamless Black → White Intelligence Architecture band (`architecture-section.tsx`), principles, FAQ accordion, final cinematic CTA, and minimal footer.
- Verified with `pnpm typecheck`, `pnpm lint`, `pnpm build` (`/` static), `tests/phase4.3-ui.test.mjs` (`4/4`), and Playwright Chromium at `360`, `390`, `768`, `1440`, and `1920px` (`0px` overflow, `0` console errors, local loopback `LCP 744 ms`, `CLS 0`, `210 KB` JS across `7` requests).
- Playwright video capture (`ffmpeg-linux`) and Lighthouse CLI remain unavailable on Termux Android; preserved all auth, workspace, OpenRouter, Cline, Supabase, and Cloudflare code without deploying.

---

## Phase 5.1 — Guarded Tool Execution, Honest Checks & CI Fix (Local)

**Status — verified locally (`129/129` tests, `0` warnings, `pnpm build`, Chromium `390/768/1440px`); Linux CI triggered.** See [PHASE5.1.md](PHASE5.1.md) for full matrix and blockers.

- Fixed `9d7fb38` Linux CI failure in `tests/phase4.3-ui.test.mjs` (landing FAQ moved to `landing-experience.tsx`).
- Added `executeGuardedToolCall()` and `truncateToolOutput()` to `src/lib/engine/cline-adapter.ts`.
- Separated OpenRouter public catalog reachability from `authenticatedInference` and added `toolCalling` free-model check in `src/app/api/integrations/route.ts`.
- Added unit tests (`tests/phase5.1-runtime.test.mjs`).

---

## Phase 5.2 — Real-Time Pipeline Stabilization & Verified Audits (Local)

**Status — verified locally (`133/133` tests, `pnpm typecheck`, `pnpm lint`, `pnpm build`).** See [PHASE5.2-STABILIZATION.md](PHASE5.2-STABILIZATION.md) for complete repair summary, classification matrix, and activation checklist.

- Enforced zero-cost validation across **all** OpenRouter pricing fields (`prompt`, `completion`, `image`, `request`, `input_cache_read`, `input_cache_write`, `internal_reasoning`, `web_search`) and keyed discovery cache by `freeOnly` (`src/server/model-registry.ts`).
- Added streaming `delta.tool_calls` accumulation, optional `tools`/`tool_choice`, and bounded `Retry-After` `429` backoff to `complete()` (`src/server/intelligence.ts`).
- Connected `routeInternalCapabilities()` into `orchestrate()`/`execute()` (`src/server/agent.ts`) and `summarizeConversationHistory()` into `context()` (`src/server/intelligence.ts`).
- Added monotonic `seq` IDs and structured execution events (`task_started`, `context_retrieved`, `validation_started`, `task_completed`, `task_failed`, `task_cancelled`) to `src/app/api/run/route.ts`.
- Completed verified `@cline/agents@0.2.3` tarball inspection (`170 KB` raw / `46.4 KB` gzip, browser export, zero `node:fs`/`aws-sdk`, only 3 `@cline/llms` imports). Stored as `CLINE_BUNDLE_AUDIT`.
- Consolidated duplicate `Phase 4` and `Phase 5` roadmap headings below into the single canonical roadmap history.

---

## Phase 5.2.2 — Real-Time Runtime Completion (Local)

**Status — locally verified (`146/146` tests, `pnpm typecheck`, `pnpm lint`, `pnpm build`, Chromium `390/768/1440px`, PGlite migration checks).** See [PHASE5.2.2.md](PHASE5.2.2.md) for full status matrix, benchmarks, security checks, and remaining external blockers.

- Added AntiGem-inspired `UnifiedRuntimeController` (`src/lib/engine/unified-runtime.ts`) with persistent session IDs, cross-tab sync (`BroadcastChannel` + `storage` fallback), mobile suspension recovery hooks, monotonic seq dedupe, idempotency guards, heartbeat/stale detection, bounded exponential backoff, checkpoint recovery, secret redaction, prompt-injection framing, and Code Studio unsaved-edit/revision conflict protection.
- Added additive RLS-protected migration `supabase/migrations/20261224000000_runtime_sessions.sql` (verified locally in PGlite; hosted DB untouched), server persistence adapter `src/server/runtime-store.ts`, and `GET/POST /api/runtime` replay/control endpoint.
- Hardened `src/lib/sse.ts`, `src/app/api/run/route.ts`, `src/server/cline-bridge.ts` (malformed tool JSON safety, `toolCallId` dedupe, strict free-only fallback), and `src/lib/engine/cline-runtime.ts` (`execute_script` tool + untrusted data framing).
- Added lazy-loaded Pyodide `0.27.5` browser runner (`src/lib/engine/python-runner.ts`, zero Worker bundle bloat) and improved `src/lib/preview.ts` leading-slash multi-file asset resolution.

### Phase 5.2.3 — Live Runtime Activation & End-to-End Verification

- Wired `UnifiedRuntimeController` directly into `src/components/workspace/use-conversations.ts` (auto-init on mount, cross-tab/mobile hooks, `task_started` / stage / `task_completed` transitions, completion checkpoints, clean disposal) and connected SSE deduplication + `/api/runtime` helpers in `src/lib/orivelo-service.ts`.
- Upgraded `src/lib/engine/python-runner.ts` to reuse a lazy-initialized Pyodide Web Worker across runs (terminating only on cancel/timeout/error/dispose) and routed `.py` execution through `src/lib/runtime-manager.ts`, `src/lib/tools.ts`, and `src/lib/studio-task.ts`.
- Verified Linux CI packaging for `100763b` (run `51578615002`: **success**, `Total Upload: 9862.20 KiB / gzip: 2135.06 KiB`), passed `155/155` tests (including `tests/phase5.2.3-live-runtime.test.mjs`), `pnpm build`, `pnpm benchmark:engine` (`cold: 314.79 ms`, `incremental: 26.35 ms`), and browser verification at `390px`, `768px`, and `1440px`.
- Live OpenRouter inference and hosted Supabase migration activation remain blocked on external credentials/approval (`PHASE5.2.3.md`).

### Phase 5.3 — Intelligent Route Engine

- Replaced both composer **Auto** dropdowns with a single compact **Route** control featuring a monochrome 16px split-arrow SVG icon (`src/components/workspace/route-icon.tsx`, `src/components/workspace/composer.tsx`).
- Implemented the centralized deterministic Route Engine (`src/lib/route-engine.ts`, `src/server/route-engine.ts`) covering all 13 task categories, strict zero-cost model eligibility filtering, task-aware scoring weights, Cline vs native Agent selection, sequential multi-model stage planning, automatic bounded fallback/recovery with cooldowns and circuit breakers, and privacy-preserving Laplace-smoothed telemetry.
- Integrated Route into `src/app/api/run/route.ts`, `src/app/api/runtime/route.ts`, `src/server/agent.ts`, `src/server/cline-bridge.ts`, `src/server/model-registry.ts`, and `src/lib/engine/session-manager.ts`, emitting genuine runtime SSE events (`routing_started`, `intent_classified`, `model_selected`, `pipeline_selected`, `model_fallback`, `runtime_initialized`).
- Added additive prepare-only migration `supabase/migrations/20261224010000_route_metrics.sql` (not applied to hosted Supabase) and regression tests in `tests/phase5.3-route.test.mjs` (`11/11` passing; Route overhead `0.0682 ms/request`).
- Verified `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm benchmark:engine`, `node tests/studio-browser.mjs`, and `pnpm test:browser` at `390px`, `768px`, and `1440px` (`PHASE5.3.md`).

### Phase 5.4.1 — Unified Sandbox Engine & Real Agent Execution

- Fixed the root cause of text-only Agent responses by replacing `clineAvailable: false` in `src/app/api/run/route.ts` with a real authenticated server ↔ browser tool execution bridge (`src/server/tool-bridge.ts`, `src/lib/sandbox/bridge-client.ts`, `POST /api/runtime` `tool_result`) driving `@cline/agents@0.2.3` (`src/lib/engine/cline-runtime.ts`) with all 13 typed Sandbox tools.
- Added the authoritative persistent virtual filesystem (`src/lib/sandbox/filesystem.ts`: OPFS → IndexedDB → memory, mirroring `forge:dev-projects:${userId}`), shared execution contract (`src/lib/sandbox/types.ts`), and centralized `SandboxEngine` (`src/lib/sandbox/engine.ts`) reusing `RuntimeManager`, `buildLivePreview()`, `self-heal.ts`, and `UnifiedRuntimeController`.
- Upgraded `src/lib/preview.ts` with `buildLivePreview()` and `src/components/workspace/site-preview.tsx` to render genuine interactive multi-file HTML/CSS/JS/TS previews inside an opaque-origin sandboxed iframe (`sandbox="allow-scripts"`, `connect-src 'none'`, nonce-verified `postMessage` console/error bridge) while preserving backward-compatible scriptless `preview()`.
- Connected automatic project activation and unsaved-editor conflict protection in `src/components/workspace/code-studio.tsx`, `src/components/workspace/use-conversations.ts`, and `src/components/workspace/layout.tsx`.
- Investigated Phase 5.3 CodeGraph benchmark variance (`graph.ts` untouched since Phase 3.2 `08b8c89`; back-to-back runs `28.67 ms` vs `93.30 ms` confirm host CPU jitter rather than a code regression).
- Verified `172/172` tests passing (`tests/phase5.4.1-sandbox.test.mjs` 5/5). Live OpenRouter model-driven acceptance tests (Tests A–F) remain blocked on `OPENROUTER_API_KEY` (`PHASE5.4.1.md`).

### Deferred Infrastructure (Consolidated from Earlier Phase 4/5 Placeholders)

- **Execution Infrastructure**: In-browser QuickJS WASM JS/TS runner and sandboxed preview remain verified locally; remote container/Node.js/Python/shell execution remains deferred pending an approved zero-budget host.
- **Advanced Tools & MCP**: External MCP servers remain disabled pending explicit approval; internal Skills, Dev Team, and Research remain integrated on demand without standalone sidebar pages.

---

## Phase 6 — Production Security, Admin & Public Beta

| Module | Status | Notes |
| --- | --- | --- |
| Explicit UUID allowlist admin gate | verified | Fail-closed when `FORGE_ADMIN_IDS` is empty (`src/server/security.ts`). |
| Phase 6.1 — E2B Cloud Linux Runtime | implemented | Cloudflare Workers–native E2B REST + `envd` Connect-RPC adapter (`src/server/cloud-runtime/`), 12-state `CloudRuntimeManager`, 21 validated tools, `/api/cloud-runtime`, Hobby plan budget protection, and additive RLS migration `20261224020000_cloud_runtime.sql` (`PHASE6.1.md`). Live E2B execution verification remains blocked locally because `E2B_API_KEY` is configured only in Cloudflare Workers. |
| Phase 6.1.1 — Chat-Integrated Cloud Execution & Live Preview | implemented | Connected Agent directly to `/api/cloud-runtime` via `src/lib/cloud-runtime/chat-agent.ts` and `structured-actions.ts` with automatic continuation and bounded error recovery; disabled all automatic Code Studio redirects; added inline live preview, execution timeline, terminal logs, build/test reports, file browser, ZIP download, stop/restore controls (`src/components/workspace/chat-artifacts.tsx`); hardened `20261224020000_cloud_runtime.sql` (`service_role`-only RPCs, advisory locks, stale reservation expiry, `cloud_artifacts` RLS). Verified `pnpm typecheck`, `pnpm lint` (0 warnings), `189/189` tests (`PHASE6.1.1.md`). Live deployed website E2B testing & hosted migration activation remain external blockers. |
| Phase 6.1.2 — Critical Production Runtime & Agent Execution Fix | implemented | Verified production `/api/version` (`b440f3f`) and `/api/integrations` (`e2b` & `kado` both `configured-server`). Removed legacy `<TaskPanel>` (`Local development · browser only`) from Agent chat (`chat-workspace.tsx`); fixed false 0-script `completed` status (`studio-task.ts`); normalized `patch_file`/`write_file`/`execute_command` aliases & `./` paths (`structured-actions.ts`); added Vite `allowedHosts: true` guidance; defaulted `/api/runtime` `sandbox_model_turn` to `cloud`; enforced strict `npm run build` exit-0 gate (`chat-agent.ts`). Verified `192/192` tests (`PHASE6.1.2.md`). Authenticated live QA awaits deploy + signed-in session. |
| Phase 6.1.3 — E2B Cloud Runtime Connectivity Fix | implemented | Fixed root cause of `"Failed to communicate with sandbox execution daemon"`: E2B REST API returns `sandboxID` (capital ID), not `sandboxId`, causing `envdBaseUrl(undefined)` `TypeError`. Added `normalizeSandboxInfo()`, `waitForReady()` `/health` polling, sanitized server-side `logE2BDiagnostic()`, automatic failed-sandbox cleanup (`killSandbox`), and persistent in-chat error messages. Verified `193/193` tests (`PHASE6.1.3.md`). Live E2B smoke test awaits deploy + Cloudflare Workers secret context. |
| Phase 6.2 — VS Code–Style Web IDE (Monaco + xterm.js) | implemented | Replaced Code Studio (`code-studio.tsx`, `source-editor.tsx`) with modular IDE (`src/components/workspace/ide/`) featuring dynamically loaded Monaco Editor (themes, TS/JS language services, diagnostics, split view, command palette), xterm.js terminal bridged to the existing E2B runtime adapter (`src/lib/ide/runtime-adapter.ts`), enhanced file explorer (create/folder/rename/move/duplicate/delete/upload/download/ZIP), global search & replace, Problems/Output/History panels, real-time Agent sync with unsaved-edit protection, persistent layout/settings, and mobile drawer layout (`PHASE6.2.md`). Verified `pnpm typecheck`, `pnpm lint`, `212/212` tests. Live E2B terminal & hosted browser verification await deploy + configured sandbox. |
| Full admin dashboard & usage analytics | pending | Intentionally deferred during Phase 1 stabilization. |
| Custom SMTP, rate-limit hardening & observability | pending | Requires hosted Supabase / Cloudflare configuration. |
| Public beta readiness audit | pending | Scheduled after Phases 1–5. |

---

## Phase 7 — Android Integration

| Module | Status | Notes |
| --- | --- | --- |
| Shared API contracts & mobile-web parity | pending | Do not modify Android during web Phase 1. |
| Android client integration | pending | Out of scope until web platform stabilizes. |
