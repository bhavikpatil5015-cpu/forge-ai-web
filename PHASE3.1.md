# Orivelo AI Phase 3.1 implementation report

23 December 2026 · Local development foundation · Partial delivery

## Architecture and audit

The application uses Next App Router, authenticated same-origin API handlers, Supabase SSR, browser state and OpenNext on Cloudflare. The audit covered the workspace, Agent, Dev Team, editor, file, authentication, realtime, records, admin and run routes, provider restrictions, database migrations, execution boundaries and tests. Three separate concepts remain important.

- Chat and Dev Team use server-side model routing and saved conversation or project records. Dev Team project briefs and Studio source trees have different identities. No automatic identity mapping was introduced.
- Development Agent already performed template generation, deterministic edits, validation and review in the browser. Its role names describe workflow stages. They do not imply independently running models. Model-generated responses have no execution authority.
- Studio already supported ZIP exchange, implicit folders, checkpoints, local drafts, cloud revision checks, scriptless preview and isolated JS. The existing local project model remains authoritative. The previous remote runtime was a capability declaration. There was no host, durable development queue or usable MCP client.

The registry adds typed user requests, validation, approval hooks and result envelopes. Studio and the Agent use shared project state and change events. Existing Agent edits still use the underlying file functions directly. Chat can receive reviewed excerpts through its draft. No automatic source upload, provider change, remote Git push, hosted migration, deployment or Cortex modification was performed.

## Trying the features

Select a Studio project in the Development Agent on an empty Agent conversation. Enter a command in the development task field. The text after a command becomes its query, or supply a JSON object. Review the project selection and payload before approving.

```text
/get_project_structure
/search_code checkout
/find_symbol Cart
/find_references Cart
/get_dependencies src/Cart.tsx
/analyze_change_impact src/Cart.tsx
/get_relevant_context {"query":"Cart tax calculation","budget":900}
/list_files
/create_file {"path":"src/check.ts","content":"const total:number=42;console.log(total)"}
/patch_file {"path":"src/check.ts","before":"42","content":"43"}
/runtime_status
/run_script {"path":"src/check.ts"}
/git_init
/git_status
/git_commit Initial local version
/git_log
/research npm react@19.0.0
/mcp_list
/cloud_task list
```

Only use the draft button after checking snippets for sensitive data. Sending the draft shares its text through existing chat history and provider settings. Keep credentials outside Studio projects. Pattern filtering cannot prove that arbitrary free text is safe.

## CodeGraph and benchmark

The browser Worker lazily loads Tree-sitter WASM for JavaScript, JSX, TypeScript, TSX, Python, CSS, HTML and JSON. Markdown uses Lezer. SQL table and Prisma model detection is lexical. The index captures declarations, references, imports, exports, call sites, JSX render sites, relative file links, common configuration, entry point and API path conventions. It ranks with exact symbols, BM25, path matches, subsequence matching and dependency expansion. Context contains up to eight deduplicated excerpts with a UTF-8 byte budget. There are no embeddings.

Studio debounces indexing after opening or changing a project. Each request hashes eligible files and reuses matching path and digest records from IndexedDB. Deletions drop records. Moves and renames replace paths. Graph traversal uses the current path set. Cancellation terminates the Worker. Cache failure allows memory-only queries. Use /refresh_index to rebuild. The Worker is disposable, so cold parser startup can recur. File transfer and hashing still scale with total project size. Marks are capped at 3,000 per file. Dynamic imports, aliases, re-exports, overloads, method dispatch and framework conventions can produce missing or ambiguous links. This is a static approximation.

Run `pnpm benchmark:engine` from the repository. One Android ARM64 Node 26 run used 80 generated TypeScript modules, one edit, 80 exact-name queries and five fresh QuickJS evaluations.

| Measurement | Observed |
| --- | ---: |
| Cold indexing | 389.0 ms |
| One-file update | 46.7 ms |
| Records reused | 79/80 |
| Top result was defining file | 80/80 |
| Serialized context for feature20 | 569 bytes |
| Estimated tokens at 3 bytes each | 190 |
| JS heap change during indexing | 3,101,728 bytes |
| Expected execution result | 5/5 |

These single-run figures exclude browser transfer, IndexedDB, native WASM allocation and actual model tokenization. They establish a synthetic baseline only.

## Research and MCP

The authenticated technical route supports npm latest and exact three-part versions, peer and engine requirements, and a curated set of React, Next, MDN, Python and Workers guides. It ranks chunks, returns URLs, refuses redirects, limits size and time and caches successful fetches. The ten-request per minute limit and cache are isolate-local. No-result responses can also indicate unavailable sources. Existing chat search and approved browser retrieval remain available under existing configuration. Broad issue, migration and example discovery still depends on that configuration. External text stays untrusted and is never dispatched as a command.

MCP requires server configuration of ORIVELO_MCP_URL, ORIVELO_MCP_OWNER, ORIVELO_MCP_TOOLS (comma separated) and optionally ORIVELO_MCP_TOKEN. Use a reviewed public HTTPS endpoint and narrowly scoped credentials. Only stateless JSON responses over HTTP, protocol 2025-06-18, are supported. Each request reinitializes and checks capabilities. Discovery is limited to the first page. Calls require the configured owner, allowlist, approval and matching input schema. Reference and regex schemas are rejected. No stdio, persistent sessions, SSE transport or continuous health monitor. Tests used mocked responses. No external MCP service was provisioned.

## Runtime and filesystem

QuickJS evaluates synchronous JS and Sucrase-transpiled standalone TS in a disposable Worker. TypeScript support strips types without type checking. Existing limits include a 16 MiB guest heap, 256 KiB stack, 1.5 second evaluation deadline, five second Worker watchdog and 64 KiB output cap. Worker startup and transpiler allocations are outside the guest quota. Scripts receive no host filesystem, network, environment, package loader or shell. Interpreter statuses 0 and 1 represent completion and exceptions. Streaming logs, Stop and bounded review of standalone JS tests use Studio tasks. Session IDs group local activity and do not persist a VM. The latest task and logs remain browser-local. Browser support checks cannot guarantee WASM initialization.

The isolated adapter contract and unavailable operations describe what still needs a host. There is no Node project runtime, Python interpreter, package installer, shell, framework build or managed server. No remote session reconnect, network enforcement, OS process control or remote output streaming was tested. An isolated microVM host with per-owner project workspaces, short leases, no inherited secrets, resource and egress controls, process cleanup and auditing is required before enabling those operations. The existing static preview is separate. No new paid infrastructure was selected.

The registry reuses real file edits, version timestamps, before-content checks and checkpoints. Paths create implicit directories. Empty folders have no independent representation. Local persistence uses one storage write and stale-state detection. Cross-tab comparisons are optimistic and do not provide database transaction isolation. Browser storage is accessible to someone using the same profile. Git uses isomorphic-git and LightningFS with per-user project keys. It writes real local commits from eligible text files, supports status, diff, log, branch creation and listing, and restores a commit as working files with a safety checkpoint. No branch checkout, merge or remote operations. Git history is independent of local checkpoints and can outlive local project deletion.

## Database and task lifecycle

The existing Studio RPC preserves file versions, revision conflicts, quotas and manual cloud push and restore. Review the new migration after earlier migrations. The engine_jobs table uses an owner and project foreign key, RLS read policy and restricted security-definer functions. Jobs capture the last pushed version. Optional metadata includes the local session identifier, latest execution summary and recent reference URLs. This does not continuously synchronize all local history. Limits include 100 jobs per owner, 16 KiB metadata per job and 8 MB aggregate checkpoint text. Cloud operations require the existing authenticated client.

Use /cloud_task enqueue or request for a job requiring approval. Use a stable UUID for retry and an optional parent UUID in args. List jobs to inspect events. Transition requests use query approve, pause, resume, cancel or purge and args.id. Restore copies a completed checkpoint into the local workspace after approval. A trusted scheduler must invoke public.engine_tick() periodically under the restricted service role. The optional supabase/optional/engine-consumer.sql registers a named pg_cron consumer after the extension is enabled. No scheduler was activated. The database handles one snapshot at a time, checks dependencies and revision, records events and retries internal exceptions up to three times. A crashed transaction rolls back. Running and completion occur in one transaction, so observers see committed events together. Queue changes emit owner-scoped operations invalidations through the existing workspace_signals Realtime channel. Use /cloud_task list for the structured event log. There is no continuous per-job log viewer or general-purpose job executor. Local task events stream only while the app is open.

## Files

- New engine files under src/lib/engine include graph.ts, client.ts, index.worker.ts, registry.ts, runtime.ts and git.ts.
- New services and storage include src/server/technical.ts, src/app/api/technical/route.ts and supabase/migrations/20261223000000_engine.sql.
- Changed workspace components include chat-workspace.tsx, code-studio.tsx, dev-agent-panel.tsx and studio-task.tsx.
- Changed library modules include dev-agent.ts, dev-workspace.ts, quick.worker.ts, runtime-manager.ts, studio-cloud.ts, studio-task.ts, tools.ts and router.ts.
- Removed src/lib/math.ts, calculator routing, special provider bypass and arithmetic warnings from server/agent.ts, server/verification.ts and app/api/run/route.ts. General response verification, code checks and ordinary model reasoning remain.
- Tooling includes scripts/parsers.mjs, package.json, pnpm-lock.yaml, next.config.ts, eslint.config.mjs, .gitignore and .github/workflows/ci.yml. Generated WASM files are ignored and copied before dev, test and build.
- Tests include engine.test.mjs, engine-benchmark.mjs, database.test.mjs and studio-browser.mjs. The former math-orchestrator.test.mjs became orchestrator.test.mjs with its unrelated retry and research tests preserved.

## Validation and readiness

- pnpm typecheck, pnpm lint and pnpm build passed locally. Webpack warned about persistent cache snapshots. Next warned about metadataBase in the local fixture.
- pnpm test exercised real QuickJS, timeout and output bounds, code extraction, incremental reuse, retrieval, file conflicts, auth and cloud regressions, PGlite RLS and queue recovery, mocked registry and MCP requests, and IndexedDB Git. No package installation tests ran because no project installer exists.
- node tests/studio-browser.mjs and pnpm test:browser passed at 390, 768 and 1440 pixels with production Next, fixture Auth and local PostgreSQL. The desktop Studio run also exercised Agent search, creating a TS script, execution, Git init, commit, history and JS cancellation.
- No live provider calls, external tool invocations, privileged infrastructure changes or writes to production data were used to establish test results.

**Phase 3.2 remains gated.** The browser foundation can be used for bounded inspection and reviewed operations. Before unattended development, validate actual isolated hosting and quotas, configure and test a trusted queue consumer and hosted RLS, complete live session recovery, strengthen symbol resolution and source coverage, and test wider project and device workloads. Existing local storage, manual sync and one-shot browser tasks cannot guarantee durable execution. No competitive comparison is inferred.

### Final Cloudflare check

The final suite passed 94 automated tests with zero failures. Both Chromium suites passed again after the server bundling change. Native Android lacked OpenNext's AST binding and Wrangler workerd support. A clean temporary source copy used placeholder public settings and a standalone Next production build. OpenNext 1.21.2 bundled that build in Ubuntu ARM64 with Node 24. Wrangler 4.176.0 completed a dry run with 119 assets, 9,439.26 KiB total and 2,034.89 KiB gzipped. Both ASSETS and ORIVELO_BROWSER bindings were recognized. The TSX grammar was present. The final build excluded browser parser implementation from server compilation and eliminated the two earlier direct-eval warnings. Client manifest paths still mention the parser. OpenNext warns that Node middleware support is experimental. A dry run does not verify live bindings, hosted authentication or a deployed Worker.
