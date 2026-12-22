# Code Studio and local execution

Open Code Studio, create a project or choose Import ZIP, then select a file. The editor loads CodeMirror on demand. Use Find / Replace, tab indentation, gutter folding, file tabs, project search and Diff & Checkpoints. Move accepts a relative path and creates implicit folders. Local saves compare the previous browser snapshot. A stale tab or storage error blocks the save. Export the current draft before reloading. Browser storage is scoped by account key and is accessible to people with access to the same browser profile. Avoid storing credentials.

## Runtime boundary

Run & debug evaluates a single synchronous .js script inside a fresh QuickJS WASM instance in a disposable browser worker. Only stdout, stderr, console methods and a stdin string are supplied. No shell, package manager, host filesystem, fetch, cookies, Node globals, timers or module loader. The 0 and 1 results mean normal evaluation and an uncaught exception respectively. They are interpreter statuses, not OS process exit codes. Promises and asynchronous test suites are unsupported. Stop terminates the worker. Limits include 16 MiB guest heap, 256 KiB stack, 1.5 second interpreter deadline, 5 second worker watchdog, 64 KiB output and 500 writes. Browser and WASM overhead is outside the guest heap limit. No server execution endpoint was added.

Review ranks files from the requirement, lists imports and scripts and runs up to five standalone test.js or spec.js files in sequence. Scripts must throw on failure. Manifest commands are display-only. The Agent view shares the latest local task, its ID, events, heartbeat and script checkpoint. A Web Lock prevents concurrent runs in cooperating tabs. A stopped or interrupted task can resume on the same revision for up to three attempts. Re-enter stdin when necessary. Closing the browser stops work. There is no durable remote queue. The only suggested edits are narrow deterministic corrections for JSON trailing commas and a specific console spelling error. Applying one requires review and creates a safety snapshot. No autonomous LLM writes.

Preview rebuilds allowlisted HTML and CSS in a scriptless sandbox with a deny-by-default CSP. Project JS runs separately in QuickJS with a minimal getElementById and textContent bridge. No framework, DOM events, external resources, navigation or preview server. Console output and task logs contain user-controlled text. Never interpret them as instructions.

## Storage and import

Import supports store and raw deflate ZIP, UTF-8 text, 2 MiB input, 1.5 MiB expanded, 256 KiB per file, 120 entries, 16 path components and a maximum ratio of 150. Unsupported archives, links, executable modes, binary types and sensitive paths are rejected. No extraction to the host.

The migration in supabase/migrations/20261222010000_studio.sql is for review only. Cloud buttons require the migration and existing authenticated Supabase configuration. Push sends changed files and deletions using SHA-256 fingerprints and an expected revision. Restore downloads owned projects and preserves differing local versions as separate copies. Cloud deletion is separate from local deletion. The database retains the preceding content of each updated file. Local checkpoints and task logs stay local. Owner-only reads and a fixed-search-path RPC enforce identity and serialize writes. Quotas include 20 projects, 10 MB aggregate JSON, 4 MB per project, 2 MB per patch and 30 successful writes per minute per user. No automatic upload or destructive merge.

## Infrastructure review on 2026-12-22

- [E2B Hobby](https://e2b.dev/pricing) advertises one-time $100 credit, usage charges, 10 concurrent sandboxes, one-hour sessions and up to 8 vCPU and 8 GiB. [Network access](https://e2b.dev/docs/sandbox/internet-access) needs explicit denial. The [terms](https://e2b.dev/terms) restrict onward access. No confirmed authorization for this hosted use or recurring free capacity.
- [WebContainers](https://webcontainers.io/enterprise) requires commercial licensing for for-profit production. No license was obtained.
- [Qwen3 Coder](https://openrouter.ai/qwen/qwen3-coder:free) advertises tools and a 1,048,576-token window. [Free routing limits](https://openrouter.ai/docs/api/reference/limits) apply. [Gemini](https://ai.google.dev/gemini-api/docs/pricing) free processing raises source confidentiality concerns. Neither service was authorized or called. Coding accuracy and effective provider quotas remain unverified. Kado stays limited to its existing permitted use.

## Local checks

Use pnpm typecheck, pnpm lint, pnpm test, pnpm build, then node tests/studio-browser.mjs and pnpm test:browser sequentially. The Chromium fixtures use a local Auth stub and PGlite. No production credentials, migrations or remote execution are required for those checks.
