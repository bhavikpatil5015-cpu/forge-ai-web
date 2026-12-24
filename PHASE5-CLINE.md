# Orivelo AI — Phase 5: Cline SDK Compatibility Audit, Runtime Adapter & Integrations

24 December 2026 · Runtime compatibility verified · Settings Integrations implemented · Node 22+ `@cline/core` host deferred

## 1. Official Package Compatibility Audit (Verified via `pnpm view`)

All five official Cline SDK packages were inspected directly from npm prior to installation:

| Package | Version | License | Engines | Unpacked Size | Cloudflare Workers Free Compatibility |
| --- | --- | --- | --- | ---: | --- |
| `@cline/sdk` | `0.2.3` | `Apache-2.0` | `node >= 22` | — | **Incompatible** (alias for `@cline/core`, Node host tools & FS) |
| `@cline/core` | `0.2.3` | `Apache-2.0` | `node >= 22` | — | **Incompatible** (requires full Node.js 22+ runtime, FS, subprocesses) |
| `@cline/agents` | `0.2.3` | `Apache-2.0` | `node >= 22` | `211 KB` | **Blocked by dependency** (`@cline/llms`) |
| `@cline/llms` | `0.2.3` | `Apache-2.0` | `node >= 22` | **`14.56 MB`** | **Unsafe for Workers Free** (pulls `@aws-sdk/credential-providers`, Bedrock, Vertex, SAP, Ollama, Anthropic, OpenAI, Google, Mistral — exceeds 3 MiB compressed Worker limit) |
| `@cline/shared` | `0.2.3` | `Apache-2.0` | `node >= 22` | `1.03 MB` | Standalone only; pulls `aws4fetch` & `jsonrepair` |

**Engineering Decision:** Per the strict Cloudflare Workers Free bundle budget and security requirements, `@cline/llms` / `@cline/core` were **not** bundled into the Worker or browser. Instead, Orivelo implements a clean, zero-bloat, `@cline/agents@0.2.3`-compatible adapter (`src/lib/engine/cline-adapter.ts`) that plugs cleanly into an isolated Node 22+ host once approved and provisioned.

## 2. Implemented Architecture

1. **Unified Runtime Adapter (`src/lib/engine/cline-adapter.ts`)**
   - Strictly enforces **one active orchestration engine per task** via `selectActiveAgentEngine()` (prevents nested loops and duplicate model calls).
   - Honest availability reporting: when Cline is enabled on Workers without an attached Node 22+ runtime, reports `status: "unavailable"` and explicitly falls back to Orivelo's native Agent engine.
   - `ToolLoopGuard`: prevents duplicate tool calls and enforces bounded iteration limits (`maxIterations = 8`, capped at `20`).
   - `createOriveloToolRegistry()`: typed, validated, bounded Cline-compatible registry wrapping existing Orivelo tools (`read_file`, `create_file`, `patch_file`, `search_code`, `get_relevant_context`, `detect_cycles`, `git_status`, `run_script`) with path traversal and sensitive-file checks. Unrestricted shell, Python, and host Node.js remain excluded.
   - Attribution: API event/tool patterns reference Cline SDK (`https://github.com/cline/cline`, `Apache-2.0`).

2. **Safe Server Integration Status Endpoint (`src/app/api/integrations/route.ts`)**
   - `Cache-Control: no-store`, **zero secrets exposed**.
   - Reports real Cline target version, license, bundle status, fallback engine, and registered tools.
   - Reports real OpenRouter server key status (`configured-server` vs `missing`), free-only flag, and optional live `?check=1` reachability/latency test against OpenRouter's public `/api/v1/models` endpoint.

3. **Settings → Integrations (`src/components/workspace/settings/integrations-section.tsx`)**
   - Added single **Integrations** category inside Settings (no standalone Cline sidebar page, zero sidebar clutter).
   - **Card A — Cline**: enable/disable toggle (persisted per user in `localStorage`), honest runtime status, target SDK version (`0.2.3`, `Apache-2.0`), **Test** action, and collapsed-by-default **Advanced configuration** disclosure.
   - **Card B — OpenRouter**: connection pill, masked server-key status (never exposes keys), **Test** action (real reachability + latency + free model count), free-only policy status, and collapsed-by-default **Advanced configuration** disclosure noting that Cline shares the authorized server OpenRouter key.

## 3. Remaining Limitations & Blockers
- **Full `@cline/agents` / `@cline/core` execution**: requires an isolated Node.js 22+ runtime host outside Cloudflare Workers Free (or an upstream slim `@cline/agents` release without the 14.56 MB `@cline/llms` dependency).
- **Live OpenRouter inference**: requires `OPENROUTER_API_KEY` set in Cloudflare/server secrets.
- **Pending hosted DB migrations & deployment**: unchanged and preserved in [PHASE4.md](PHASE4.md).

## 4. Verification Status
- `pnpm typecheck`: passed (0 errors)
- `pnpm lint`: passed (0 errors, **0 warnings**)
- `pnpm test`: **127 / 127** passed (including `tests/phase5-cline.test.mjs`)
- `pnpm build` (`next build --webpack`): passed (`19/19` static pages, including dynamic `/api/integrations`, **0 warnings**)
- `node tests/studio-browser.mjs` & `pnpm test:browser`: passed at `390`, `768`, and `1440` px (auth, isolation, two-tab SQL sync, navigation, click, scroll, JPEGs)
