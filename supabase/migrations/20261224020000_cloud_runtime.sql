-- Orivelo AI Phase 6.1 / 6.1.1 — E2B Cloud Linux Runtime Persistence (Hardened Additive Migration)
--
-- Purely additive, versioned, RLS-protected schema supporting:
-- 1. Persistent sandbox lifecycle & atomic ownership coordination (`cloud_sandboxes`)
-- 2. Daily/monthly compute usage ledger & serialized budget protection (`cloud_usage_ledger`)
-- 3. Durable project recovery checkpoints (`cloud_checkpoints`)
-- 4. Conversation-linked chat artifacts (`cloud_artifacts`)
-- 5. Redacted security & operation audit trail (`cloud_audit_log`)
--
-- Security hardening (Phase 6.1.1):
-- - Privileged state-mutating and budget RPCs are REVOKEd from `public, anon, authenticated`
--   and granted ONLY to `service_role` (called strictly from authenticated server routes).
-- - Hard SQL ceilings enforce trusted limits even if a caller passes larger bounds.
-- - `sandbox_id`, `domain`, and `preview_url` are validated against strict E2B patterns.
-- - Per-user `pg_advisory_xact_lock` serializes concurrent usage accounting.
-- - Stale `provisioning`/`initializing`/`restoring` reservations (> 5m idle) and
--   expired rows are automatically transitioned to `expired` before counting slots.
--
-- Reversible rollback:
--   drop function if exists public.cloud_usage_check_and_record(uuid, text, text, int, text, int, int, text);
--   drop function if exists public.cloud_sandbox_transition(uuid, text, text, text, text, int, text, int, timestamptz, timestamptz, jsonb, text, text);
--   drop function if exists public.cloud_sandbox_acquire(uuid, text, text, int, int);
--   drop table if exists public.cloud_artifacts;
--   drop table if exists public.cloud_audit_log;
--   drop table if exists public.cloud_checkpoints;
--   drop table if exists public.cloud_usage_ledger;
--   drop table if exists public.cloud_sandboxes;

create table if not exists public.cloud_sandboxes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null check (length(project_id) between 1 and 100),
  sandbox_id text check (sandbox_id is null or sandbox_id ~ '^[a-zA-Z0-9_-]{4,120}$'),
  template_id text not null default 'base' check (length(template_id) between 1 and 80),
  state text not null default 'idle' check (
    state in (
      'idle',
      'provisioning',
      'initializing',
      'restoring',
      'ready',
      'executing',
      'preview_running',
      'saving',
      'disconnected',
      'expired',
      'failed',
      'terminated'
    )
  ),
  domain text check (domain is null or domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*\.e2b\.(app|dev)$'),
  workspace_root text not null default '/home/user/workspace',
  preview_port integer check (preview_port is null or (preview_port between 1024 and 65535)),
  preview_url text check (preview_url is null or preview_url ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.e2b\.(app|dev)(/.*)?$'),
  preview_pid integer,
  started_at timestamptz,
  expires_at timestamptz,
  last_activity_at timestamptz not null default now(),
  last_saved_at timestamptz,
  last_checkpoint_id text,
  capabilities jsonb not null default '{}'::jsonb,
  estimated_compute_seconds integer not null default 0 check (estimated_compute_seconds >= 0),
  revision bigint not null default 1 check (revision >= 1),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, project_id)
);

create index if not exists cloud_sandboxes_active_state_idx
  on public.cloud_sandboxes (state, last_activity_at)
  where state in ('provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving');

create index if not exists cloud_sandboxes_user_active_idx
  on public.cloud_sandboxes (user_id, state);

create table if not exists public.cloud_usage_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null check (length(project_id) between 1 and 100),
  sandbox_id text,
  compute_seconds integer not null default 0 check (compute_seconds >= 0),
  source text not null default 'estimated' check (source in ('provider', 'estimated')),
  operation text not null check (length(operation) between 1 and 64),
  recorded_at timestamptz not null default now()
);

create index if not exists cloud_usage_ledger_user_time_idx
  on public.cloud_usage_ledger (user_id, recorded_at desc);

create table if not exists public.cloud_checkpoints (
  id text primary key check (length(id) between 1 and 120),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null check (length(project_id) between 1 and 100),
  label text not null check (length(label) between 1 and 120),
  revision bigint not null default 1 check (revision >= 1),
  file_count integer not null default 0 check (file_count between 0 and 1000),
  total_bytes integer not null default 0 check (total_bytes between 0 and 20971520),
  manifest jsonb not null default '{}'::jsonb,
  snapshot jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists cloud_checkpoints_user_project_idx
  on public.cloud_checkpoints (user_id, project_id, created_at desc);

create table if not exists public.cloud_artifacts (
  id text primary key check (length(id) between 1 and 120),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id text not null check (length(conversation_id) between 1 and 128),
  message_id text check (message_id is null or length(message_id) between 1 and 128),
  project_id text not null check (length(project_id) between 1 and 100),
  sandbox_id text check (sandbox_id is null or sandbox_id ~ '^[a-zA-Z0-9_-]{4,120}$'),
  kind text not null check (kind in ('preview', 'files', 'terminal', 'build', 'tests')),
  title text not null check (length(title) between 1 and 160),
  status text not null default 'ready' check (status in ('running', 'ready', 'stopped', 'expired', 'failed')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cloud_artifacts_user_conv_idx
  on public.cloud_artifacts (user_id, conversation_id, created_at desc);

create table if not exists public.cloud_audit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text,
  sandbox_id text,
  operation_id text,
  tool text not null check (length(tool) between 1 and 64),
  ok boolean not null default false,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  error_category text,
  created_at timestamptz not null default now()
);

create index if not exists cloud_audit_log_user_time_idx
  on public.cloud_audit_log (user_id, created_at desc);

-- Enable Row Level Security across all tables
alter table public.cloud_sandboxes enable row level security;
alter table public.cloud_usage_ledger enable row level security;
alter table public.cloud_checkpoints enable row level security;
alter table public.cloud_artifacts enable row level security;
alter table public.cloud_audit_log enable row level security;

revoke all on public.cloud_sandboxes from public, anon;
revoke all on public.cloud_usage_ledger from public, anon;
revoke all on public.cloud_checkpoints from public, anon;
revoke all on public.cloud_artifacts from public, anon;
revoke all on public.cloud_audit_log from public, anon;

grant select on public.cloud_sandboxes to authenticated;
grant select on public.cloud_usage_ledger to authenticated;
grant select, insert, delete on public.cloud_checkpoints to authenticated;
grant select, insert, update, delete on public.cloud_artifacts to authenticated;
grant select, insert on public.cloud_audit_log to authenticated;

grant all on public.cloud_sandboxes to service_role;
grant all on public.cloud_usage_ledger to service_role;
grant all on public.cloud_checkpoints to service_role;
grant all on public.cloud_artifacts to service_role;
grant all on public.cloud_audit_log to service_role;

drop policy if exists cloud_sandboxes_owner_select on public.cloud_sandboxes;
create policy cloud_sandboxes_owner_select
  on public.cloud_sandboxes for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists cloud_usage_ledger_owner_select on public.cloud_usage_ledger;
create policy cloud_usage_ledger_owner_select
  on public.cloud_usage_ledger for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists cloud_checkpoints_owner_all on public.cloud_checkpoints;
create policy cloud_checkpoints_owner_all
  on public.cloud_checkpoints for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists cloud_artifacts_owner_all on public.cloud_artifacts;
create policy cloud_artifacts_owner_all
  on public.cloud_artifacts for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists cloud_audit_log_owner_select on public.cloud_audit_log;
create policy cloud_audit_log_owner_select
  on public.cloud_audit_log for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists cloud_audit_log_owner_insert on public.cloud_audit_log;
create policy cloud_audit_log_owner_insert
  on public.cloud_audit_log for insert to authenticated
  with check (auth.uid() = user_id);

-- Drop legacy Phase 6.1 authenticated-executable signatures if present.
drop function if exists public.cloud_sandbox_acquire(text, text, int, int);
drop function if exists public.cloud_sandbox_transition(text, text, text, text, int, text, int, timestamptz, timestamptz, jsonb, text, text);
drop function if exists public.cloud_usage_check_and_record(text, text, int, text, int, int, text);

-- Atomic sandbox acquisition (SERVICE_ROLE ONLY).
-- Serializes concurrency caps, expires stale reservations, and enforces hard ceilings.
create or replace function public.cloud_sandbox_acquire(
  p_user_id uuid,
  p_project_id text,
  p_template_id text default 'base',
  p_max_global int default 10,
  p_max_per_user int default 1
)
returns table (
  row_id uuid,
  acquired boolean,
  reason text,
  sandbox_id text,
  state text,
  revision bigint
)
language plpgsql security definer set search_path = '' as $$
declare
  existing public.cloud_sandboxes;
  global_active int;
  user_active int;
  safe_max_global int := least(greatest(1, coalesce(p_max_global, 10)), 10);
  safe_max_user int := least(greatest(1, coalesce(p_max_per_user, 1)), 10);
begin
  if p_user_id is null then
    raise exception 'User identifier required';
  end if;
  if length(coalesce(p_project_id, '')) not between 1 and 100 then
    raise exception 'Invalid project identifier';
  end if;

  -- Global advisory lock serializes concurrency cap checks across Worker isolates.
  perform pg_advisory_xact_lock(hashtextextended('orivelo:cloud_sandbox_acquire', 0));

  -- Release expired sessions and stale provisioning reservations (> 5 minutes inactive).
  update public.cloud_sandboxes s
  set
    state = 'expired',
    preview_url = null,
    preview_pid = null,
    updated_at = now(),
    revision = s.revision + 1
  where s.state in ('provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving')
    and (
      (s.expires_at is not null and s.expires_at <= now())
      or (s.state in ('provisioning', 'initializing', 'restoring') and s.last_activity_at < now() - interval '5 minutes')
    );

  select * into existing
  from public.cloud_sandboxes s
  where s.user_id = p_user_id and s.project_id = p_project_id;

  if found and existing.state in (
    'provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving'
  ) then
    return query select existing.id, false, 'already_active'::text, existing.sandbox_id, existing.state, existing.revision;
    return;
  end if;

  select count(*)::int into global_active
  from public.cloud_sandboxes s
  where s.state in ('provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving');

  if global_active >= safe_max_global then
    return query select existing.id, false, 'global_capacity_exhausted'::text, existing.sandbox_id, coalesce(existing.state, 'idle'), coalesce(existing.revision, 1::bigint);
    return;
  end if;

  select count(*)::int into user_active
  from public.cloud_sandboxes s
  where s.user_id = p_user_id
    and s.project_id <> p_project_id
    and s.state in ('provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving');

  if user_active >= safe_max_user then
    return query select existing.id, false, 'user_capacity_exhausted'::text, existing.sandbox_id, coalesce(existing.state, 'idle'), coalesce(existing.revision, 1::bigint);
    return;
  end if;

  if found then
    update public.cloud_sandboxes s
    set
      state = 'provisioning',
      template_id = left(coalesce(p_template_id, 'base'), 80),
      error = null,
      last_activity_at = now(),
      updated_at = now(),
      revision = s.revision + 1
    where s.id = existing.id
    returning * into existing;
  else
    insert into public.cloud_sandboxes (
      user_id, project_id, template_id, state, last_activity_at
    ) values (
      p_user_id, p_project_id, left(coalesce(p_template_id, 'base'), 80), 'provisioning', now()
    )
    returning * into existing;
  end if;

  return query select existing.id, true, 'acquired'::text, existing.sandbox_id, existing.state, existing.revision;
end $$;

revoke all on function public.cloud_sandbox_acquire(uuid, text, text, int, int) from public, anon, authenticated;
grant execute on function public.cloud_sandbox_acquire(uuid, text, text, int, int) to service_role;

-- Atomic state transition (SERVICE_ROLE ONLY) with owner & E2B format validation.
create or replace function public.cloud_sandbox_transition(
  p_user_id uuid,
  p_project_id text,
  p_state text,
  p_sandbox_id text default null,
  p_domain text default null,
  p_preview_port int default null,
  p_preview_url text default null,
  p_preview_pid int default null,
  p_started_at timestamptz default null,
  p_expires_at timestamptz default null,
  p_capabilities jsonb default null,
  p_error text default null,
  p_last_checkpoint_id text default null
)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null then
    raise exception 'User identifier required';
  end if;
  if p_state not in (
    'idle', 'provisioning', 'initializing', 'restoring', 'ready', 'executing',
    'preview_running', 'saving', 'disconnected', 'expired', 'failed', 'terminated'
  ) then
    raise exception 'Invalid runtime state';
  end if;
  if p_sandbox_id is not null and p_sandbox_id !~ '^[a-zA-Z0-9_-]{4,120}$' then
    raise exception 'Invalid sandbox identifier format';
  end if;
  if p_domain is not null and p_domain !~ '^[a-z0-9-]+(\.[a-z0-9-]+)*\.e2b\.(app|dev)$' then
    raise exception 'Invalid sandbox domain';
  end if;
  if p_preview_url is not null and p_preview_url !~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.e2b\.(app|dev)(/.*)?$' then
    raise exception 'Invalid preview URL origin';
  end if;

  update public.cloud_sandboxes s
  set
    state = p_state,
    sandbox_id = coalesce(p_sandbox_id, s.sandbox_id),
    domain = coalesce(p_domain, s.domain),
    preview_port = coalesce(p_preview_port, s.preview_port),
    preview_url = case when p_state in ('terminated', 'expired', 'failed') then null else coalesce(p_preview_url, s.preview_url) end,
    preview_pid = case when p_state in ('terminated', 'expired', 'failed') then null else coalesce(p_preview_pid, s.preview_pid) end,
    started_at = coalesce(p_started_at, s.started_at),
    expires_at = coalesce(p_expires_at, s.expires_at),
    capabilities = coalesce(p_capabilities, s.capabilities),
    last_checkpoint_id = coalesce(p_last_checkpoint_id, s.last_checkpoint_id),
    last_saved_at = case when p_state = 'saving' then now() else s.last_saved_at end,
    error = case when p_state = 'failed' then left(p_error, 1000) else null end,
    last_activity_at = now(),
    updated_at = now(),
    revision = s.revision + 1
  where s.user_id = p_user_id and s.project_id = p_project_id;

  return found;
end $$;

revoke all on function public.cloud_sandbox_transition(uuid, text, text, text, text, int, text, int, timestamptz, timestamptz, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.cloud_sandbox_transition(uuid, text, text, text, text, int, text, int, timestamptz, timestamptz, jsonb, text, text) to service_role;

-- Serialized usage budget check & ledger recording (SERVICE_ROLE ONLY).
create or replace function public.cloud_usage_check_and_record(
  p_user_id uuid,
  p_project_id text,
  p_sandbox_id text,
  p_compute_seconds int,
  p_operation text,
  p_daily_limit_seconds int,
  p_monthly_limit_seconds int,
  p_source text default 'estimated'
)
returns table (
  allowed boolean,
  daily_used int,
  monthly_used int
)
language plpgsql security definer set search_path = '' as $$
declare
  d_used int;
  m_used int;
  delta int := greatest(0, least(coalesce(p_compute_seconds, 0), 86400));
  safe_daily_limit int := least(greatest(1, coalesce(p_daily_limit_seconds, 3600)), 86400);
  safe_monthly_limit int := least(greatest(1, coalesce(p_monthly_limit_seconds, 18000)), 360000);
begin
  if p_user_id is null then
    raise exception 'User identifier required';
  end if;

  -- Per-user advisory lock prevents concurrent requests from bypassing budget caps.
  perform pg_advisory_xact_lock(hashtextextended('orivelo:cloud_usage:' || p_user_id::text, 0));

  select coalesce(sum(l.compute_seconds), 0)::int into d_used
  from public.cloud_usage_ledger l
  where l.user_id = p_user_id
    and l.recorded_at >= date_trunc('day', now());

  select coalesce(sum(l.compute_seconds), 0)::int into m_used
  from public.cloud_usage_ledger l
  where l.user_id = p_user_id
    and l.recorded_at >= date_trunc('month', now());

  if (d_used + delta > safe_daily_limit) or (m_used + delta > safe_monthly_limit) then
    return query select false, d_used, m_used;
    return;
  end if;

  if delta > 0 then
    insert into public.cloud_usage_ledger (
      user_id, project_id, sandbox_id, compute_seconds, source, operation
    ) values (
      p_user_id, left(p_project_id, 100), p_sandbox_id, delta,
      case when p_source = 'provider' then 'provider' else 'estimated' end,
      left(coalesce(p_operation, 'execute'), 64)
    );
    d_used := d_used + delta;
    m_used := m_used + delta;
  end if;

  return query select true, d_used, m_used;
end $$;

revoke all on function public.cloud_usage_check_and_record(uuid, text, text, int, text, int, int, text) from public, anon, authenticated;
grant execute on function public.cloud_usage_check_and_record(uuid, text, text, int, text, int, int, text) to service_role;
