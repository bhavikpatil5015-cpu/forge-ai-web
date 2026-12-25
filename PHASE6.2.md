# Phase 6.2 — Replace Code Studio with VS Code–Style Web IDE

**Status:** Implemented (local typecheck, lint, automated tests, and production build verified)  
**Date:** 2026-12-25  
**Scope:** Completely replaced legacy Code Studio (`CodeMirror 6`) with a modular, monochrome, VS Code–style web IDE powered by Monaco Editor and xterm.js while preserving existing projects, conversations, Agent independence, E2B runtime integration, Kado provider, and Cloudflare Workers compatibility.

---

## 1. Obsolete Code Studio Removed

- Deleted `src/components/workspace/code-studio.tsx` and `src/components/workspace/source-editor.tsx`.
- Updated `src/components/workspace/layout.tsx` to render `<IdeWorkspace />` under the backward-compatible route key `"studio"` so existing links, URLs, and restored sessions continue working seamlessly.
- Updated navigation and UI labels from **Code Studio** to **IDE** / **Orivelo IDE** across:
  - `src/components/workspace/sidebar.tsx`
  - `src/lib/brand.ts`
  - `src/components/workspace/account.tsx`
  - `src/components/workspace/dev-agent-panel.tsx`
  - `src/components/workspace/settings/intelligence-section.tsx`
- Preserved the existing `forge:dev-projects:${userId}` storage key, checkpoints, cloud revisions, and database records without destructive migration.

## 2. New IDE Architecture

### Pure Helpers (`src/lib/ide/`)
- `languages.ts`: Maps file extensions and filenames to Monaco language identifiers, rich intelligence flags (`typescript`, `javascript`, `json`, `html`, `css`), and formatter support.
- `workspace-state.ts`: User- and project-scoped persistence for editor settings (`fontSize`, `tabSize`, `wordWrap`, `minimap`, `lineNumbers`, `autoSave`, `autoSaveDelayMs`, `bracketPairColorization`), open tabs, active/split files, cursor positions, and panel geometry.
- `runtime-adapter.ts`: Provider-agnostic `IdeRuntimeAdapter` interface wrapping the existing `/api/cloud-runtime` E2B backend and prepared for future Cloudflare Linux Runtime integration (`cloudflare-linux-future`) without implementing Cloudflare Containers. Never simulates command execution.

### Modular UI Components (`src/components/workspace/ide/`)
- `monaco-editor.tsx`: Dynamically loaded `@monaco-editor/react` wrapper with Orivelo monochrome dark/light themes, multi-model tab preservation (`keepCurrentModel`), TS/JS compiler options & live diagnostics feeding the Problems panel, cursor tracking, keyboard shortcuts (`Ctrl+S`, `Ctrl+Shift+P`), format action, and retryable error fallback.
- `ide-terminal.tsx`: Dynamically loaded `@xterm/xterm` + `@xterm/addon-fit` terminal connected to `e2bIdeRuntimeAdapter`, with real command execution, history navigation, `cancel_process` cancellation, honest connection/unavailable/unconfigured status reporting, and a separate **QuickJS (Local)** tab hosting the existing browser worker runner.
- `ide-explorer.tsx`: Flattened, capped tree view (400 rendered rows for mobile speed) supporting file/folder creation, rename/move, duplicate, delete file/folder, multi-file upload, single-file download, and live filtering.
- `ide-search.tsx`: Workspace-wide search & replace with case sensitivity, line/column jump, and safety-checkpointed Replace All.
- `ide-panels.tsx`: History & Diff sidebar (checkpoints, line-by-line diff, rollback with safety snapshot), Project Analysis sidebar, Problems panel (Monaco diagnostics + Cortex findings), Output panel (genuine activity events), and IDE Settings modal.
- `ide-command-palette.tsx`: Keyboard-driven Command Palette (`Ctrl+Shift+P` / `F1`) for actions and quick file opening.
- `ide-workspace.tsx`: Complete workbench shell with activity bar, resizable collapsible sidebar, multi-tab bar with unsaved dots, breadcrumbs, split editor, optional Live Preview (`SitePreview`), resizable bottom panel, status bar, fullscreen mode, and responsive mobile drawer layout.
- `src/app/ide.css`: Dedicated monochrome VS Code–style CSS imported by `src/app/globals.css`.

## 3. Dependencies Added

Approved and installed via `pnpm add`:
- `@monaco-editor/react` `4.7.0` (lazy-loads Monaco workers cleanly without bloating Cloudflare Workers bundles)
- `@xterm/xterm` `6.0.0`
- `@xterm/addon-fit` `0.11.0`

No paid APIs, new AI providers, or new runtime providers were introduced.

## 4. Real-Time Agent Sync & Unsaved-Edit Protection

- Per-file unsaved drafts are stored in a `drafts` map and published via `getSharedSandboxFilesystem(userId).setUnsavedPaths(...)` so Agent writes cannot overwrite unsaved user edits.
- External updates via `localStorage` events and `SandboxFilesystem.subscribe(...)` synchronize automatically into the IDE while preserving unsaved drafts.
- Automatic redirection from chat/Agent to the IDE remains completely disabled.

## 5. Verification

| Check | Result |
| --- | --- |
| `pnpm typecheck` (`tsc --noEmit`) | Passed (0 errors) |
| `pnpm lint` (`eslint`) | Passed after React 19 effect cleanup (0 errors, 0 warnings) |
| `pnpm test` (`node --test tests/*.test.mjs`) | Passed `212 / 212` (including new `tests/phase6.2-ide.test.mjs`) |
| `pnpm build` (`next build --webpack`) | Passed (Next.js 16.5.3 webpack, 20/20 static pages) |

### Environment / External Limitations (Unverified)
- **Live E2B terminal execution**: `E2B_API_KEY` is configured only in Cloudflare Workers; live remote shell commands inside xterm.js require testing against a deployed authenticated session.
- **Monaco CDN offline loading**: In completely offline environments without cached CDN assets, Monaco shows a graceful retryable fallback error while keeping local project storage intact.
- **Cloudflare OpenNext deploy**: Not deployed (requires explicit authorization and Linux CI for native packaging).
- **Live browser QA on deployed site**: Pending deployment and signed-in verification.
