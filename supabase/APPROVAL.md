# Hosted change proposal for Orivelo AI Web

**Status — pending separate approval.** The sole target is `forge-ai-web` with reference `xmcbdyslpsnjkkqphpvx`. The proposal does not create a Supabase project, enable billing or change another application.

## 1. Database, Storage and Realtime

The proposed [initial migration](migrations/20261221162439_forge_web.sql) is a single transaction for an independent project. Before applying it, confirm the target and inspect existing objects and migration history for collisions. Stop if names conflict. Do not reset the database, drop unrelated objects or overwrite existing policies.

| Area | Objects and effect |
| --- | --- |
| Identity | `profiles` and `preferences` store the display name, appearance, instructions, language, context consent, import marker and workspace revision. |
| Conversations | `conversations` and `messages` store mode, title, message order and content. Composite ownership keys keep references within the same account. |
| Files | `attachments` stores private file metadata. Create the nonpublic `forge-private` bucket with a 65,536-byte limit and text/plain content. A Storage SELECT policy allows only the authenticated owner's UUID path. Mutations use the Edge Function. |
| Execution | `agent_tasks`, `agent_execution_events` and `agent_assignments` record run status, step results and task assignments. |
| Projects | `dev_team_projects`, `research_projects` and `automation_workflows` store user-owned briefs, notes, experiments, results and workflow steps. |
| Metering | `usage_records` and `usage_limits` store usage and server-controlled defaults. Initial limits are 30 AI runs per rolling day, two concurrent operations, 30 uploads per rolling day and ten combined starts per minute per user. |
| Realtime | `workspace_signals` stores per-user change counters. Triggers update counters for workspace saves, progress, projects and files. Add only this table to the existing `supabase_realtime` publication. If the publication is absent, activation requires separate review. |

Enable RLS on all 14 new public tables. Deny anonymous table access. Signed-in users can read their own rows except global limits. Project inserts and deletes require ownership. Users can erase their own execution report content. Direct client writes to usage counters, task status and conversation snapshot tables remain revoked.

The migration adds the non-exposed `forge_private` schema and scoped helpers. The public save wrapper takes its owner from the authenticated request internally. The read function runs under the caller's RLS. Server-only functions handle internal snapshots, reservations, usage statistics and a narrowly scoped recent-session check. Keep `forge_private` out of the Data API exposed schema list.

A confirmed account deletion removes the user's stored objects and Auth user, cascading to owned rows. Deploying the migration itself does not import browser data or delete existing users.

## 2. Edge Function

Deploy [forge-private](functions/forge-private/index.ts) and its [shared validator](functions/_shared/text.ts) only to the named web project. The function uses the Supabase runtime environment. Never supply a service key to the browser.

Gateway JWT parsing is disabled **for this function only** to support asymmetric signing keys. The handler explicitly requires a bearer token and verifies it with Supabase Auth before creating a privileged client. It requires a confirmed email account. File paths are generated from that validated account. Account deletion also requires the exact confirmation phrase and an active session created within five minutes. No public file URLs, arbitrary paths or general database commands are supported.

Before deployment, review the function and its authorization checks together. File operations and account removal span multiple services and are not a single database transaction. A failed operation can require cleanup or a fresh login.

## 3. Authentication dashboard

Retain email registration, password login and email confirmation. No social login setup. Keep the current hosted Site URL unless separately approved. For the local development origin, allow these exact callback URLs if missing.

- `http://localhost:3000/auth/callback`
- `http://localhost:3000/auth/callback?recovery=1`

Keep the normal Supabase confirmation and recovery links that honor the requested redirect. Add production callbacks only when the production web origin is known and approved. Custom SMTP remains pending. No changes to SMTP credentials, confirmation requirements or email limits are proposed.

## Separate verification phase

Live access, migration execution, Auth delivery, session refresh, account isolation, file operations, Realtime delivery, automated checks and the production build remain unverified in this phase.
