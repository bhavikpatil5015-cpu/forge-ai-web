# Orivelo AI — Phase 5.1 Lightweight Runtime, Guarded Tool Execution & CI Fix Report

24 December 2026 · Fixed `9d7fb38` CI failure · Added guarded tool-call dispatcher & honest OpenRouter check separation

## 1. CI Regression Fixed (`9d7fb38`)
- Root cause: pre-existing landing page refactor moved FAQ copy (`OpenRouter`, `free-only`) from `src/app/page.tsx` into `src/components/landing/landing-experience.tsx`, causing `tests/phase4.3-ui.test.mjs` (`ok 126 / fail 1`) to fail in Linux CI.
- Fix: updated `tests/phase4.3-ui.test.mjs` to inspect `src/app/page.tsx` + `src/components/landing/landing-experience.tsx`.

## 2. Implemented Runtime Improvements

1. **Guarded Tool-Call Dispatcher (`src/lib/engine/cline-adapter.ts`)**
   - Added `truncateToolOutput(text, maxBytes)` enforcing bounded UTF-8 byte caps on tool outputs.
   - Added `executeGuardedToolCall(toolName, args, options)` wrapping any injected executor (e.g., Orivelo's `invoke()`) with:
     - Registry allowlist check (rejects unknown/disallowed tools such as shell execution).
     - `ToolLoopGuard` duplicate-call and iteration-limit enforcement.
     - Path traversal and sensitive-file validation.
     - Approval gating emitting `approval-required` events before destructive/write operations.
     - Structured `tool-call`, `tool-result`, and `error` event streaming.

2. **Honest Separated OpenRouter Checks (`src/app/api/integrations/route.ts`)**
   - Stopped conflating public catalog reachability with authenticated inference.
   - Added explicit `checks` object:
     - `network`: `"ok" | "fallback" | "not-run"`
     - `apiKey`: `"configured" | "missing"`
     - `freeModels`: `"available" | "none" | "not-run"`
     - `toolCalling`: `"available" | "none" | "not-run"` (counts verified free models with `capabilities.tools === true`)
     - `authenticatedInference`: `"ready-not-run" | "unverified-no-key"` (never fakes a live inference pass from a catalog request)

3. **New Unit Tests (`tests/phase5.1-runtime.test.mjs`)**
   - Covers `truncateToolOutput`, unknown tool rejection, sensitive-path denial, approval gating, event emission, and successful guarded execution.

## 3. Honest Real-Execution Matrix
| Scenario | Status | Notes |
| --- | --- | --- |
| Normal Assistant path without Cline activation | verified (local) | Guarded by `internal-router.test.mjs` & `phase5-cline.test.mjs`. |
| Guarded tool-call validation, approval & truncation | verified (local) | Unit-tested in `tests/phase5.1-runtime.test.mjs`. |
| Paid model rejection & free-only enforcement | verified (local) | Unit-tested in `tests/phase4-openrouter.test.mjs` & `phase4.1-models.test.mjs`. |
| Live authenticated OpenRouter inference | **blocked (no key)** | `OPENROUTER_API_KEY` not set in local `.env.local` or GitHub Actions secrets. |
| Full `@cline/agents` / `@cline/core` runtime | **blocked (bundle/host)** | `@cline/llms@0.2.3` is `14.56 MB` unpacked (AWS/Vertex/SAP deps); awaits isolated Node 22+ host or slim upstream release. |
| Hosted Supabase migrations & live deployment | **blocked (approval/access)** | Pending migrations preserved untouched in [PHASE4.md](PHASE4.md). |

## 4. Verification Status
- `pnpm typecheck`: passed (0 errors)
- `pnpm lint`: passed (0 errors, **0 warnings**)
- `pnpm test`: **129 / 129** passed (including fixed `tests/phase4.3-ui.test.mjs` and new `tests/phase5.1-runtime.test.mjs`)
- `pnpm build` (`next build --webpack`): passed (`19/19` static pages, **0 warnings**)
- `node tests/studio-browser.mjs`: passed at `390`, `768`, and `1440` px
- `pnpm test:browser`: passed at `390`, `768`, and `1440` px (auth, isolation, two-tab SQL sync, navigation, click, scroll, JPEGs)
