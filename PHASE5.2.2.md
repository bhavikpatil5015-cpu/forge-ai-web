# Orivelo AI — Phase 5.2.2: Real-Time Runtime Completion

Continuation of Phase 5.2.1 (`a9af431`). Preserves existing UI/UX, `@cline/agents@0.2.3` integration, native Agent fallback, and strict OpenRouter free-only pricing enforcement.

## Status Matrix

| Category | Status | Notes |
| --- | --- | --- |
| AntiGem-inspired unified runtime controller (`src/lib/engine/unified-runtime.ts`) | **locally verified** | Persistent session IDs, monotonic event sequencing, duplicate event & tool-call idempotency suppression, heartbeat/stale detection, bounded exponential backoff, checkpoint recovery, cancellation, mobile `visibilitychange`/`pagehide` hooks, `BroadcastChannel` + `storage` cross-tab sync, Code Studio unsaved-edit & revision conflict guards. |
| Persistent runtime DB migration (`supabase/migrations/20261224000000_runtime_sessions.sql`) | **locally verified (PGlite)** | Additive, RLS-protected `runtime_sessions` & `runtime_events` tables plus `runtime_session_upsert`, `runtime_event_append` (atomic seq + idempotency + 200-event retention), `runtime_session_checkpoint`, and `runtime_session_cleanup` RPCs. **Hosted DB NOT modified.** |
| Durable server runtime adapter (`src/server/runtime-store.ts`) & `/api/runtime` | **locally verified** | Bridges `RuntimeSessionManager` with Supabase RPCs and honestly falls back to `isolate-memory` when the migration is not yet applied. Supports `GET /api/runtime?sessionId=<uuid>&lastSeq=<n>` replay and `POST /api/runtime` `cancel`/`checkpoint`/`resume`. |
| Real-time SSE protocol hardening (`src/lib/sse.ts`, `src/app/api/run/route.ts`) | **locally verified** | Added typed `RuntimeSSEEvent`, `createEventDeduplicator`, and `nextReconnectDelayMs`. `/api/run` emits `seq`, `sessionId`, `engine`, `persistenceMode`, and `timestamp` on every event. |
| Hardened `@cline/agents@0.2.3` bridge (`src/server/cline-bridge.ts`, `src/lib/engine/cline-runtime.ts`) | **locally verified** | Added `parseToolArgumentsSafely()` (never silently drops malformed tool JSON), per-turn duplicate `toolCallId` suppression, bounded free-only fallback (`selectFreeFallbackModel()`), `execute_script` tool wired to `executor.runScript`, prompt-injection data framing (`frameUntrustedData()`), and secret redaction (`redactRuntimeSecrets()`). |
| Lazy-loaded browser Python engine (`src/lib/engine/python-runner.ts`, `src/lib/engine/runtime.ts`) | **implemented / locally verified (guards)** | Version-pinned Pyodide `0.27.5` loaded only on demand inside an isolated Blob Web Worker (zero bytes in Cloudflare Worker bundle). Live browser CDN execution requires network access to `cdn.jsdelivr.net`. |
| Multi-file HTML/CSS/JS preview (`src/lib/preview.ts`) | **locally verified** | Preserves scriptless sandboxed iframe + deny-by-default CSP; fixes leading-slash relative asset resolution and returns `missing[]` for Agent self-repair. |
| Live OpenRouter model-driven inference | **blocked (external credential)** | `OPENROUTER_API_KEY` is not set locally; unit tests verify routing, free-only enforcement, malformed tool-call safety, and fallback using controlled fixtures. |
| Hosted Supabase migration activation | **blocked (approval required)** | Migration `20261224000000_runtime_sessions.sql` is validated locally in PGlite only. |
| Remote Node.js / shell / npm / build / server execution | **unsupported** | Explicitly marked `supported: false` in `capabilities().matrix` pending an approved zero-budget sandbox host. |
| Final compressed Worker bundle measurement | **pending Linux CI** | Local Termux Android arm64 cannot run `@ast-grep/napi` / `workerd`. Pushing to `main` triggers `.github/workflows/ci.yml` (verify-only, no auto-deploy) which runs `opennextjs-cloudflare build` and `wrangler deploy --dry-run`. |

## Modified & Added Files

- Added `src/lib/engine/unified-runtime.ts`
- Added `src/lib/engine/python-runner.ts`
- Added `src/server/runtime-store.ts`
- Added `src/app/api/runtime/route.ts`
- Added `supabase/migrations/20261224000000_runtime_sessions.sql`
- Added `tests/phase5.2.2-runtime.test.mjs`
- Updated `src/lib/sse.ts`
- Updated `src/lib/engine/cline-runtime.ts`
- Updated `src/lib/engine/runtime.ts`
- Updated `src/lib/preview.ts`
- Updated `src/server/cline-bridge.ts`
- Updated `src/app/api/run/route.ts`
- Updated `ROADMAP.md`
- Added `PHASE5.2.2.md`

## Local Verification Results

- `pnpm typecheck`: **PASS** (0 errors)
- `pnpm lint`: **PASS** (0 errors, 0 warnings)
- `pnpm test`: **PASS** (**146/146** passing, including new `tests/phase5.2.2-runtime.test.mjs` and PGlite RLS/idempotency/retention tests)
- `pnpm build` (`next build --webpack`): **PASS** (20/20 static pages, `/api/runtime` dynamic route compiled)
- `node tests/studio-browser.mjs`: **PASS** (`390px`, `768px`, `1440px`)
- `pnpm test:browser`: **PASS** (`390px`, `768px`, `1440px`, Auth/isolation/two-tab SQL sync, Chromium navigation/click/scroll/JPEGs)
- `pnpm benchmark:engine`: **PASS**
  - `cold`: `351.81 ms`
  - `incremental`: `35.18 ms` (reused `79/80`)
  - `pprContextPackMs`: `5.891 ms` (`1132` bytes, `8` selected)
  - `cycleCheckMs`: `2.662 ms`
  - `selfHealClassifyAvgMs`: `0.03 ms`

## Security Validation

- **RLS & user isolation**: verified in PGlite (`anon` denied, cross-user read/write/append/upsert rejected).
- **Prompt injection & secret leakage**: `frameUntrustedData()` wraps file/search/stdout payloads in explicit `[UNTRUSTED_DATA:*]` boundaries; `redactRuntimeSecrets()` strips `Bearer`, `sk-or-`, `kado_live_`, `sb_secret_`, `sb_publishable_`, and `ghp_` tokens.
- **Unsaved user edit protection**: `checkStudioWriteConflict()` blocks automatic overwrites of unsaved editor buffers or stale revisions.
- **Strict free-only OpenRouter enforcement**: `selectFreeFallbackModel()` returns only verified `:free` models with `free: true`, `status: "available"`, and tool support when required.
- **CI deployment safety**: `.github/workflows/ci.yml` performs verification, OpenNext packaging, and Wrangler dry-run only; it does **not** deploy to production on push.

## Remaining External Requirements

1. Provide `OPENROUTER_API_KEY` (with free-only default active) to run live model-driven tool-call verification.
2. Approve applying pending Supabase migrations (including `20261224000000_runtime_sessions.sql`) to switch server runtime persistence from `isolate-memory` to durable `supabase` mode.
3. Confirm Linux CI results on GitHub Actions for OpenNext Cloudflare packaging, final compressed Worker bundle size, and Wrangler dry-run.
4. Keep `ORIVELO_BROWSER_FREE=1` / `TAVILY_API_KEY` configured if live research/browser verification is desired.
