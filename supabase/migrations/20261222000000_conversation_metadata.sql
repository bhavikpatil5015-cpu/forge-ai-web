-- Optional additive migration for Phase 3B conversation metadata (pinned, project).
-- NOT applied to hosted Supabase. Requires separate approval before running.
-- Depends on 20261221162439_forge_web.sql.

begin;

alter table public.conversations
  add column if not exists pinned boolean not null default false,
  add column if not exists project text check (project is null or char_length(project) <= 80);

create index if not exists conversation_pinned_recent
  on public.conversations(user_id, pinned desc, updated_at desc);

-- Existing row-level security policies on public.conversations already isolate
-- all reads/writes to auth.uid() = user_id. No policy weakening is performed.

commit;
