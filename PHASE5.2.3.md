# Orivelo AI — Phase 5.2.3: Live Runtime Activation & End-to-End Verification

Continuation of Phase 5.2.2 (`100763b`, `146/146` passing tests). Activates the unified runtime controller inside the actual Assistant/Agent UI workflow, connects `/api/runtime` cancellation/replay helpers and SSE deduplication, fixes Python worker reuse and routing into `RuntimeManager` / `studio-task.ts`, inspects Linux CI packaging for `100763b`, and expands local verification to **155/155 passing tests**.

## Status Matrix

| Capability | Status | Evidence / Notes |
| --- | --- | --- |
| Unified runtime activation in Assistant/Agent UI (`use-conversations.ts`, `unified-runtime.ts`) | **locally verified** | `UnifiedRuntimeController` initializes automatically on workspace mount, attaches `BroadcastChannel` + `storage` cross-tab sync and mobile `visibilitychange`/`pagehide` hooks, links each `/api/run` request UUID to `startSession`, emits `task_started` / stage / `task_completed` events, saves completion checkpoints, and disposes cleanly. |
| SSE deduplication & `/api/runtime` client bridge (`orivelo-service.ts`) | **locally verified** | `generateText()` deduplicates incoming SSE events via `createEventDeduplicator()`, forwards `sessionId`/`persistenceMode`/`seq`, and exposes `fetchRuntimeHealth`, `replayRuntimeEvents`, and `cancelRuntimeSession` backed by `/api/runtime`. |
| Reusable lazy-loaded Pyodide runner (`python-runner.ts`) | **implemented / locally verified (guards)** | Refactored from spawning a new Worker per call to reusing a module-scoped lazy-initialized Blob Web Worker (`sharedWorker`), preventing repeated WASM downloads/compiles. Terminates and resets immediately on cancellation, timeout, fatal error, or `disposePythonRuntime()`. Live CDN execution requires network access to `cdn.jsdelivr.net`. |
| Python routing in `RuntimeManager`, `tools.ts`, and `studio-task.ts` | **locally verified** | `.py` scripts now route to `executePythonInBrowser` inside `RuntimeManager` (same single-concurrency, 500 ms cooldown, path normalization, `MAX_FILE_BYTES`, `stdin`, and `AbortSignal` cancellation guards) and report `Pyodide · <path>` honestly in Studio task logs. |
| QuickJS JS/TS execution & sandboxed multi-file preview | **locally verified** | Preserved QuickJS WASM worker for `.js`/`.ts` and scriptless sandboxed iframe preview with leading-slash relative asset resolution and `missing[]` feedback. |
| Self-healing engine (`self-heal.ts`) | **locally verified** | Verified real JS syntax, TypeScript type, Python runtime, and missing-asset classification, repeated-failure fingerprinting, bounded retry limits, and `runtime_verified` retest marking. |
| Persistent Supabase migration (`20261224000000_runtime_sessions.sql`) | **locally verified (PGlite)** | Additive, RLS-protected tables + atomic RPCs (`runtime_session_upsert`, `runtime_event_append`, `runtime_session_checkpoint`, `runtime_session_cleanup`) verified in PGlite with `anon` denial and cross-user isolation. **Hosted DB NOT modified.** |
| `@cline/agents@0.2.3` bridge (`cline-bridge.ts`, `cline-runtime.ts`) | **locally verified (fixtures)** | Verified in unit tests with strict free-only model enforcement, malformed tool-call JSON safety, `toolCallId` dedupe, `execute_script` wiring, prompt-injection framing, and secret redaction. Not yet driven by live OpenRouter inference or switched in as default UI runtime. |
| Live OpenRouter model-driven execution | **blocked (external credential)** | `OPENROUTER_API_KEY` is not present locally (`.env.local` contains only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `APP_ORIGIN`). No paid models or additional providers added. |
| Hosted Supabase migration activation | **blocked (approval required)** | Pending explicit approval to apply `20261224000000_runtime_sessions.sql` to hosted Supabase; server falls back transparently to `isolate-memory` until applied. |
| Remote Node.js / Linux terminal / npm install / server execution | **unsupported** | Explicitly marked `supported: false` in `capabilities().matrix`. |
| Linux CI & compressed Cloudflare Worker artifact (commit `100763b`) | **live verified (CI)** | GitHub Actions run `51578615002` passed: `Total Upload: 9862.20 KiB / gzip: 2135.06 KiB` (129 assets, bindings `env.ORIVELO_BROWSER` & `env.ASSETS`, zero browser parser leakage into server handler). No auto-deploy. |

## Production Migration Activation Procedure (Manual Approval Required)

1. Take a Supabase database backup/snapshot before applying migrations.
2. Verify current migration history in the target environment includes all migrations preceding `20261224000000_runtime_sessions.sql`.
3. Apply `supabase/migrations/20261224000000_runtime_sessions.sql` using the Supabase CLI or SQL Editor.
4. Confirm RLS is enabled on `public.runtime_sessions` and `public.runtime_events` and that `anon` has no privileges.
5. Verify `/api/runtime` returns `persistenceMode: "supabase"` for authenticated requests instead of `"isolate-memory"`.
6. Rollback if needed: drop RPCs (`runtime_session_cleanup`, `runtime_session_checkpoint`, `runtime_event_append`, `runtime_session_upsert`), then drop `public.runtime_events` and `public.runtime_sessions` (additive migration — no existing tables are modified).

## Local Verification Results

- `pnpm typecheck`: **PASS** (0 errors)
- `pnpm lint`: **PASS** (0 errors, 0 warnings)
- `pnpm test`: **PASS** (**155/155** passing, including new `tests/phase5.2.3-live-runtime.test.mjs` and PGlite RLS/idempotency/retention tests)
- `pnpm build` (`next build --webpack`): **PASS** (20/20 static pages, `/api/runtime` dynamic route compiled)
- `pnpm benchmark:engine`: **PASS**
  - `cold`: `314.79 ms` (vs `351.81 ms` in Phase 5.2.2)
  - `incremental`: `26.35 ms` (vs `35.18 ms`, reused `79/80`)
  - `pprContextPackMs`: `5.193 ms` (`1132` bytes, `8` selected)
  - `cycleCheckMs`: `2.074 ms`
  - `selfHealClassifyAvgMs`: `0.0322 ms`
- `node tests/studio-browser.mjs`: **PASS** (`390px`, `768px`, `1440px`)
- `pnpm test:browser`: **PASS** (`390px`, `768px`, `1440px`, Auth/isolation/two-tab SQL sync, Chromium navigation/click/scroll/JPEGs)

## Files Changed

- Modified `src/lib/engine/python-runner.ts`
- Modified `src/lib/runtime-manager.ts`
- Modified `src/lib/tools.ts`
- Modified `src/lib/studio-task.ts`
- Modified `src/lib/orivelo-service.ts`
- Modified `src/components/workspace/use-conversations.ts`
- Added `tests/phase5.2.3-live-runtime.test.mjs`
- Added `PHASE5.2.3.md`
- Updated `ROADMAP.md`

## Remaining External Requirements

1. Provide `OPENROUTER_API_KEY` (with strict free-only policy preserved) to execute live model-driven tool-call verification.
2. Approve applying pending Supabase migrations (including `20261224000000_runtime_sessions.sql`) to switch runtime persistence from `isolate-memory` to durable `supabase`.
3. Note: pushing to `main` runs verify-only Linux CI (`.github/workflows/ci.yml`); it does **not** deploy to production.
