# Phase 6.1.2 — Critical Production Runtime & Agent Execution Fix

## 1. Live Production Inspection Findings

Inspected `https://orivelo-ai-web.forgeai08.workers.dev` directly:

- **`GET /api/version`**: Deployed commit was `b440f3f5d89919c7fbedea68eeb667f0becf3215` (built `2026-12-24T17:09:22.002Z`, matching Phase 6.1.1).
- **`GET /api/integrations`**:
  - `e2b.configured`: **`true`** (`keyStatus: "configured-server"`, `plan: "hobby-optimized"`, limits `10` global / `1` per user / `1800s` max / `600s` idle).
  - `kado.configured`: **`true`** (`keyStatus: "configured-server"`, `activeProvider: "kado"`, `freeOnly: true`).
- **Route Engine classification check** on both the screenshot prompt and the Phase 6.1.2 QA prompt confirmed both correctly classify as `pipeline: "agent"` (`debugging` / `software_development`).

---

## 2. Root Causes Identified from Screenshots & Source

1. **Legacy `Local development · browser only` banner hardcoded in Agent chat**: `src/components/workspace/chat-workspace.tsx` rendered `<TaskPanel user={userId} />` (`src/components/workspace/studio-task.tsx`) unconditionally inside Agent conversations, displaying stale `localStorage` QuickJS task state (`Local development · browser only  completed`) above the chat feed.
2. **False 0-script completion status**: `src/lib/studio-task.ts` set `task.state = "completed"` and emitted `"Review complete · 0 scripts exited normally"` even when `task.step === 0`.
3. **Structured tool schema mismatch (`patch_file` / `write_file` / `./` paths)**: Kado emitted `patch_file` with `content` instead of `after` (as shown in the 22:39 screenshot: *"Let me use patch_file instead, which uses a different schema (before/content)"*), `write_file` with alternate text keys, `execute_command` with `cmd`, and paths with leading `./` prefixes rejected by `safeCloudPathSchema`.
4. **Legacy default target in `/api/runtime`**: `src/app/api/runtime/route.ts` defaulted `sandbox_model_turn` to browser-sandbox parsing whenever `runtimeTarget` was omitted.
5. **Incomplete React build completion check**: `src/lib/cloud-runtime/chat-agent.ts` checked `commandsExecuted === 0` but did not explicitly block completion when `package.json` existed and `npm run build` had not exited with code `0`.

---

## 3. Fixes Applied

- **Removed `<TaskPanel>` from Agent chat** (`src/components/workspace/chat-workspace.tsx`): Eliminated the misleading `Local development · browser only` banner from conversations. Renamed the collapsed empty-state disclosure to *"Legacy local workspace (manual)"*. Code Studio remains manually accessible until Phase 6.2.
- **Fixed false 0-script completion** (`src/lib/studio-task.ts`): When `task.step === 0`, the task is now marked `"failed"` with `"No scripts executed · 0 completed"` instead of `"completed"`.
- **Normalized cloud structured action inputs** (`src/lib/cloud-runtime/structured-actions.ts`):
  - Strips leading `./` from `path`, `from`, `to`, and `cwd`.
  - `write_file`: accepts `content` (and `code` / `text` / `data` string aliases).
  - `patch_file`: accepts `before` (`search` / `old`) and `after` (`content` / `replacement` / `new`).
  - `execute_command`: accepts `command` (`cmd`).
  - Updated `CLOUD_ACTION_INSTRUCTIONS` to instruct Vite configs to include `server: { host: '0.0.0.0', allowedHosts: true }` so E2B preview URLs are not blocked by Vite host checks.
- **Eliminated silent browser fallback** (`src/app/api/runtime/route.ts`): `sandbox_model_turn` now defaults to `cloud` (`input.runtimeTarget !== "browser"`).
- **Strict build gate** (`src/lib/cloud-runtime/chat-agent.ts`): Refuses completion and throws an honest error whenever `package.json` exists and `npm run build` did not complete with exit code `0`.

---

## 4. Verification Status

### Verified Locally (Passing)
- `pnpm typecheck`: **passed (0 errors)**.
- `pnpm lint`: **passed (0 errors, 0 warnings)**.
- `pnpm test`: **192/192 passed** (including 3 new Phase 6.1.2 regression tests in `tests/phase6.1.1-chat-cloud.test.mjs`).
- `pnpm build`: see final build output summary.

### External Blockers — Authenticated Live Production QA
- **Live deployed website deployment**: This local Termux environment cannot deploy directly to Cloudflare Workers (`workerd` / `@ast-grep/napi` require Linux CI). Push Phase 6.1.2 to `main` and deploy so production moves past `b440f3f`.
- **Authenticated live browser QA** (*"Build a working React to-do list application with add, delete, complete and filter functionality. Install dependencies, run the build and display the working application directly inside chat."*): Unauthenticated `curl` checks confirmed `e2b` and `kado` are configured in production, but running the authenticated chat prompt requires a signed-in Supabase user session on the deployed site (no user credentials or `E2B_API_KEY` / `KADO_API_KEY` / `SUPABASE_SECRET_KEY` exist in this local shell).
- **Hosted Supabase migration (`20261224020000_cloud_runtime.sql`)**: Hardened locally; must be applied to hosted Supabase with authorized admin access.
