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

## Intelligence evaluation on 2026-12-22

In Studio, open Run & debug, enter a requirement, then choose Prepare local plan. This is read-only. The planner inspects local project metadata, import neighbors and symbols. It may inspect static HTML for a website request. Running a script remains a separate user action. Plan text, findings and project strings are untrusted. Verify proposals before making changes.

Project memory uses only predefined choices in six categories. Notes live in the workspace component, scoped by account and project. Up to 12 choices per project across 20 scopes survive workspace navigation. Forget project notes clears the selected scope. Reloading discards all these notes. No chat, file contents, shell output or arbitrary strings are accepted as notes. Existing chat history and Studio storage have separate retention controls.

Auto chat routing uses the saved conversation for identity checks and can change strategy for each new prompt. History sharing controls whether prior messages inform routing. The server selects up to 16 non-system turns from the last 48 with an 8,000-character total. Attachments share 10,000 characters, taken from their starts. The input estimate uses UTF-8 bytes divided by three and an application policy ceiling of 16,384 estimated tokens including the response. It is approximate and can reject large prompts. Provider usage, when returned, is recorded separately. Browser projects are never automatically sent to a model.

The model receives no callable tools. SSE progress is live. The server buffers model text until verification and emits the final validated answer together. This adds time before the first visible text. Known false execution phrases, invalid JSON, and invalid structured development plans fail closed. Coverage matching and syntax diagnostics are advisory. They cannot establish factual truth or prevent every misleading statement. Generated suggestions remain distinct from local runtime exit results.

Reproduce with pnpm test, pnpm typecheck, pnpm lint, pnpm build, pnpm test:browser, node tests/studio-browser.mjs and node tests/benchmark.mjs. Browser suites use local Auth fixtures and PGlite. The benchmark replaces fetch in its own Node process and never calls an external model.

### Free model review — no configuration changes

| Candidate | Coding and tool support | Usage and hosting | Commercial considerations |
| --- | --- | --- | --- |
| [GPT-OSS-20B on Groq](https://console.groq.com/docs/model/openai/gpt-oss-20b) | Groq reports 60.7% SWE-bench Verified and documents tool calls and structured output. No local quality measurement. | [Free plan table](https://console.groq.com/docs/rate-limits) lists 10 requests/min, 100/day, 8,000 tokens/min and 200,000/day. Account limits may differ. Requires server credentials, source transfer review and hard free-tier limits. | [Groq agreement §3](https://console.groq.com/docs/legal/services-agreement) allows customer application integration subject to service and model terms. [OpenAI describes Apache 2.0 weights](https://openai.com/index/introducing-gpt-oss/). Review account terms before commercial use. |
| [Qwen2.5-Coder-7B-Instruct](https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct) | Code-focused generation and repair candidate. Function call reliability unverified. | Self-hosting requires an inference server and suitable existing hardware. No hosted allowance assumed. Throughput depends on hardware. | Apache 2.0 weights allow commercial use subject to [license obligations](https://www.apache.org/licenses/LICENSE-2.0). |
| [Qwen3-8B](https://huggingface.co/Qwen/Qwen3-8B) | General reasoning and coding candidate with [documented tool calling](https://qwen.readthedocs.io/en/latest/framework/function_call.html). Needs template and parser testing. | Same self-hosting constraints. No recurring API quota for local inference. Compute and maintenance are real costs. | Same Apache 2.0 conditions. |

No candidate has been approved, enabled, downloaded or benchmarked. No suitable always-on free inference host has been verified. Keep Kado on its existing limited workloads.
