# Phase 6.1.1 — Chat-Integrated Cloud Execution & Live Preview

## 1. Root Causes Resolved

Auditing the existing Agent, E2B Cloud Runtime Manager, Route Engine, browser sandbox, and Supabase migration uncovered four core issues — all fixed directly in the existing pipeline without creating a duplicate execution engine:

1. **Local browser sandbox was still used instead of E2B**: `src/components/workspace/use-conversations.ts` routed actionable development prompts to `runClientSandboxAgent()` (local OPFS/IndexedDB + QuickJS) instead of the existing `/api/cloud-runtime` E2B runtime.
2. **Automatic Code Studio redirection**: `src/lib/sandbox/client-agent.ts` and `src/lib/sandbox/bridge-client.ts` both invoked `onOpenStudio?.()` on file/project creation, navigating users away from chat.
3. **Premature Agent termination & missing real builds**: The Agent stopped immediately when a turn had zero tool calls, never enforced dependency installation, build execution, testing, or dev-server readiness, and had no chat-integrated preview or artifacts.
4. **Supabase RPC & migration vulnerabilities**: `20261224020000_cloud_runtime.sql` previously granted `EXECUTE` on `cloud_sandbox_acquire`, `cloud_sandbox_transition`, and `cloud_usage_check_and_record` to `authenticated` with caller-controlled limits and no per-user usage advisory lock or stale reservation expiry.

---

## 2. Chat-First Cloud Execution & Continuation

- **Protocol**: `src/lib/cloud-runtime/structured-actions.ts` defines `CLOUD_ACTION_INSTRUCTIONS` and `parseCloudStructuredActions()` with strict Zod validation against all 21 `CLOUD_RUNTIME_TOOL_NAMES`. Server/caller-owned `projectId` is always injected for validation; model-supplied `projectId` values are never trusted.
- **Route Support**: `POST /api/runtime` (`action: "sandbox_model_turn"`) supports `runtimeTarget: "cloud" | "browser"` while preserving Kado as the sole active inference provider.
- **Orchestrator**: `src/lib/cloud-runtime/chat-agent.ts` (`runCloudChatAgent`) connects directly to the existing `/api/cloud-runtime` endpoint (`CloudRuntimeManager` + `E2BAdapter`).
  - Sequential workflow: `Analyze → Cloud Workspace → Project Files → Install Dependencies → Build → Tests → Error Fixing → Start Dev Server → Live Preview → Checkpoint → Final Response`.
  - Bounded continuation nudges prevent premature stopping when required phases haven't completed.
  - Real `stdout`, `stderr`, and `exitCode` errors are fed back to Kado for bounded error recovery.
  - Honest blockers are surfaced whenever `E2B_API_KEY` is missing, 0 files are created, 0 commands are executed, or builds/previews fail after retries.
  - Zero calls to `onOpenStudio` anywhere in the execution pipeline.

---

## 3. Chat Artifacts & Integrated Live Preview

- **Types**: Extended `src/lib/cloud-runtime/types.ts` with `ChatArtifact` (`preview`, `files`, `terminal`, `build`, `tests`), `ExecutionTimelineStep`, `BuildReport`, `TestReport`, `TerminalLogEntry`, `isValidE2BPreviewUrl()`, and Phase 6.2 `RemoteWorkspaceAdapter` interfaces.
- **Persistence**: Extended `Message` in `src/lib/workspace.ts` with optional `artifacts` and `executionTimeline`, restored automatically when conversations are reopened.
- **UI**: `src/components/workspace/chat-artifacts.tsx` wired into `chat-workspace.tsx` and `messages.tsx` with monochrome styling in `src/app/globals.css`:
  - Compact `ExecutionTimeline` (live during streaming, collapsible on completed messages).
  - Real interactive E2B preview iframe strictly gated by `isValidE2BPreviewUrl()` (`https://*.e2b.(app|dev)` only, `referrerPolicy="no-referrer"`, sandboxed).
  - Controls: **Fullscreen**, **Refresh**, **Open in new tab**, **View source files**, **View terminal logs** (with live log fetch), **Download project (.zip)** (reusing existing `buildZipBlob`), **Stop application**, and **Restore Workspace** for expired/stopped previews.
  - Expandable **Build Report** and **Test Report** tabs.

---

## 4. Decoupled Code Studio (Phase 6.2 Prep)

- Removed automatic `onOpenStudio?.()` calls from `client-agent.ts` and `bridge-client.ts`.
- Removed `openStudio` wiring from `use-conversations.ts` and `layout.tsx`.
- Code Studio remains manually accessible in the sidebar/nav-rail for existing local projects until Phase 6.2 replaces it with genuine `code-server` / Code-OSS.
- Prepared `RemoteWorkspaceFs`, `RemoteWorkspaceTerminal`, and `RemoteWorkspaceAdapter` contracts for Phase 6.2.

---

## 5. Supabase Security & Persistence Hardening

Updated `supabase/migrations/20261224020000_cloud_runtime.sql` (not yet applied to hosted Supabase):

- Revoked `EXECUTE` from `public, anon, authenticated` on `cloud_sandbox_acquire`, `cloud_sandbox_transition`, and `cloud_usage_check_and_record`; granted **only** to `service_role`.
- Added explicit `p_user_id uuid` parameter verified server-side via `identity(req)`.
- Enforced hard SQL ceilings inside RPCs (`least(greatest(...))`).
- Added per-user `pg_advisory_xact_lock` inside `cloud_usage_check_and_record` to prevent concurrent usage-budget races.
- Added automatic expiration of stale `provisioning`/`initializing`/`restoring` reservations (> 5 minutes idle) and past-TTL rows before counting active capacity.
- Added strict regex checks on `sandbox_id`, `domain`, and `preview_url` in both table constraints and transition RPC.
- Added `cloud_artifacts` table with RLS enabled, `anon` revoked, and owner-scoped policies.
- Updated `src/server/cloud-runtime/persistence.ts`, `cloud-runtime-manager.ts`, and `src/app/api/cloud-runtime/route.ts` to route privileged RPCs strictly through server-only `adminSupabase` (`database()`), degrading honestly to `memory-only` if `SUPABASE_SECRET_KEY` or the migration is unavailable.

---

## 6. Verification & Honest Testing Status

### Verified Locally (Passing)
- `pnpm typecheck`: **passed (0 errors)**.
- `pnpm lint`: **passed (0 errors, 0 warnings)**.
- `pnpm test`: **189/189 passed** (including `tests/phase6.1-cloud-runtime.test.mjs` 11/11 and `tests/phase6.1.1-chat-cloud.test.mjs` 8/8).
- Production build (`pnpm build`): see final run summary.

### External Blockers — NOT Live-Verified
- **Live E2B + Kado End-to-End Test** (*"Build a React to-do list application with task creation, completion, deletion, and persistent local storage"*): Cannot be executed from this local shell because `E2B_API_KEY`, `KADO_API_KEY`, and `SUPABASE_SECRET_KEY` are **not** present locally (`{ hasE2B: false, hasKado: false, hasSupabaseSecret: false }`). All unit/integration tests above are clearly classified as **mocked** tests, not live E2B execution evidence.
- **Hosted Supabase Migration (`20261224020000_cloud_runtime.sql`)**: Updated locally; awaiting review and production application on hosted Supabase.
- **Deployed Website QA Verification**: Requires deploying to Cloudflare Workers where `E2B_API_KEY`, `KADO_API_KEY`, and `SUPABASE_SECRET_KEY` are configured.
