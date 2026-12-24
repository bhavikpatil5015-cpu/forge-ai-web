# Phase 6.1 — Fully Automated E2B Cloud Linux Runtime

## 1. Architecture Summary

Phase 6.1 introduces a production-oriented, Cloudflare Workers–native **E2B Cloud Linux Runtime** layer while preserving:

- **Kado** as the sole active AI inference provider (`src/server/providers.ts`).
- **Orivelo Route Engine** (`src/lib/route-engine.ts`, `src/server/route-engine.ts`).
- **Existing Assistant, Agent, Code Studio, authentication, branding, and monochrome UI**.
- **Supabase & Cloudflare Workers** infrastructure without adding paid upgrades or extra npm bundle bloat.

```
Orivelo Website (Next.js App Router)
  └── src/lib/cloud-runtime/client.ts
        │
        ▼  Authenticated HTTPS (sameOrigin + Supabase session + x-forge-user)
  /api/cloud-runtime  (GET status/capabilities/auth-check, POST 21 runtime tools)
        │
        ▼
  CloudRuntimeManager (src/server/cloud-runtime/cloud-runtime-manager.ts)
   ├── E2BAdapter       (api.e2b.app REST + envd Connect-RPC/HTTP over fetch)
   ├── Budget Policy    (Hobby plan caps: 10 global, 1/user, 1h max, idle stop)
   ├── CloudFilesystem  (strict /home/user/workspace isolation & symlink guard)
   ├── Dependency Mgr   (npm / pnpm / yarn / pip + SHA-256 lockfile cache)
   ├── Preview Engine   (Next.js / Vite / React / Express / FastAPI / Flask / static)
   └── Persistence      (Supabase RLS tables + atomic RPCs + fallback mode)
```

---

## 2. E2B Integration Details

- **Adapter**: `src/server/cloud-runtime/e2b-adapter.ts`
- **Compatibility**: Pure Web `fetch()` + `FormData` + Web Crypto (`crypto.subtle`) — zero Node.js-only APIs, zero extra npm dependencies, fully compatible with Cloudflare Workers and OpenNext.
- **Control Plane**: `https://api.e2b.app` with `X-API-KEY` header (server-only `E2B_API_KEY`).
  - `GET /sandboxes` (discovery & auth verification)
  - `POST /sandboxes` (creation with timeout capped at 3600s)
  - `GET /sandboxes/{sandboxID}` (status retrieval)
  - `POST /sandboxes/{sandboxID}/timeout` (TTL management)
  - `DELETE /sandboxes/{sandboxID}` (termination, idempotent on 404)
- **Data Plane (`envd` port `49983`)**:
  - `POST /process.Process/Start` (Connect-RPC envelope encoder/decoder)
  - `POST /process.Process/SendSignal` (`SIGINT` / `SIGTERM` / `SIGKILL`)
  - `GET / POST /files?path=...` (UTF-8 and binary base64 upload/download)
- **Secret Isolation**:
  - `E2B_API_KEY` is never exposed to browsers, model context, logs, or sandboxes.
  - `envdAccessToken` is kept strictly in server isolate memory and never serialized to clients or DB.
  - `redactRuntimeSecrets()` redacts `e2b_*` tokens alongside `kado_live_*`, `sk-or-*`, `sb_*`, and `Bearer` headers.
  - `sanitizeSandboxEnv()` strips control-plane secrets before passing env vars to sandbox commands.

---

## 3. Runtime Lifecycle (12 States)

Implemented in `src/lib/cloud-runtime/types.ts` and coordinated by `CloudRuntimeManager`:

`idle` → `provisioning` → `initializing` → `restoring` → `ready` → `executing` → `preview_running` → `saving` → `disconnected` → `expired` → `failed` → `terminated`.

UI status labels remain minimal and monochrome (`Cloud Runtime Ready`, `Starting Workspace`, `Restoring Project`, `Installing Dependencies`, `Running Command`, `Preview Ready`, `Saving Project`, `Session Expired`, `Reconnecting`, `Usage Limit Reached`, `Runtime Error`).

---

## 4. API Contracts & 21 Runtime Tools

- **`GET /api/cloud-runtime`**: Authenticated status, limits, capabilities, optional `?projectId=...&capabilities=1`, and optional `?verify=1` live E2B auth check.
- **`POST /api/cloud-runtime`**: Authenticated invocation of all 21 Zod-validated tools (`src/server/cloud-runtime/tools.ts`):
  - Workspace: `create_workspace`, `get_workspace_status`, `save_workspace`, `terminate_workspace`
  - Filesystem: `list_files`, `read_file`, `write_file`, `patch_file`, `create_directory`, `move_file`, `delete_file`, `search_files`
  - Execution: `execute_command`, `install_dependencies`, `get_process_logs`, `cancel_process`
  - Preview: `start_dev_server`, `stop_dev_server`, `get_preview_url`
  - Recovery: `create_checkpoint`, `restore_checkpoint`
- **`GET /api/integrations`**: Exposes honest `e2b` configuration status (`configured-server` vs `missing`) without leaking any key.

---

## 5. Database Migration (Additive & RLS-Protected)

File: `supabase/migrations/20261224020000_cloud_runtime.sql`

- Tables: `cloud_sandboxes`, `cloud_usage_ledger`, `cloud_checkpoints`, `cloud_audit_log` (all RLS enabled, `anon` revoked).
- Atomic RPCs:
  - `cloud_sandbox_acquire`: global advisory lock serializing concurrency caps & preventing duplicate provisioning.
  - `cloud_sandbox_transition`: owner-verified state transitions.
  - `cloud_usage_check_and_record`: daily/monthly estimated compute ledger enforcement.
- Graceful fallback to labeled `memory-only` coordination mode if the migration has not yet been applied to hosted Supabase.

---

## 6. Hobby Plan Optimization & Usage Protection

Conservative defaults in `src/server/cloud-runtime/budget.ts` (all configurable via env vars documented in `.env.example`):

- `E2B_MAX_CONCURRENT`: `10` (observed Hobby max)
- `E2B_MAX_PER_USER`: `1`
- `E2B_MAX_SESSION_SECONDS`: `1800` (30m default; hard cap `3600`s)
- `E2B_IDLE_SHUTDOWN_SECONDS`: `600` (10m idle shutdown)
- `E2B_DAILY_COMPUTE_LIMIT_SECONDS`: `3600` (1h/day estimated)
- `E2B_MONTHLY_COMPUTE_LIMIT_SECONDS`: `18000` (5h/mo estimated)
- Automatic checkpoint warning window 5 minutes prior to expiry.
- Usage is explicitly labeled `"estimated"` (no fabricated provider billing credits).

---

## 7. Verification Status & Honest Classification

### Implemented and Verified (Local)
- `pnpm typecheck` (`tsc --noEmit`): **passed**.
- `pnpm lint` (`eslint`): **passed (0 errors, 0 warnings)**.
- `tests/phase6.1-cloud-runtime.test.mjs`: **11/11 passed** (lifecycle states, 21 tool schemas, path traversal/exclusion, `e2b_*` redaction, Hobby budget limits, dependency detection, framework preview detection, Connect-RPC framing, atomic slot acquisition/isolation, mocked `CloudRuntimeManager` lifecycle, Kado preservation, migration SQL structure).
- Full unit test suite (`pnpm test`): see `ROADMAP.md` for final run count.

### Implemented but NOT Live-Verified (External Blocker)
- **Live E2B Sandbox Execution (Tests 1–18 in Section 18)**: `E2B_API_KEY` is configured in Cloudflare Workers, **not** in local `.env.local` or the shell environment. No mocked tests are claimed as live execution evidence.
- **Hosted Supabase Migration (`20261224020000_cloud_runtime.sql`)**: Created locally; not applied to hosted Supabase during this task.
- **OpenNext / Cloudflare Deploy Verification**: Local Termux Android arm64 cannot run native `workerd`/`@ast-grep/napi`; requires Linux CI / Cloudflare deployment.

### Unsupported Capabilities (Explicitly Documented)
- Interactive PTY shell sessions (Connect-RPC command execution is used instead).
- Docker-in-Docker and privileged system operations.
- Automatic plan upgrades or silent paid overages (strictly prohibited).

---

## 8. Phase 6.2 Integration Readiness (code-server / Code-OSS)

Phase 6.1 prepares the exact substrate needed for Phase 6.2:

- Isolated `/home/user/workspace` project root per sandbox.
- `envd` file upload/download + command execution + process signal APIs.
- Preview port routing (`https://<port>-<sandboxID>.e2b.app`).
- Durable checkpoints and session recovery across 1-hour sandbox lifetimes.
- **Compatibility note**: `code-server` requires meaningful RAM/CPU startup headroom (recommended >= 2 GB RAM) and HTTPS port proxying with auth token gating. Validate actual memory/boot time inside the Hobby tier before replacing Code Studio in Phase 6.2.
- Existing Code Studio has **not** been removed.
