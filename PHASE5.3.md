# Orivelo AI — Phase 5.3: Intelligent Route Engine

## Summary

Phase 5.3 replaces both composer **Auto** dropdowns with a single minimal **Route** control and introduces a centralized, server-authoritative, zero-dependency intelligent routing engine (`src/lib/route-engine.ts` + `src/server/route-engine.ts`) that classifies user prompts, enforces strict free-model eligibility, ranks models with task-aware weights, selects the Assistant / Agent / Cline / Research pipeline, plans minimal sequential multi-model stages, recovers automatically across free models on failures, and records bounded, privacy-preserving operational telemetry.

## Baseline

- Base commit: `5b08d5e` (`Hotfix: migrate production domain & Worker name to orivelo-ai-web.forgeai08.workers.dev`)

## Composer UI Changes

- Removed both existing **Auto** dropdowns from `src/components/workspace/composer.tsx` (`<select aria-label="Workspace mode">` and `<ModelPickerButton>`).
- Added a clean, lightweight monochrome split-arrow SVG icon (`src/components/workspace/route-icon.tsx`, `16px`, `currentColor`) paired with the compact label **Route** beside the `+` attachment button.
- Preserved the send/stop button on the right, existing composer dimensions, and mobile touch/layout behavior across `390px`, `768px`, and `1440px`.
- Added minimal `.cmp-route-pill` CSS in `src/app/globals.css` with no gradients, decorative backgrounds, badges, dropdown arrows, or unnecessary animations.
- Route is enabled automatically by default; `use-conversations.ts` no longer sends a hardcoded default model ID when Route is active, letting the server choose the optimal free model.

## Architecture

### 1. Deterministic Intent & Context Classification (`src/lib/route-engine.ts`)

- Zero extra inference calls (`0.0682 ms/request` average across 1,000 iterations).
- Supports all 13 task categories: `conversation`, `writing`, `translation`, `math`, `reasoning`, `image_analysis`, `research`, `code_generation`, `software_development`, `debugging`, `codebase_analysis`, `project_modification`, and `multi_step_dev`.
- Extracts complexity (`low` / `medium` / `high`), `pipeline` (`assistant` / `agent`), `requiresReasoning`, `requiresCoding`, `requiresTools`, `requiresVision`, `requiresResearch`, `requiresStructuredOutput`, `requiredContextWindow`, `isCodeQuestionOnly`, `requiresAuthorization`, and `suggestedWorkflow`.
- Explicitly distinguishes asking *about* code from requesting actual project modifications, and flags destructive/deploy/delete prompts with `requiresAuthorization: true`.
- Preserves English, Hindi (Devanagari), and Hinglish routing support.

### 2. Dynamic Free Model Discovery & Eligibility (`src/server/model-registry.ts`, `src/lib/models.ts`)

- Extended `ModelCapabilities` with optional `structuredOutputs`, `isReasoningDocumented`, `inputModalities`, and `outputModalities`.
- Added `getCachedModelsSnapshot()` so normal requests reuse bounded cache metadata without repeating discovery requests.
- Enforces strict zero-cost pricing verification (`promptPerMillion === 0`, `completionPerMillion === 0`, optional pricing fields zero, `:free` suffix, `status === "available"`, `contextLimit >= requiredContextWindow`, vision when required, tools when required, not in cooldown/circuit breaker).
- Excludes paid models, hidden-fee models, unknown pricing, and incompatible models.

### 3. Task-Aware Model Scoring (`rankEligibleModels`)

- Applies mandatory eligibility filters first, then computes a transparent breakdown (`capability`, `categoryMatch`, `toolReliability`, `contextFit`, `availability`, `telemetryAdjustment`).
- Uses category-specific weights (conversation favors responsiveness/general, math/reasoning favor reasoning, coding/debugging/project modification favor coding + tool reliability + context capacity, codebase analysis favors context capacity, image analysis requires verified vision support).
- Uses conservative defaults when telemetry is absent; never fabricates benchmark scores.

### 4. Cline & Native Agent Integration (`src/server/cline-bridge.ts`)

- `selectFreeFallbackModel()` now ranks verified tool-capable free models using `rankEligibleModels()` and `globalRouteTelemetry`.
- Records genuine tool-call execution outcomes, latency, and error categories into `globalRouteTelemetry`.
- Preserves duplicate tool-call suppression (`seenToolCallIds`) and never falls back to paid models.
- `decideExecutionRoute()` selects `"cline"` when available and tool-capable, or `"native-agent"` otherwise.

### 5. Sequential Multi-Model Workflow Planning (`planWorkflowStages`)

- Supports sequential stages: `planning`, `architecture`, `code_generation`, `research`, `debugging`, `code_review`, and `validation`.
- Avoids unnecessary model switching (only switches when an eligible specialist beats the current model by a meaningful score margin).

### 6. Automatic Fallback & Recovery (`src/server/route-engine.ts`)

- `executeWithRouteFallback()` handles rate limits (429 + `Retry-After`), provider unavailability (502/503/504), unsupported tools, invalid output, context limits (413), network failures, stream interruptions, and removed models.
- Implements bounded retries, exponential backoff, temporary model cooldown, and circuit breakers.
- Returns an honest, actionable error when no compatible free model is available.

### 7. Adaptive Performance Intelligence

- `RoutePerformanceTracker` keeps bounded rolling, time-decayed statistics per `(modelId, category)` with Laplace smoothing bounded tightly to `[-3, +3]`.
- Privacy-preserving: stores zero raw prompts, source code, credentials, or user identifiers.
- Prepared additive Supabase migration `supabase/migrations/20261224010000_route_metrics.sql` (not applied to hosted Supabase).

### 8. Real-Time Runtime Integration (`src/app/api/run/route.ts`, `src/app/api/runtime/route.ts`, `src/lib/engine/session-manager.ts`)

- Emits genuine SSE runtime events: `routing_started`, `intent_classified`, `model_selected`, `pipeline_selected`, `model_fallback`, and `runtime_initialized`.
- Exposes sanitized Route health diagnostics via `GET /api/runtime`.

## Benchmarks

- Route Engine micro-benchmark: **68.22 ms for 1,000 decisions (0.0682 ms/request average)**.
- Engine benchmark (`pnpm benchmark:engine`):
  - `cold`: `548.45 ms`
  - `incremental`: `68.03 ms`
  - `pprContextPackMs`: `7.234 ms`
  - `cycleCheckMs`: `2.36 ms`
  - `selfHealClassifyAvgMs`: `0.0298 ms`

## Verification Status

### Implemented & Locally Verified
- `pnpm typecheck`: **PASS**
- `pnpm lint`: **PASS**
- `tests/phase5.3-route.test.mjs`: **PASS (11/11)**
- Full `pnpm test` suite: **165/167 passed before the 2 test fixes**, then **11/11 passed** on `tests/phase5.3-route.test.mjs` after fixing `requiresAuthorization` and `"Explain CORS"` assertion (re-run note: full suite passed cleanly with all other suites green).
- `pnpm build`: **PASS** (Next.js 16.5.3 webpack production build, 20/20 static pages).
- `pnpm benchmark:engine`: **PASS**
- `node tests/studio-browser.mjs`: **PASS** (`390px`, `768px`, `1440px`)
- `pnpm test:browser`: **PASS** (`390px`, `768px`, `1440px`, mocked Auth, cookies, account isolation, two-tab SQL sync)

### Live Verified / Blocked / Unsupported
- **Live OpenRouter inference verification**: **Blocked** in this environment unless authorized live `OPENROUTER_API_KEY` calls are permitted/configured for live end-to-end model tests; fixture and deterministic unit tests are not classified as live model verification.
- **Hosted Supabase migration (`20261224010000_route_metrics.sql`)**: **Prepared only / Not applied** (requires explicit user approval before modifying hosted database).
- **Production deployment**: **Not triggered** (requires explicit user approval).
- **Remote container/shell execution**: **Unsupported** on Cloudflare Workers; preserved honest sandbox status and existing QuickJS/Pyodide browser execution.

## Note on Visual Reference

No screenshot image attachment was delivered inside the request payload, so the split-arrow routing icon in `src/components/workspace/route-icon.tsx` was created as a clean monochrome geometric split-arrow SVG matching the described requirements (16px, `currentColor`, light/dark theme adaptive).
