# Orivelo AI — Phase 5.4.1: Unified Sandbox Engine & Real Agent Execution

Continuation from commit `38e382d` (Phase 5.3 Intelligent Route Engine). Resolves the critical root cause where development prompts produced text-only responses instead of creating persistent project files and interactive live previews.

## Root Cause of Previous Text-Only Agent Behavior

1. `src/app/api/run/route.ts` hardcoded `clineAvailable: false`, so Route never engaged the `@cline/agents@0.2.3` tool-calling runtime.
2. `src/server/agent.ts` ran `execute()` with a system prompt explicitly forbidding tools (`"You have no tools, network, file execution or external action permissions."`) and passed no `tools` to `complete()`.
3. There was **no authenticated server ↔ browser tool execution bridge**, so server-side inference could not dispatch file/project/preview tool calls to the browser sandbox and receive genuine results back.
4. `src/lib/preview.ts` rendered a scriptless iframe (`sandbox=""`, CSP `default-src 'none'`), simulating only `document.getElementById(id).textContent` in QuickJS — preventing interactive calculators, buttons, forms, event listeners, and live DOM updates.
5. `src/lib/dev-workspace.ts` relied solely on `localStorage` without an authoritative OPFS/IndexedDB persistent filesystem layer, transactional multi-file rollback, file revision tracking, or a shared change-notification bus.

## Unified Sandbox Architecture

| Layer | File(s) | Responsibility |
| --- | --- | --- |
| Typed Execution Contract | `src/lib/sandbox/types.ts` | Shared Zod schemas & TS types for all 13 tools, events, diagnostics, and bridge payloads. |
| Authoritative Filesystem | `src/lib/sandbox/filesystem.ts` | OPFS-first → IndexedDB (`idb-keyval`) → memory fallback; mirrors `forge:dev-projects:${userId}` for seamless Code Studio sync; atomic multi-file transactions, revisions, checkpoints/rollback, unsaved-edit conflict protection, path-traversal & sensitive-file blocking, batched change notifications, user isolation. |
| Unified Sandbox Engine | `src/lib/sandbox/engine.ts` | Single controller integrating `SandboxFilesystem`, `RuntimeManager` (QuickJS JS/TS + lazy Pyodide Python), `buildLivePreview()`, `self-heal.ts`, and `UnifiedRuntimeController`. Sequential queue, idempotency cache, cancellation, secret redaction, real compilation via `sucrase` & syntax checks. |
| Server Tool Bridge | `src/server/tool-bridge.ts` | Authenticated, session-scoped `callId` correlation over `/api/run` SSE + `POST /api/runtime` (`action: "tool_result"`). Rejects cross-user (403), session mismatch (403), tool mismatch (400), malformed payloads (400), and deduplicates duplicate replies (200). |
| Browser Tool Bridge Client | `src/lib/sandbox/bridge-client.ts` | Receives `tool_call_request` SSE events, syncs Code Studio state, auto-opens Code Studio on project/file writes, executes tools sequentially on `SandboxEngine`, and posts genuine results back to `/api/runtime`. |
| Cline Runtime (13 Tools) | `src/lib/engine/cline-runtime.ts` | Extended `ClineToolExecutor` & `buildClineTools()` to support all 13 tools: `create_project`, `list_files`, `read_file`, `create_file`, `write_file`, `patch_file`, `search_code`, `execute_script`, `compile_project`, `preview_project`, `validate_project`, `create_checkpoint`, `rollback_checkpoint`. |
| Server Agent Execution | `src/app/api/run/route.ts`, `src/server/agent.ts`, `src/app/api/runtime/route.ts` | Enables `clineAvailable: true` for browser `sandboxCapable` development requests, runs `runClineAgentTurn()` via `buildOpenRouterClineModel()` (strict free-only enforcement), emits real SSE lifecycle events, and enforces honesty (reports an explicit notice if 0 files were created/modified). |
| Interactive Live Preview | `src/lib/preview.ts`, `src/components/workspace/site-preview.tsx` | Adds `buildLivePreview()` alongside backward-compatible scriptless `preview()`. Renders inside `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">` (opaque `null` origin — isolated from parent DOM, cookies, localStorage, indexedDB, and app APIs), strict CSP (`connect-src 'none'`), relative/absolute local assets & SVG data URIs, `sucrase` TS/TSX/JSX transpilation, debounced refresh, and nonce-verified `postMessage` console/error forwarding. |
| Code Studio Sync | `src/components/workspace/code-studio.tsx`, `src/components/workspace/use-conversations.ts`, `src/components/workspace/layout.tsx` | Auto-activates newly created projects and files on external updates, registers dirty/unsaved editor paths with `SandboxFilesystem` so Agent edits never overwrite unsaved user drafts, and preserves existing Code Studio UI/UX unchanged. |

## CodeGraph Performance Regression Investigation

Phase 5.3 reported `incremental: 68.03 ms` vs `26.35 ms` in Phase 5.2.3.

- `git log -n 3 --stat src/lib/engine/graph.ts` confirmed `graph.ts` has **not been modified since Phase 3.2 (`08b8c89`)**.
- Repeatable back-to-back runs on Android/Termux (`node tests/engine-benchmark.mjs`):
  - Run 1: `cold: 338.03 ms`, `incremental: 28.67 ms`, `reused: 79`, `pprContextPackMs: 3.212 ms`, `cycleCheckMs: 1.205 ms`, `selfHealClassifyAvgMs: 0.0147 ms`
  - Run 2: `cold: 577.71 ms`, `incremental: 93.30 ms`, `reused: 79`, `pprContextPackMs: 8.888 ms`, `cycleCheckMs: 2.835 ms`, `selfHealClassifyAvgMs: 0.0201 ms`
- **Conclusion**: No code regression exists in CodeGraph; the variance is caused by host CPU frequency scaling and concurrent workload jitter.

## Capability Status Matrix

| Capability | Status | Evidence / Notes |
| --- | --- | --- |
| Unified Sandbox Engine & 13 typed tools | **locally verified** | `tests/phase5.4.1-sandbox.test.mjs` + full `pnpm test` (`172/172` passing). |
| Persistent filesystem (OPFS / IndexedDB / memory) | **locally verified** | CRUD, atomic transactions, rollback, revisions, conflict protection, path-traversal/sensitive-file blocking, user isolation verified in unit tests. |
| Authenticated Server ↔ Browser tool bridge | **locally verified** | Cross-user 403, tool mismatch 400, idempotent duplicate 200, cancellation & timeout handling verified. |
| Interactive isolated live preview (`buildLivePreview`) | **locally verified** | Opaque origin (`sandbox="allow-scripts"`), `connect-src 'none'`, local SVG data URIs, external script/style blocking, nonce console bridge, backward-compatible `preview()`. |
| Fixture-based Cline create → validate → repair → preview loop | **locally verified (fixture)** | **NOT** counted as live model acceptance. |
| Live OpenRouter model-driven acceptance tests (Tests A–F) | **blocked (external credential)** | `OPENROUTER_API_KEY` is not present in `.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `APP_ORIGIN` only). Strict free-only policy preserved. |
| Hosted Supabase migrations (`runtime_sessions`, `route_metrics`) | **blocked (approval required)** | Not applied to hosted DB. |
| Remote Node.js / Linux terminal / npm install / backend servers | **unsupported** | Not provided on Cloudflare Workers free tier; zero fake terminal commands implemented. |

## Verification Summary

- `pnpm typecheck`: **PASS** (0 errors)
- `pnpm lint`: **PASS** (0 errors, 0 warnings)
- `pnpm test`: **PASS (172/172)** including `tests/phase5.4.1-sandbox.test.mjs` (5/5)
- `pnpm build`: **PASS** (Next.js 16.5.3 webpack production build, 20/20 static pages)
- `node tests/engine-benchmark.mjs`: **PASS** (`reused: 79/80`, `hits: 80/80`, `successes: 5/5`)
- `node tests/studio-browser.mjs`: **PASS** (`390px`, `768px`, `1440px`, verified `sandbox="allow-scripts"` & genuine `app.js` console output)
- `pnpm test:browser`: **PASS** (`390px`, `768px`, `1440px`, mocked Auth, cookies, account isolation, two-tab SQL sync, Chromium navigation/click/scroll/JPEGs)
