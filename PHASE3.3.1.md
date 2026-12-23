# Orivelo AI — Phase 3.3.1 Production Activation & Verification Report

23 December 2026 · Audit complete · **Hosted DB migrations and production deployment awaiting explicit approval**

No new features, UI redesigns, or dependencies were introduced in Phase 3.3.1. No hosted database mutations or production deployments were executed.

## 1. Pending Supabase Migrations Audit (Target: `xmcbdyslpsnjkkqphpvx`)

All three pending migrations were audited line-by-line and verified locally in PGlite (`tests/database.test.mjs` and `tests/phase3.2.test.mjs`):

| Migration | Objects Added | Compatibility & Data Preservation | RLS & Grants |
| --- | --- | --- | --- |
| `20261222010000_studio.sql` | `studio_projects`, `studio_limits`, `studio_revision` seq, `studio_push()` RPC | Purely additive. Does not alter existing Phase 1/2 tables. | RLS enabled on both tables; `anon`/`authenticated` writes revoked; owner-only `SELECT` policy; `studio_push()` uses `auth.uid()` + advisory lock + quotas (`30 writes/min`, `120 files`, `4 MB/project`, `10 MB/account`). |
| `20261223000000_engine.sql` | `engine_jobs`, `engine_ready` index, `engine_task()`, `engine_tick()`, `forge_private.engine_signal()` + trigger | Purely additive. FK references `studio_projects(owner_id, id) ON DELETE CASCADE`. | RLS enabled; owner-only `SELECT`; `engine_task()` uses `auth.uid()`; `engine_tick()` revoked from `public/anon/authenticated` and granted solely to `service_role`. |
| `20261223010000_engine_v2.sql` | Lease/idempotency/checkpoint columns on `engine_jobs`, `engine_claim()`, `engine_heartbeat()`, `engine_complete()`, `engine_enqueue_idempotent()` | Additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Zero destructive drops or rewrites. | All consumer RPCs (`engine_claim`, `engine_heartbeat`, `engine_complete`) strictly `service_role` only; stale workers rejected on heartbeat/completion. |

**Rollback SQL (if ever needed after applying, in reverse order):**
```sql
drop function if exists public.engine_enqueue_idempotent(text, uuid, text, bigint, jsonb, uuid, boolean);
drop function if exists public.engine_complete(text, uuid, text, uuid, text, jsonb, jsonb);
drop function if exists public.engine_heartbeat(text, uuid, text, uuid, int, text, jsonb);
drop function if exists public.engine_claim(text, int);
drop trigger if exists engine_change on public.engine_jobs;
drop function if exists forge_private.engine_signal();
drop function if exists public.engine_tick();
drop function if exists public.engine_task(text, uuid, text, bigint, jsonb, uuid);
drop table if exists public.engine_jobs;
drop function if exists public.studio_push(text, text, bigint, jsonb, boolean);
drop table if exists public.studio_limits;
drop sequence if exists public.studio_revision;
drop table if exists public.studio_projects;
```

**Approval Gate:** Explicit user approval is required before running `supabase db push` or applying these migrations to hosted project `xmcbdyslpsnjkkqphpvx`.

## 2. Environment & Free-Tier Research Configuration Audit

Checked **key names only** (no secret values printed or stored):
- Local `.env.local` defines only public client config: `APP_ORIGIN`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
- Not set locally (must be configured in Cloudflare Workers Secrets / production env for live execution):
  - `SUPABASE_SECRET_KEY` (server-only metering/admin)
  - `KADO_API_KEY` (managed free Kado inference)
  - `ORIVELO_ADMIN_IDS` (explicit UUID allowlist; empty fails closed)
  - `TAVILY_API_KEY` (free-tier web search; leave unset to disable cleanly)
  - `ORIVELO_BROWSER_FREE` (`1` only after confirming Workers Free; leave unset to disable)
- Free-tier protections remain intact; zero mandatory paid services were introduced.

## 3. Cloudflare Linux CI Pipeline Audit (`.github/workflows/ci.yml`, `wrangler.jsonc`)

- Recent GitHub Actions runs on `main` (verified via `gh run list --limit 5`): **5 / 5 passing (`✓`)**, including `Phase 3.2` (`2m9s`) covering `pnpm install --frozen-lockfile`, `typecheck`, `lint`, `pnpm test`, `next build`, `opennextjs-cloudflare build`, WASM asset verification, server-bundle parser exclusion check, and `wrangler deploy --dry-run`.
- Improvement applied: added `ORIVELO_COMMIT_SHA: ${{ github.sha }}`, `ORIVELO_BRANCH: ${{ github.ref_name }}`, and `ORIVELO_ENV: production` to both build steps in `.github/workflows/ci.yml` so deployed builds always embed the exact commit SHA into `/api/version`.
- `wrangler.jsonc` keeps `nodejs_compat`, `global_fetch_strictly_public`, `ORIVELO_BROWSER` binding, `ASSETS` binding, `keep_vars: true`, and observability enabled.

## 4. Production Activation Execution Log (Post-Approval)

1. **Step 1 — Verify `9addb6c` CI status:**
   - Run `5132477...` for `9addb6c` **failed** (`41s`) during `pnpm typecheck`: `src/lib/version.ts(1,28): error TS2307: Cannot find module './build-meta.generated.ts'` because `typecheck` ran before `node scripts/build-meta.mjs`.
   - **Fixed and pushed as `36851b3`**: moved `Generate build metadata & parser assets` before `Typecheck` in `.github/workflows/ci.yml`.
2. **Step 2 & 3 — Hosted Supabase verification & backup (BLOCKED):**
   - Stopped safely per policy: `supabase` CLI is not installed in this Termux environment, and no `SUPABASE_ACCESS_TOKEN`, `DATABASE_URL`, or `SUPABASE_SECRET_KEY` is configured in the shell or `.env.local`.
   - Without authenticated database/project access, hosted schema inspection, migration history check, verified backup, and migration application **cannot** be executed from here.
3. **Step 6 & 7 — Cloudflare deployment & secrets (BLOCKED):**
   - Native `workerd` does not support `android arm64 LE` (`Unsupported platform: android arm64 LE`).
   - `gh secret list` and `gh variable list` both returned **empty** — no `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, or `APP_ORIGIN` exist in GitHub Actions, and `.github/workflows/ci.yml` only performs `wrangler deploy --dry-run`.
4. **No hosted mutations or fabricated live claims were made.**

## 5. Verification Status

| Check | Status | Actual Result |
| --- | --- | --- |
| Local `pnpm typecheck` | verified | 0 errors |
| Local `pnpm lint` | verified | 0 errors, 0 warnings |
| Local automated tests (`pnpm test` + `phase3.3.test.mjs`) | verified | **106 / 106** passed |
| Local `pnpm build` (`next build --webpack`) | verified | Passed (`19/19` static pages, `/api/version` dynamic) |
| Chromium browser suites (`studio-browser.mjs`, `browser.mjs`) | verified | Passed at `390`, `768`, and `1440` px |
| GitHub Actions CI for `9addb6c` | **failed → fixed (`36851b3`)** | Missing `build-meta.generated.ts` before `typecheck`; fix pushed to `main` |
| Hosted Supabase backup & 3 migrations | **blocked (credentials/CLI)** | No Supabase CLI or access token in environment |
| Production Cloudflare deploy & live `/api/version` | **blocked (credentials)** | No Cloudflare deploy token or GitHub Actions secrets configured |
| Live hosted E2E verification | **blocked (deploy/secrets)** | Awaits approved live deployment + hosted secrets |
