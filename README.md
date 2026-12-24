# Orivelo AI Web

![Next.js](https://img.shields.io/badge/Next.js-16.5-black?logo=next.js)
![React](https://img.shields.io/badge/React-19.3-149eca?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript)
![Supabase](https://img.shields.io/badge/Supabase-Auth%20%26%20Postgres-3ecf8e?logo=supabase)
![Cloudflare Workers](https://img.shields.io/badge/OpenNext-Cloudflare%20Workers-f38020?logo=cloudflare)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)

**Live App:** https://orivelo-ai-web.forgeai08.workers.dev/

Independent Next.js web application for the **Orivelo AI** platform, backed by Supabase (`forge-ai-web` / `xmcbdyslpsnjkkqphpvx`) and configured for Cloudflare Workers deployment via OpenNext. It provides email/password authentication, PostgreSQL persistence, a private attachment bucket, multi-agent Dev Team workflows, and authenticated Realtime sync.

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4
- **Backend & Auth**: Supabase SSR, PostgreSQL, Supabase Storage, Edge Functions, Realtime
- **Deployment**: OpenNext (`@opennextjs/cloudflare`) & Wrangler (Cloudflare Workers)
- **Testing**: Node test runner (`node --test`), PGlite, Playwright Core

## Quick Start

```bash
# Install dependencies
pnpm install

# Configure environment
cp .env.example .env.local

# Run development server
pnpm dev

# Run typecheck, lint, and tests
pnpm typecheck
pnpm lint
pnpm test
```

## Deployment (Cloudflare Workers)

```bash
pnpm preview   # Build and preview with OpenNext Cloudflare
pnpm deploy    # Build and deploy to Cloudflare Workers
```

## Local configuration

Keep the real values in Git-ignored `.env.local`. Use [.env.example](.env.example) as a reference. Preserve unrelated variables. Only the project URL and publishable key use the `NEXT_PUBLIC_` prefix. Restart Next.js after changing environment variables. Public variables are embedded at build time.

Use `http://localhost:3000` consistently in this setup. The origin of a state-changing request must match `APP_ORIGIN`. Production requires an HTTPS origin without a trailing slash. Update the Auth redirect allowlist separately before using a new origin.

After hosted setup and permission to start the service, use the existing pnpm installation and `pnpm dev`. The production commands are `pnpm build` and `pnpm start`.

## Kado Managed Free inference (Phase 4)

Create a Managed Free API key for Orivelo AI Web at [Kado](https://kado.so/dashboard/keys).
Set these **runtime secrets** on the `orivelo-ai-web` Cloudflare Worker (or in
the Git-ignored local environment for development):

- `KADO_API_KEY`: the Managed Free key, not a BYOK key.
- `SUPABASE_SECRET_KEY`: secret key from the **web** Supabase project, required
  by the existing server-side usage reservation and metering code.

Never prefix these keys with `NEXT_PUBLIC_`, print them, or commit them to Git.
Keep the existing Supabase public configuration and APP_ORIGIN. The endpoint
and model are fixed to Kado's official chat-completions API and `kado`.
Do not configure a paid provider or retry using another provider if Kado fails.

Each inference request includes a stable pseudonymous hash of the verified
Supabase user UUID. Raw account identifiers, emails and client IP addresses
are not explicitly sent as metadata. Prompts, enabled context, and attached
document excerpts are processed by the provider; avoid sensitive information.
Preserve sponsored-offer disclosures. See [Kado API docs](https://kado.so/docs)
and its [workload guidance](https://kado.so/docs/what-not-to-use-it-for).

Assistant supports streamed conversation; Agent supports one bounded,
interactive text-only planning/answer turn. Built-in web search stays disabled
until tool/citation support is implemented. Heavy Dev Team and automation
execution are disabled when Kado is selected. No external tools or code are
executed. Existing database quotas and cancellation remain in effect; free
access is subject to the provider's user and workspace limits.

The local and hosted database migrations are unrelated to these code changes.
Do not reapply previously hosted migrations. Actual Kado connectivity still
requires a valid key and an authenticated smoke check.

## Web project only

- [Supabase configuration](supabase/config.toml) names the web remote and records the intended local Auth settings. The CLI's local project reference is ignored by Git. No login or remote link is performed by loading this file.
- [Codex MCP configuration](.codex/config.toml) scopes the server URL to the web reference. MCP authorization and CLI authorization are separate. Never commit personal access tokens, account passwords, database passwords or privileged keys.
- [Hosted proposal](supabase/APPROVAL.md) covers the pending migration, Edge Function and dashboard settings. Configuration files do not imply remote deployment. Do not push the local configuration wholesale to a hosted project.

## Application behavior

- `/` is public. `/auth` handles registration, email sign-in and recovery. Open the verification or recovery link in the browser that started the flow so the PKCE verifier is present.
- `/workspace` requires a verified email. Supabase SSR manages HttpOnly session cookies. The Realtime client uses a short-lived user access token kept in memory. Session refresh credentials stay in HttpOnly cookies.
- A workspace save uses an expected revision. Concurrent edits are replayed against the latest cloud snapshot. Profile changes, conversations, preferences and assignments share a revision. Legacy browser data is imported only through Settings with confirmation. The existing local copy remains intact. Unsaved edits, drafts and unsubmitted files are temporary.
- Private uploads accept up to three UTF-8 TXT, MD or CSV files per message, each at most 64 KiB. The server validates names and content. Settings provides previews, downloads and deletion. Only a bounded excerpt of each attached file goes to an approved AI runtime.
- Settings contains data export, import and history controls. Profile includes sign-out and permanent account deletion. Deletion requires a recent authenticated session and explicit confirmation. Export first. Cloud account deletion does not erase an old local workspace.
- The Next.js app needs no secret key for ordinary signed-in workspace access. File mutations and permanent account deletion use the separately deployed web Edge Function. Its elevated client uses the project runtime's server-only environment.
- `/admin` requires an explicit server-side user UUID allowlist. Administration and inference metering require server-only `SUPABASE_SECRET_KEY`. Runtime configuration remains server-only and disabled without an approved endpoint. No agent executes code or performs external actions. Agent, Dev Team and approved workflow runs generate text only.

No hosted settings, schema changes or verification are implied by this local source.
