# Orivelo AI — Phase 4 OpenRouter Integration & Consolidated Production Plan

23 December 2026 · Local implementation complete · Production activation awaiting hosted Supabase access & Cloudflare secrets

## 1. Phase 4 Architecture & Implemented Capabilities

### OpenRouter Model Infrastructure (`src/lib/models.ts`, `src/server/providers.ts`)
- **Single primary active provider**: when `OPENROUTER_API_KEY` is configured, OpenRouter (`https://openrouter.ai/api/v1/chat/completions`) is selected as the single active inference provider ahead of legacy Kado and generic runtimes.
- **Free-only mode enabled by default**: `ORIVELO_OPENROUTER_FREE_ONLY` defaults to `true` (`!== "0"`). Rejects non-`:free` models at both config time (`runtime()`) and request time (`resolveModel()` with HTTP `403`).
- **Curated `:free` model allowlist**:
  - `meta-llama/llama-3.3-70b-instruct:free` (default, general)
  - `qwen/qwen-2.5-coder-32b-instruct:free` (coding)
  - `deepseek/deepseek-r1:free` (reasoning)
  - `google/gemma-3-27b-it:free` (general, fast)
  - `mistralai/mistral-small-3.1-24b-instruct:free` (multilingual)
- **Strict endpoint isolation**: refuses to send `sk-or-*` keys to non-OpenRouter endpoints and refuses to send `kado_live_*` keys to OpenRouter. Never falls back silently across providers.

### Streaming, Headers & Secret Redaction (`src/server/intelligence.ts`, `src/server/agent.ts`, `src/app/api/run/route.ts`)
- Sends `HTTP-Referer` (`APP_ORIGIN`) and `X-Title: Orivelo AI` only for OpenRouter requests.
- Never sends Kado `safety_identifier` to OpenRouter.
- Redacts `sk-or-*` keys in `sanitizeErrorMessage()`.
- Validates optional user-selected `model` on `/api/run` through `resolveModel()`.
- Added lightweight `GET /api/models` endpoint (`no-store`, zero secrets) exposing active provider, `freeOnly`, default model, and allowed models.

### Workspace UI/UX Evolution (`src/components/workspace/composer.tsx`, `src/components/workspace/use-conversations.ts`)
- Added a minimal, monochrome **Model Selector** inside the composer mode bar (per-account persistence in `localStorage` under `forge:${userId}:model`).
- Clearly labels each option `(Free)` while preserving Hallmark dark-first styling and responsive layout across `390`, `768`, and `1440` px.

### Environment & Additive Database Migration
- Updated `.env.example` with `OPENROUTER_API_KEY`, `ORIVELO_OPENROUTER_FREE_ONLY=1`, and `OPENROUTER_MODEL`.
- Added optional additive migration `supabase/migrations/20261223020000_openrouter_models.sql` adding `provider` and `model_id` columns + index on `public.usage_records`. Zero destructive operations.

## 2. Local Verification Results

- `pnpm typecheck`: passed (0 errors)
- `pnpm lint`: passed (0 errors, 0 warnings)
- `pnpm test`: **110 / 110** passed (including `tests/phase4-openrouter.test.mjs` covering free-only allowlist, provider precedence, endpoint isolation, `sk-or-*` redaction, mocked SSE headers, and PGlite migration chain)
- `pnpm build` (`next build --webpack`): passed (`19/19` static pages, including dynamic `/api/models` and `/api/version`)
- `node tests/studio-browser.mjs` & `pnpm test:browser`: passed at `390`, `768`, and `1440` px (including auth, isolation, two-tab SQL sync, navigation, click, scroll, and JPEG captures)

---

## 3. Consolidated Production Activation Plan (Phase 3.3.1 + Phase 4)

All local code is ready. Production activation requires these exact operator steps (in order):

### A. Supabase (`xmcbdyslpsnjkkqphpvx`)
1. Create and verify a database backup in **Supabase Dashboard → Database → Backups**.
2. Apply pending additive migrations in exact chronological order:
   1. `supabase/migrations/20261222010000_studio.sql`
   2. `supabase/migrations/20261223000000_engine.sql`
   3. `supabase/migrations/20261223010000_engine_v2.sql`
   4. `supabase/migrations/20261223020000_openrouter_models.sql`
3. Verify RLS enabled on `studio_projects`, `studio_limits`, `engine_jobs`, and `usage_records`; confirm `engine_claim` / `engine_heartbeat` / `engine_complete` remain `service_role`-only.

### B. Cloudflare Workers & GitHub Actions Secrets
1. Set **GitHub Actions Repository Variables**:
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `APP_ORIGIN` (production HTTPS origin)
2. Set **Cloudflare Workers Secrets** (and `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` in GitHub Actions):
   - `SUPABASE_SECRET_KEY`
   - `OPENROUTER_API_KEY`
   - `ORIVELO_OPENROUTER_FREE_ONLY=1` (keep free-only enabled by default)
   - `ORIVELO_ADMIN_IDS` (explicit verified UUID allowlist)
   - Optional free-tier research: `TAVILY_API_KEY`, `ORIVELO_BROWSER_FREE=1` (only after confirming Workers Free)

### C. Deploy & Live Verification
1. Deploy from **Linux CI** (`ubuntu-latest`) — never from Android Termux (`workerd` unsupported on `android arm64 LE`).
2. Verify `GET /api/version` returns the exact deployed Git SHA with `Cache-Control: no-store`.
3. Verify `GET /api/models` returns `activeProvider: "openrouter"` and `freeOnly: true`.
4. Run live smoke tests: Assistant & Agent streaming, model switching, Code Studio, CodeGraph, local Git, cloud sync + refresh/offline recovery, and mobile viewport (`390px`).
5. **Do not claim production readiness until steps A–C succeed live.**
