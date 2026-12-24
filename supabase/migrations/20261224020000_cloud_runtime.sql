-- Orivelo AI Phase 6.1 — E2B Cloud Linux Runtime Persistence (Additive Migration)
--
-- Purely additive, versioned, RLS-protected schema supporting:
-- 1. Persistent sandbox lifecycle & atomic ownership coordination (`cloud_sandboxes`)
-- 2. Daily/monthly compute usage ledger & budget protection (`cloud_usage_ledger`)
-- 3. Durable project recovery checkpoints (`cloud_checkpoints`)
-- 4. Redacted security & operation audit trail (`cloud_audit_log`)
--
-- Reversible rollback:
--   drop function if exists public.cloud_usage_check_and_record(uuid, text, int, int, int);
--   drop function if exists public.cloud_sandbox_transition(uuid, text, text, text, text, text, int, text, int, text, timestamptz, timestamptz, jsonb, text);
--   drop function if exists public.cloud_sandbox_acquire(text, text, int, int, int);
--   drop table if exists public.cloud_audit_log;
--   drop table if exists public.cloud_checkpoints;
--   drop table if exists public.cloud_usage_ledger;
--   drop table if exists public.cloud_sandboxes;

create table if not exists public.cloud_sandboxes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null check (length(project_id) between 1 and 100),
  sandbox_id text,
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
  domain text,
  workspace_root text not null default '/home/user/workspace',
  preview_port integer check (preview_port is null or (preview_port between 1024 and 65535)),
  preview_url text,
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
  file_count integer not null default 0 check (file_count >= 0),
  total_bytes integer not null default 0 check (total_bytes >= 0),
  manifest jsonb not null default '{}'::jsonb,
  snapshot jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists cloud_checkpoints_user_project_idx
  on public.cloud_checkpoints (user_id, project_id, created_at desc);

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
alter table public.cloud_audit_log enable row level security;

revoke all on public.cloud_sandboxes from public, anon;
revoke all on public.cloud_usage_ledger from public, anon;
revoke all on public.cloud_checkpoints from public, anon;
revoke all on public.cloud_audit_log from public, anon;

grant select on public.cloud_sandboxes to authenticated;
grant select on public.cloud_usage_ledger to authenticated;
grant select, insert, delete on public.cloud_checkpoints to authenticated;
grant select, insert on public.cloud_audit_log to authenticated;

grant all on public.cloud_sandboxes to service_role;
grant all on public.cloud_usage_ledger to service_role;
grant all on public.cloud_checkpoints to service_role;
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

drop policy if exists cloud_audit_log_owner_select on public.cloud_audit_log;
create policy cloud_audit_log_owner_select
  on public.cloud_audit_log for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists cloud_audit_log_owner_insert on public.cloud_audit_log;
create policy cloud_audit_log_owner_insert
  on public.cloud_audit_log for insert to authenticated
  with check (auth.uid() = user_id);

-- Atomic sandbox acquisition with duplicate-provisioning prevention & concurrency caps.
create or replace function public.cloud_sandbox_acquire(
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
  u uuid := auth.uid();
  existing public.cloud_sandboxes;
  global_active int;
  user_active int;
begin
  if u is null then
    raise exception 'Authentication required';
  end if;
  if length(coalesce(p_project_id, '')) not between 1 and 100 then
    raise exception 'Invalid project identifier';
  end if;

  -- Global advisory lock serializes concurrency cap checks across Worker isolates.
  perform pg_advisory_xact_lock(hashtextextended('orivelo:cloud_sandbox_acquire', 0));

  select * into existing
  from public.cloud_sandboxes s
  where s.user_id = u and s.project_id = p_project_id;

  if found and existing.state in (
    'provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving'
  ) then
    return query select existing.id, false, 'already_active'::text, existing.sandbox_id, existing.state, existing.revision;
    return;
  end if;

  select count(*)::int into global_active
  from public.cloud_sandboxes s
  where s.state in ('provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving')
    and (s.expires_at is null or s.expires_at > now());

  if global_active >= greatest(1, p_max_global) then
    return query select existing.id, false, 'global_capacity_exhausted'::text, existing.sandbox_id, coalesce(existing.state, 'idle'), coalesce(existing.revision, 1::bigint);
    return;
  end if;

  select count(*)::int into user_active
  from public.cloud_sandboxes s
  where s.user_id = u
    and s.project_id <> p_project_id
    and s.state in ('provisioning', 'initializing', 'restoring', 'ready', 'executing', 'preview_running', 'saving')
    and (s.expires_at is null or s.expires_at > now());

  if user_active >= greatest(1, p_max_per_user) then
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
      u, p_project_id, left(coalesce(p_template_id, 'base'), 80), 'provisioning', now()
    )
    returning * into existing;
  end if;

  return query select existing.id, true, 'acquired'::text, existing.sandbox_id, existing.state, existing.revision;
end $$;

revoke all on function public.cloud_sandbox_acquire from public, anon;
grant execute on function public.cloud_sandbox_acquire to authenticated;

-- Atomic state transition with strict owner verification.
create or replace function public.cloud_sandbox_transition(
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
declare
  u uuid := auth.uid();
begin
  if u is null then
    raise exception 'Authentication required';
  end if;
  if p_state not in (
    'idle', 'provisioning', 'initializing', 'restoring', 'ready', 'executing',
    'preview_running', 'saving', 'disconnected', 'expired', 'failed', 'terminated'
  ) then
    raise exception 'Invalid runtime state';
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
  where s.user_id = u and s.project_id = p_project_id;

  return found;
end $$;

revoke all on function public.cloud_sandbox_transition from public, anon;
grant execute on function public.cloud_sandbox_transition to authenticated;

-- Usage budget check & ledger recording (conservative per-user protection).
create or replace function public.cloud_usage_check_and_record(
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
  u uuid := auth.uid();
  d_used int;
  m_used int;
  delta int := greatest(0, coalesce(p_compute_seconds, 0));
begin
  if u is null then
    raise exception 'Authentication required';
  end if;

  select coalesce(sum(l.compute_seconds), 0)::int into d_used
  from public.cloud_usage_ledger l
  where l.user_id = u
    and l.recorded_at >= date_trunc('day', now());

  select coalesce(sum(l.compute_seconds), 0)::int into m_used
  from public.cloud_usage_ledger l
  where l.user_id = u
    and l.recorded_at >= date_trunc('month', now());

  if (d_used + delta > p_daily_limit_seconds) or (m_used + delta > p_monthly_limit_seconds) then
    return query select false, d_used, m_used;
    return;
  end if;

  if delta > 0 then
    insert into public.cloud_usage_ledger (
      user_id, project_id, sandbox_id, compute_seconds, source, operation
    ) values (
      u, left(p_project_id, 100), p_sandbox_id, delta,
      case when p_source = 'provider' then 'provider' else 'estimated' end,
      left(coalesce(p_operation, 'execute'), 64)
    );
    d_used := d_used + delta;
    m_used := m_used + delta;
  end if;

  return query select true, d_used, m_used;
end $$;

revoke all on function public.cloud_usage_check_and_record from public, anon;
grant execute on function public.cloud_usage_check_and_record to authenticated;
