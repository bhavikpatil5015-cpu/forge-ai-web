# Orivelo AI — Phase 3.2 Implementation Report

23 December 2026 · Advanced Autonomous Development Engine · Local verification complete

## Implemented Capabilities

### 1. Orivelo CodeGraph 2.0 (`src/lib/engine/graph.ts`)
Upgraded the existing CodeGraph in place while preserving browser-side lazy Tree-sitter WASM parsing, account-scoped IndexedDB caching, and server-bundle exclusion:
- **TypeScript path alias resolution (`parsePathAliases`)**: parses `tsconfig.json` / `jsconfig.json` `compilerOptions.paths` and `baseUrl` (comment- and trailing-comma-safe).
- **Verified vs heuristic confidence**: every dependency edge and cross-file symbol link explicitly carries `confidence: "verified" | "heuristic"` and `resolution` (`relative`, `tsconfig-alias`, `default-alias`, `lexical`).
- **Barrel re-export resolution**: resolves one-hop `export { X } from "./y"` and `export * from "./y"` links to their exact defining files.
- **Reverse dependency tracking & circular dependency detection**: `get_reverse_dependencies` and canonical DFS `detect_cycles`.
- **Component hierarchy analysis**: `get_component_tree` mapping JSX parent → child render sites and linking to defining component files.
- **API & database relationship analysis**: `get_api_db_map` connecting API route handlers, `fetch("/api/...")` call sites, SQL/Prisma table definitions, and Supabase `.from(...)` queries.
- **Detailed change impact analysis**: `analyze_change_impact_detail` returning transitive callers with `depth`, `via`, and `confidence`.

### 2. Intelligent Context Engine (`src/lib/engine/context.ts`)
Pure TypeScript, zero-embedding, zero-cost token-efficient context selection:
- **Personalized PageRank (`personalizedPageRank`)**: power-iteration graph ranking (damping `0.85`, weighted verified vs heuristic edges) seeded by exact symbol hits, BM25 lexical relevance, path matches, error/stack-trace file mentions, and recency.
- **Adaptive UTF-8 byte budgeting & deduplication**: selects targeted symbol/error line windows rather than full files and prevents duplicate snippets.
- **Progressive expansion (`build_context_pack`)**: supports `expand: 0 | 1 | 2` with full metadata (`usedBytes`, `estimatedTokens`, `hasMore`, `reasons`, `ppr`).

### 3. Self-Healing Engine & Development Agent (`src/lib/engine/self-heal.ts`, `src/lib/dev-agent.ts`)
Coordinated recovery pipeline: `Detect → Reproduce → Analyze → Repair → Retest → Review → Recover`.
- Error classification across 9 categories (`syntax`, `reference`, `type`, `missing_asset`, `json_format`, `assertion`, `security`, `runtime`, `unknown`).
- Stack-trace frame parsing extracting file path, line, and column.
- Repeated-error fingerprinting and bounded attempt limits (`maxAttempts = 3`) to prevent repair loops.
- Explicit `verificationMode` reporting (`runtime_verified` when QuickJS executed vs `static_analysis` otherwise).
- Integrated into `dev-agent.ts` alongside CodeGraph cycle checks during `inspect`, preserving all sequential roles (`Architect → Developer → Debugger → Tester → Reviewer`) and Kado coding restrictions.

### 4. Persistent Autonomous Operations (`supabase/migrations/20261223010000_engine_v2.sql`)
Additive, backwards-compatible PostgreSQL migration extending `public.engine_jobs` (no hosted DB changes applied):
- Execution leases (`lease_owner`, `lease_expires_at`, `heartbeat_at`).
- Visibility-timeout recovery: expired `running` leases are atomically reclaimable.
- Idempotency keys (`idempotency_key` unique index) with `engine_enqueue_idempotent`.
- Atomic consumer RPCs restricted strictly to `service_role`: `engine_claim`, `engine_heartbeat`, `engine_complete`.
- Owner-scoped RLS enforced; stale workers rejected on heartbeat/completion.

### 5. Unified Execution Engine (`src/lib/engine/runtime.ts`)
- Added structured `matrix` capability detection covering `javascript`, `typescript`, `preview`, `logs`, `cancellation`, `node`, `python`, `terminal`, `install`, `build`, and `server`.
- Honest reporting: JS/TS run in isolated QuickJS WASM worker; HTML/CSS run in scriptless sandboxed iframe; remote sandbox operations explicitly report `supported: false`.
- **Remote sandbox evaluation**: Cloudflare Sandbox SDK (MIT, Durable Objects + microVM containers) and E2B are both viable architectures, but hosted execution is **not** activated because no zero-budget approved runtime is provisioned.

### 6. Technical Research Engine (`src/server/technical.ts`)
- Added `verifyCitationUrl()` ensuring returned citations match approved HTTPS hosts or npm registry endpoints.
- Added `analyzePackageCompatibility()` extracting deprecation flags, Node engine constraints, and peer dependencies.
- All research responses explicitly carry `instructionIsolation: "data-only"` and `untrusted: true`.

### 7. Advanced Git & Workspace Engine (`src/lib/engine/git.ts`, `src/lib/engine/registry.ts`)
- Added `git_checkout` (blocks switching branches when uncommitted Studio edits exist).
- Added `git_merge_preview` (non-destructive conflict detection comparing current HEAD vs target branch HEAD without mutating workspace files).
- Registered all new CodeGraph 2.0 and Git tools in `src/lib/engine/registry.ts` with strict Zod validation and approval gates.

## Open-Source References & Licenses

| Repository | License | Techniques Adopted (Custom Orivelo Implementation) |
| --- | --- | --- |
| [Aider-AI/aider](https://github.com/Aider-AI/aider) | Apache 2.0 | Personalized PageRank repo-map ranking, token-budgeted excerpts, targeted editing |
| [magiksoft/aider-desk](https://github.com/magiksoft/aider-desk) | Apache 2.0 / MIT | Browser Tree-sitter WASM symbol extraction, incremental caching |
| [tree-sitter/tree-sitter](https://github.com/tree-sitter/tree-sitter) | MIT | Incremental syntax-tree parsing via `web-tree-sitter` |
| [OpenHands/software-agent-sdk](https://github.com/OpenHands/software-agent-sdk) | MIT | Structured tool lifecycle, execution events, workspace isolation |
| [cloudflare/sandbox-sdk](https://github.com/cloudflare/sandbox-sdk) | MIT | Layered remote sandbox adapter evaluation (DO + isolated container model) |
| [pgmq/pgmq](https://github.com/pgmq/pgmq) | PostgreSQL | Visibility timeouts, `FOR UPDATE SKIP LOCKED`, atomic message claiming |
| [graphile/worker](https://github.com/graphile/worker) | MIT | PostgreSQL-backed task scheduling, retry backoff, failure isolation |
| [isomorphic-git/isomorphic-git](https://github.com/isomorphic-git/isomorphic-git) | MIT | Browser-compatible Git object store, branch & merge preview operations |
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) | MIT | Stateless HTTPS JSON capability negotiation, schema validation, allowlists |

No complete external coding agent was integrated.

## Benchmark Results (Android ARM64, Node, `pnpm benchmark:engine`)

Fixture: 80 generated TypeScript modules, 1 incremental edit, 80 exact-name queries, 5 fresh QuickJS evaluations.

| Metric | Phase 3.1 Baseline | Phase 3.2 | Change |
| --- | ---: | ---: | ---: |
| Cold indexing (80 files) | 422.54 ms | 343.75 ms | -18.6% |
| Incremental update (1 file) | 26.90 ms | 22.36 ms | -16.9% |
| Cached records reused | 79 / 80 | 79 / 80 | — |
| Top-1 exact-name retrieval | 80 / 80 | 80 / 80 | 100% |
| JS heap delta | 3,834,352 B | 3,556,944 B | -7.2% |
| QuickJS execution reliability | 5 / 5 | 5 / 5 | 100% |
| PPR `build_context_pack` latency | — | 6.009 ms | 8 excerpts, 1,132 B (~375 tok) |
| `detect_cycles` latency | — | 2.097 ms | 0 cycles |
| `classifyError` avg (200 runs) | — | 0.0295 ms | — |

## Security & Verification Summary

- `pnpm typecheck`: passed (0 errors)
- `pnpm lint`: passed (0 errors, 0 warnings)
- `pnpm test`: **101 / 101** passed (including `tests/phase3.2.test.mjs`)
- `pnpm build` (`next build --webpack`): passed (`19/19` static pages)
- `node tests/studio-browser.mjs`: passed at `390`, `768`, and `1440` px
- `pnpm test:browser`: passed at `390`, `768`, and `1440` px (including auth, isolation, two-tab SQL sync, navigation, click, scroll, and JPEG captures)
- PGlite isolation test: verified RLS cross-account denial, `service_role`-only consumer RPCs, stale-worker rejection, lease expiry reclaim, and idempotent enqueueing.

## Remaining Infrastructure Blockers

1. **Hosted database migrations**: `20261222010000_studio.sql`, `20261223000000_engine.sql`, and `20261223010000_engine_v2.sql` await explicit approval before applying to hosted Supabase.
2. **Trusted queue consumer**: `engine_claim` / `engine_heartbeat` / `engine_complete` require a deployed scheduler/worker consumer before claiming unattended background execution.
3. **Authorized coding model (`coding-runtime`)**: not configured; Kado remains restricted to text planning.
4. **Remote execution sandbox**: Node/Python/shell/build execution awaits an approved isolated microVM host and budget confirmation.
5. **Cloudflare OpenNext/Wrangler packaging**: requires Linux CI (`@ast-grep/napi` / `workerd` unavailable natively on Termux Android ARM64).
