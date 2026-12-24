# Orivelo AI — Phase 5.2 Stabilization, Real-Time Runtime & Audit Report

24 December 2026 · Complete codebase audit · Real-time pipeline wiring · OpenRouter pricing/tool-calling/backoff hardening · Verified `@cline/agents@0.2.3` tarball analysis

## 1. Summary of Repairs Implemented

1. **Strict OpenRouter Free-Only Pricing & Mode-Scoped Caching (`src/server/model-registry.ts`)**
   - Validated **all** applicable OpenRouter pricing fields (`prompt`, `completion`, `image`, `request`, `input_cache_read`, `input_cache_write`, `internal_reasoning`, `web_search`). Any model with a nonzero fee in any field is rejected in free-only mode.
   - Keyed the discovery cache by `freeOnly` (`Map<boolean, ...>`) to prevent `freeOnly=false` calls from polluting `freeOnly=true` caches.
   - Prioritized available, free, tool-capable models in sorting and raised the catalog cap from `40` to `60`.

2. **OpenRouter Streaming Tool Calling & Rate-Limit-Aware Backoff (`src/server/intelligence.ts`, `src/server/providers.ts`)**
   - Extended `Turn` and `complete()` with optional OpenAI/OpenRouter-compatible `tools`, `tool_choice`, `role: "tool"`, and streaming `delta.tool_calls` accumulation (bounded argument length, `finish_reason: "tool_calls"` handling).
   - Preserved backward-compatible return shape (`{ text, input, output }`, adding `toolCalls` only when non-empty).
   - Added bounded `Retry-After` backoff (up to `3s`, single retry) for transient `429` rate limits alongside existing `502`/`503`/`504` handling on non-Kado providers.
   - Updated OpenRouter `providerCapabilities()` descriptor to reflect `supportsToolExecution: true` for tool-capable free models while keeping Kado restricted (`false`).

3. **Connected Disconnected Intelligence Engines (`src/server/agent.ts`, `src/server/intelligence.ts`)**
   - Wired `routeInternalCapabilities()` (`src/lib/internal-router.ts`) directly into `orchestrate()` and `execute()` so relevant Dev Team roles and compact skill instructions activate selectively on demand — simple chats remain fast with zero extra tool overhead.
   - Wired `summarizeConversationHistory()` (`src/lib/engine/conversation-budget.ts`) directly into `context()` so compacted older turns preserve technical decisions (`file paths`, `errors`, `constraints`) instead of naively dropping older context.

4. **Structured Real-Time Execution Events (`src/app/api/run/route.ts`)**
   - Added monotonic `seq` identifiers to every SSE event.
   - Added genuine runtime event types alongside existing UI fields: `task_started`, `context_retrieved`, `validation_started`, `task_completed`, `task_failed`, `task_cancelled`.

5. **Separated OpenRouter Diagnostics (`src/app/api/integrations/route.ts`, `src/components/workspace/settings/integrations-section.tsx`)**
   - Expanded `checks` to independently report `network`, `apiKey`, `catalog`, `freeModels`, `toolCalling`, `authenticatedInference`, `streaming`, and `toolExecution`.
   - Public catalog reachability is never conflated with authenticated inference.
   - Displayed the separated diagnostics in **Settings → Integrations → OpenRouter → Advanced configuration**.

6. **Evidence-Based Cline SDK Audit (`src/lib/engine/cline-adapter.ts`)**
   - Inspected the actual `@cline/agents@0.2.3` npm tarball (`dist/index.js`) without mutating `package.json`:
     - **Raw size**: `170,018` bytes (`~166 KB`)
     - **Gzip size**: **`47,465` bytes (`~46.4 KB`)**
     - **Browser export**: Present (`"exports": { ".": { "browser": "./dist/index.js" } }`)
     - **`node:fs` / `@aws-sdk` references**: **None (`false`)**
     - **External imports**: Only `nanoid` and **3 symbols** from `@cline/llms` (`classifyProviderError`, `createGateway`, `isRetryableProviderError`).
   - Added exported `CLINE_BUNDLE_AUDIT` constant and surfaced it in `/api/integrations`.
   - **Why not installed yet**: Installing `@cline/agents` pulls `@cline/llms@0.2.3` (`14.56 MB` unpacked) as a transitive dependency unless aliased to a lightweight OpenRouter shim. Per project dependency-approval rules, no new npm packages were installed automatically.

## 2. Verification Status & Classification Matrix

| Capability | Classification | Evidence / Notes |
| --- | --- | --- |
| Strict free-only pricing validation (all fields) | VERIFIED LOCALLY | `tests/phase4.1-models.test.mjs` |
| Mode-scoped model discovery cache | VERIFIED LOCALLY | `tests/phase4.1-models.test.mjs` |
| Streaming `delta.tool_calls` accumulation & `429` backoff | VERIFIED LOCALLY | `tests/phase5.1-runtime.test.mjs` (mocked SSE) |
| Internal router connected into `orchestrate()` / `execute()` | VERIFIED LOCALLY | `tests/phase5.1-runtime.test.mjs` & `tests/internal-router.test.mjs` |
| Conversation budget summarizer connected into `context()` | VERIFIED LOCALLY | `tests/phase5.1-runtime.test.mjs` |
| Monotonic `seq` & structured SSE events in `/api/run` | VERIFIED LOCALLY | `src/app/api/run/route.ts`, `pnpm typecheck`, `pnpm build` |
| Guarded tool-call dispatcher & loop guard | VERIFIED LOCALLY | `tests/phase5.1-runtime.test.mjs` |
| QuickJS WASM isolated JS/TS + sandboxed preview + Cortex | VERIFIED LOCALLY | `tests/phase2.test.mjs`, `tests/phase3-agent.test.mjs`, `tests/phase3.2.test.mjs` |
| Cline `@cline/agents@0.2.3` tarball audit (`46.4 KB` gzip) | VERIFIED LOCALLY | Inspected via `npm pack` in `$TMPDIR` (`CLINE_BUNDLE_AUDIT`) |
| Official `@cline/agents` runtime installed in app | BLOCKED | Awaits approval to install `@cline/agents` + alias `@cline/llms` to an OpenRouter shim |
| Live authenticated OpenRouter inference & streaming | BLOCKED | `OPENROUTER_API_KEY` not configured in local `.env.local` |
| Hosted Supabase migrations (`20261222010000`–`20261223020000`) | BLOCKED | Awaits manual DB backup verification & explicit approval |
| Hosted Google OAuth / SMTP & production deployment | BLOCKED | Awaits explicit approval and server secrets |
| Unrestricted Node.js / Linux shell / Python execution | UNSUPPORTED | Zero-budget Cloudflare Workers Free + browser sandbox constraints |

## 3. Consolidated Production Activation Checklist (Approval Required)

1. Take and verify a manual PostgreSQL backup of hosted Supabase project `xmcbdyslpsnjkkqphpvx`.
2. Apply pending additive migrations in chronological order:
   - `20261222010000_studio.sql`
   - `20261223000000_engine.sql`
   - `20261223010000_engine_v2.sql`
   - `20261223020000_openrouter_models.sql`
3. Set `OPENROUTER_API_KEY` (and confirm `ORIVELO_OPENROUTER_FREE_ONLY=1`) in Cloudflare Workers / server secrets.
4. Confirm Google OAuth provider and custom SMTP in Supabase dashboard.
5. (Optional) Approve installing `@cline/agents@0.2.3` with a build-time alias for `@cline/llms` to replace the compatibility adapter with the official 46.4 KB gzipped loop.
## 4. Phase 5.2.1 — Real `@cline/agents@0.2.3` Runtime Activation

- Installed `@cline/agents@0.2.3` in `package.json`.
- Created **`src/lib/engine/cline-llms-shim.ts`**: exact 3-symbol Workers/browser-safe shim for `@cline/llms` (`classifyProviderError`, `isRetryableProviderError`, `createGateway`) with zero AWS/Vertex/SAP/Ollama code.
- Aliased `@cline/llms` → `src/lib/engine/cline-llms-shim.ts` in `next.config.ts` and `tsconfig.json`. Verified **zero** `aws-sdk` or `@sap/xsenv` references inside `.next/server` and `.next/static`.
- Created **`src/lib/engine/session-manager.ts`**: AntiGem-inspired unified `RuntimeSessionManager` with monotonic `seq` event ring buffer, `replaySince()`, cancellation via `AbortController`, checkpoint save/recovery, and `health()`.
- Created **`src/lib/engine/cline-runtime.ts`**: genuine `createAgentRuntime()` wrapper using official `@cline/agents@0.2.3` with guarded Code Studio tools (`list_files`, `read_file`, `create_file`, `patch_file`, `search_code`), path-traversal & sensitive-file protection, approval gating, `ToolLoopGuard`, and `RuntimeSessionManager` events.
- Created **`src/server/cline-bridge.ts`**: server-side `buildOpenRouterClineModel()` converting Cline `AgentModelRequest` turns & tools directly into Orivelo's OpenRouter `complete()` SSE pipeline.
- Updated **`/api/integrations`** to report `installedInWorkerBundle: true`, `llmsAliasedToShim: true`, and live `sessions: globalRuntimeSessions.health()`.
- Added **`tests/phase5.2.1-cline-runtime.test.mjs`** (4/4 passing): verifies shim error classification & gateway guard, `RuntimeSessionManager` seq/replay/checkpoints/cancel/health, real multi-step `@cline/agents@0.2.3` tool loop with file creation & continuation, and unapproved write gating.

### Final Verification Summary (Phase 5.2 + 5.2.1)
- `pnpm typecheck`: passed (`0` errors)
- `pnpm lint`: passed (`0` errors, `0` warnings)
- `pnpm test`: **137 / 137** passed
- `pnpm build`: compiled cleanly in `66s` (`19/19` static pages)
- `node tests/studio-browser.mjs`: **passed** at `390`, `768`, `1440` px
- `pnpm test:browser`: **passed** at `390`, `768`, `1440` px
- `.next` bundle leak check: **0** `aws-sdk` / `@sap/xsenv` matches

### Remaining External Requirements
- **Live authenticated OpenRouter inference**: requires `OPENROUTER_API_KEY` in server / Cloudflare Workers secrets (not present in local `.env.local`).
- **Hosted Supabase migrations & deployment**: require manual DB backup verification and separate explicit approval.
- **Linux CI & OpenNext Worker bundle**: triggered by pushing to `origin/main`; Termux Android arm64 cannot run native `workerd` / `@ast-grep/napi`.

