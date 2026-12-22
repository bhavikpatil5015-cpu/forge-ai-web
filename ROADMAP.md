# Orivelo AI — Development Roadmap

Single source of truth for Orivelo AI Web development. Phases are fixed unless a concrete technical blocker requires changing them.

Status legend:
- `verified` — implemented and confirmed by automated checks or live verification.
- `implemented` — present in source, awaiting live/hosted or environment-specific verification.
- `partial` — working core exists with known gaps or pending completion.
- `blocked` — waiting on an external dependency, environment, approval, or provider.
- `pending` — scheduled for a later phase; not started.

---

## Phase 1 — Production Foundation (Current)

Goal: Consolidate, stabilize, verify, and deploy a clean, secure production website on zero-budget infrastructure.

| Module | Status | Notes |
| --- | --- | --- |
| Hallmark v2.0.0 UI/UX (dual-mode light/dark) | verified | Preserved across landing, auth, and workspace. |
| Font loading (`next/font/google`) | implemented | Replaced `<link>` tags in `src/app/layout.tsx` to resolve `@next/next/no-page-custom-font` warning while keeping Red Hat Display / Text / Mono. |
| Landing page & Auth (email + recovery + Google OAuth route) | implemented | `src/server/auth.ts` and `supabase/functions/forge-private/index.ts` now consistently allow `email` and `google` verified accounts. Live Google provider setup & SMTP remain pending dashboard approval. |
| Assistant, Agent & streaming SSE | verified | Unit/regression tests pass (`pnpm test`); live Kado smoke test pending runtime secret & deployed Worker check. |
| Automatic Orivelo Cortex intent routing | verified | English, Hinglish, and Hindi routing verified by `tests/router.test.mjs`. |
| Code Studio (CodeMirror, tree, search, diffs, checkpoints, rollback) | verified | Core flows verified by `tests/dev-platform.test.mjs` and `tests/phase2.test.mjs`; browser check running. |
| ZIP import/export & archive safety | verified | Deflate/ratio/path/symlink/size checks pass in `tests/phase2.test.mjs`. |
| QuickJS WASM isolated execution & cancellation | verified | Real QuickJS evaluation, memory/stack/deadline limits, and worker cancellation verified. |
| Sandboxed HTML/CSS website preview | verified | Scriptless iframe sandbox with deny-by-default CSP and safe DOM bridge. |
| Supabase core schema (`20261221162439`, `20261222000000`) & RLS | verified | Verified locally in PGlite (`tests/database.test.mjs`); live hosted state requires separate verification. |
| Pending Studio migration (`20261222010000_studio.sql`) | partial | Verified locally in PGlite (owner isolation, CAS, quotas, rate limit). Awaiting approval to apply to hosted `xmcbdyslpsnjkkqphpvx`. |
| Edge Function (`forge-private`) | partial | Updated to allow verified Google OAuth users alongside email users and reject anonymous users. Deployment awaiting approval. |
| OpenNext Cloudflare build & Wrangler | blocked | Local Termux Android arm64 lacks native `@ast-grep/napi` and `workerd` binaries. Requires Linux CI / Cloudflare Workers Linux build environment. |
| Production build (`next build --webpack`) | verified | Passes locally with Next.js 16.5.3. |
| Chromium browser regression suites | verified | `tests/studio-browser.mjs` and `pnpm test:browser` both pass on 390, 768, and 1440px viewports. |
| Live deployment & post-deploy smoke test | pending | Requires explicit approval before merging, applying DB migrations, or deploying. |

---

## Phase 2 — Intelligence & Model Engine

| Module | Status | Notes |
| --- | --- | --- |
| Modular provider registry | implemented | Kado Managed Free, legacy server runtime, and reserved coding-runtime slot exist in `src/server/providers.ts`. |
| Authorized coding-specialized provider integration | pending | No unauthorized or paid provider enabled. |
| Multi-step reasoning & context budget management | pending | Builds on `src/lib/cortex.ts`. |
| Streaming tool-call protocol & structured outputs | pending | Requires authorized provider support. |
| Kado workload boundary enforcement | verified | Kado remains limited to interactive Assistant and bounded text planning. |

---

## Phase 3 — Autonomous Development Agent

| Module | Status | Notes |
| --- | --- | --- |
| Multi-file planning, patch review & deterministic fixes | partial | Narrow deterministic review fixes exist in `src/lib/changes.ts`; autonomous LLM edits disabled. |
| Iterative test-fix-verify loop | pending | Blocked on Phase 2 coding provider and Phase 4 execution sandbox. |
| Persistent resumable task queue | partial | Local Web Lock + browser storage task tracking exists; durable remote queue pending. |

---

## Phase 4 — Secure Execution Infrastructure

| Module | Status | Notes |
| --- | --- | --- |
| In-browser QuickJS synchronous JS runner | verified | Disposable worker, no network/FS/Node globals. |
| Remote isolated sandbox / container execution | pending | Evaluated E2B / WebContainers; no zero-budget approved runtime yet. |
| Multi-language & async runtime support | pending | Depends on approved sandbox infrastructure. |

---

## Phase 5 — Advanced Tools, MCP, Skills & Automation

| Module | Status | Notes |
| --- | --- | --- |
| Web search with citations | pending | Disabled until tool/citation layer is implemented. |
| MCP client & tool integrations | pending | Scheduled after Phase 2–4. |
| Reusable skills & approval-gated workflows | partial | Basic approval-gated workflow skeleton tested in `tests/backend.test.mjs`. |

---

## Phase 6 — Production Security, Admin & Public Beta

| Module | Status | Notes |
| --- | --- | --- |
| Explicit UUID allowlist admin gate | verified | Fail-closed when `FORGE_ADMIN_IDS` is empty (`src/server/security.ts`). |
| Full admin dashboard & usage analytics | pending | Intentionally deferred during Phase 1 stabilization. |
| Custom SMTP, rate-limit hardening & observability | pending | Requires hosted Supabase / Cloudflare configuration. |
| Public beta readiness audit | pending | Scheduled after Phases 1–5. |

---

## Phase 7 — Android Integration

| Module | Status | Notes |
| --- | --- | --- |
| Shared API contracts & mobile-web parity | pending | Do not modify Android during web Phase 1. |
| Android client integration | pending | Out of scope until web platform stabilizes. |
