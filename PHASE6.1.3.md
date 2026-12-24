# Phase 6.1.3 — E2B Cloud Runtime Connectivity Fix

## 1. Root Cause Identified

The production error during **"Creating cloud workspace"**:

> `Failed to communicate with sandbox execution daemon.`

was caused by a **field-name mismatch** between the real E2B REST API and `src/server/cloud-runtime/e2b-adapter.ts`, compounded by missing readiness polling and missing failed-sandbox cleanup:

1. **Primary bug — `sandboxID` vs `sandboxId`**:
   - Official E2B Platform REST API (`POST /sandboxes`, `GET /sandboxes`, `GET /sandboxes/{id}`) returns **`sandboxID`** (capital `ID`), **`templateID`**, and **`clientID`**.
   - `E2BAdapter.createSandbox()` previously returned the raw response directly and accessed `info.sandboxId`, which was **`undefined`** on real E2B responses.
   - Passing `undefined` into `envdBaseUrl(sandbox.sandboxId, domain)` threw `TypeError` inside `runCommand()`, which the `catch` block masked with the generic message `"Failed to communicate with sandbox execution daemon."`.
   - The earlier Phase 6.1 mocked test masked this bug because its mock response included both `sandboxID` and `sandboxId`.
2. **Missing `envd` daemon readiness check**: Immediately after `POST /sandboxes` returned `201`, `CloudRuntimeManager.ensureWorkspace()` executed `mkdir -p` before polling `GET /health` on port `49983`.
3. **Leaked sandboxes on initialization failure**: `CloudRuntimeManager.ensureWorkspace()` did not call `adapter.killSandbox(createdSandboxId)` when post-creation initialization or readiness failed.
4. **Opaque diagnostics & transient toast errors**: `runCommand()` discarded the underlying error name/message, and `use-conversations.ts` only displayed a temporary 3-second toast on failure instead of a persistent in-chat error message.

---

## 2. Fixes Applied

- **`src/server/cloud-runtime/e2b-adapter.ts`**:
  - Added `normalizeSandboxInfo()` mapping `sandboxID ?? sandboxId`, `templateID ?? templateId`, `clientID ?? clientId`, `envdAccessToken ?? accessToken`, and `domain || config.domain`. Applied across `createSandbox()`, `listSandboxes()`, and `getSandbox()`.
  - Fail fast with a clear `E2BError` if `POST /sandboxes` returns no valid `sandboxID`.
  - Hardened `envdBaseUrl()` to reject empty/missing `sandboxID`.
  - Added `waitForReady(sandbox, timeoutMs)` polling `GET https://49983-<sandboxID>.<domain>/health` with bounded retries and immediate fail-fast on `401`/`403`.
  - Added `logE2BDiagnostic()` emitting sanitized server-side logs (`operation`, `sandboxId`, `endpoint`, `statusCode`, `category`, `errorName`, redacted `detail`). Never logs `E2B_API_KEY` or `envdAccessToken`.
  - Surfaced sanitized error name and detail in `runCommand()` instead of a generic string.
- **`src/server/cloud-runtime/cloud-runtime-manager.ts`**:
  - Calls `adapter.waitForReady(handle, 20_000)` before `fs.ensureWorkspace(handle)`.
  - Calls `adapter.killSandbox(createdSandboxId).catch(() => {})` and deletes the cached `envdToken` whenever post-creation initialization fails, preventing leaked billable sandboxes.
- **`src/components/workspace/use-conversations.ts`**:
  - Delivers a persistent assistant error message into the conversation on failure (in addition to the toast notification) so users always see the real blocker and can retry.
- **`tests/phase6.1-cloud-runtime.test.mjs`**:
  - Removed the fake `sandboxId` alias from the mock `POST /sandboxes` response so it strictly mirrors real E2B API payloads (`sandboxID` only).
  - Added regression test verifying `sandboxID` normalization, `/health` readiness retry after transient `502`, sanitized `runCommand()` diagnostics, and automatic sandbox cleanup on initialization failure.

---

## 3. Verification Status

### Verified Locally (Passing)
- `pnpm typecheck`: **passed (0 errors)**.
- `pnpm lint`: **passed (0 errors, 0 warnings)**.
- `pnpm test`: **193/193 passed** (including updated Phase 6.1 and new Phase 6.1.3 tests).
- `pnpm build`: **in progress / see final summary**.

### External Blockers — Real Cloud Smoke Test & Deploy
- **Live E2B cloud smoke test** (`echo ORIVELO_RUNTIME_OK`, `node --version`, file create/read, minimal HTTP server preview, kill sandbox): Cannot be executed from this local shell because `E2B_API_KEY` is configured only in Cloudflare Workers secrets (`hasE2B: false` locally). All local tests are strictly classified as **mocked** regression tests.
- **Deployment**: Commit & push Phase 6.1.3 to `main` so Cloudflare Workers deploys the fix and the smoke test + React to-do workflow can be executed against production.
