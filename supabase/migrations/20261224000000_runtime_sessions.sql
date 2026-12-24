-- Orivelo AI Phase 5.2.2 — Persistent Runtime Sessions & Events (Additive Migration)
-- Provides durable, RLS-protected storage for AntiGem-inspired unified runtime
-- sessions, monotonic event streams, replay cursors, execution leases,
-- checkpoints, idempotency suppression, and bounded automatic retention.

create table if not exists public.runtime_sessions (
  id uuid primary key,
  user_id uuid not null,
  project_id text,
  engine text not null check (engine in ('orivelo', 'cline')),
  state text not null default 'idle' check (
    state in ('idle', 'running', 'awaiting_approval', 'completed', 'cancelled', 'failed')
  ),
  last_seq bigint not null default 0 check (last_seq >= 0),
  cursor_seq bigint not null default 0 check (cursor_seq >= 0),
  lease_owner text,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz not null default now(),
  idempotency_key text,
  checkpoint_label text,
  checkpoint_payload jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists runtime_sessions_user_idempotency
  on public.runtime_sessions (user_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists runtime_sessions_user_updated
  on public.runtime_sessions (user_id, updated_at desc);

create index if not exists runtime_sessions_lease_expiry
  on public.runtime_sessions (lease_expires_at)
  where state = 'running' and lease_expires_at is not null;

create table if not exists public.runtime_events (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.runtime_sessions(id) on delete cascade,
  user_id uuid not null,
  seq bigint not null check (seq > 0),
  event_type text not null check (char_length(event_type) between 1 and 64),
  message text,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text,
  created_at timestamptz not null default now(),
  unique (session_id, seq)
);

create unique index if not exists runtime_events_idempotency
  on public.runtime_events (session_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists runtime_events_replay
  on public.runtime_events (session_id, seq asc);

alter table public.runtime_sessions enable row level security;
alter table public.runtime_events enable row level security;

revoke all on public.runtime_sessions from public, anon;
revoke all on public.runtime_events from public, anon;
grant select, insert, update, delete on public.runtime_sessions to authenticated;
grant select, insert, delete on public.runtime_events to authenticated;
grant all on public.runtime_sessions to service_role;
grant all on public.runtime_events to service_role;

drop policy if exists runtime_sessions_owner_all on public.runtime_sessions;
create policy runtime_sessions_owner_all
  on public.runtime_sessions
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists runtime_events_owner_select on public.runtime_events;
create policy runtime_events_owner_select
  on public.runtime_events
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists runtime_events_owner_insert on public.runtime_events;
create policy runtime_events_owner_insert
  on public.runtime_events
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.runtime_sessions s
      where s.id = session_id and s.user_id = auth.uid()
    )
  );

drop policy if exists runtime_events_owner_delete on public.runtime_events;
create policy runtime_events_owner_delete
  on public.runtime_events
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- Idempotent session create/resume with per-user isolation.
create or replace function public.runtime_session_upsert(
  p_session_id uuid,
  p_engine text default 'orivelo',
  p_project_id text default null,
  p_idempotency_key text default null
)
returns table (
  id uuid,
  state text,
  last_seq bigint,
  checkpoint_label text,
  deduplicated boolean
)
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  existing public.runtime_sessions;
begin
  if u is null then
    raise exception 'Authentication required';
  end if;
  if p_engine not in ('orivelo', 'cline') then
    raise exception 'Invalid runtime engine';
  end if;

  if p_idempotency_key is not null then
    select * into existing
    from public.runtime_sessions s
    where s.user_id = u and s.idempotency_key = p_idempotency_key;
    if found then
      return query select existing.id, existing.state, existing.last_seq, existing.checkpoint_label, true;
      return;
    end if;
  end if;

  select * into existing
  from public.runtime_sessions s
  where s.id = p_session_id;

  if found then
    if existing.user_id <> u then
      raise exception 'Session access denied';
    end if;
    update public.runtime_sessions s
    set heartbeat_at = now(), updated_at = now()
    where s.id = p_session_id;
    return query select existing.id, existing.state, existing.last_seq, existing.checkpoint_label, true;
    return;
  end if;

  insert into public.runtime_sessions (
    id, user_id, project_id, engine, state, idempotency_key
  ) values (
    p_session_id, u, p_project_id, p_engine, 'idle', p_idempotency_key
  );

  return query select p_session_id, 'idle'::text, 0::bigint, null::text, false;
end $$;

revoke all on function public.runtime_session_upsert from public, anon;
grant execute on function public.runtime_session_upsert to authenticated;

-- Atomic monotonic event append with duplicate suppression & bounded retention (200 events/session).
create or replace function public.runtime_event_append(
  p_session_id uuid,
  p_event_type text,
  p_message text default null,
  p_payload jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns table (seq bigint, deduplicated boolean)
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  s public.runtime_sessions;
  existing_seq bigint;
  next_seq bigint;
  next_state text;
begin
  if u is null then
    raise exception 'Authentication required';
  end if;
  if octet_length(coalesce(p_payload, '{}'::jsonb)::text) > 32768 then
    raise exception 'Event payload too large';
  end if;

  select * into s
  from public.runtime_sessions rs
  where rs.id = p_session_id and rs.user_id = u
  for update;

  if not found then
    raise exception 'Session not found';
  end if;

  if p_idempotency_key is not null then
    select e.seq into existing_seq
    from public.runtime_events e
    where e.session_id = p_session_id and e.idempotency_key = p_idempotency_key;
    if found then
      return query select existing_seq, true;
      return;
    end if;
  end if;

  next_seq := s.last_seq + 1;
  next_state := case
    when p_event_type = 'task_started' then 'running'
    when p_event_type = 'approval_required' then 'awaiting_approval'
    when p_event_type = 'task_completed' then 'completed'
    when p_event_type = 'task_cancelled' then 'cancelled'
    when p_event_type = 'task_failed' then 'failed'
    else s.state
  end;

  insert into public.runtime_events (
    session_id, user_id, seq, event_type, message, payload, idempotency_key
  ) values (
    p_session_id, u, next_seq, left(p_event_type, 64), left(p_message, 4000),
    coalesce(p_payload, '{}'::jsonb), p_idempotency_key
  );

  update public.runtime_sessions rs
  set
    last_seq = next_seq,
    state = next_state,
    error = case when p_event_type = 'task_failed' then left(p_message, 500) else rs.error end,
    heartbeat_at = now(),
    updated_at = now()
  where rs.id = p_session_id;

  -- Bounded retention: keep latest 200 events per session.
  if next_seq > 200 then
    delete from public.runtime_events e
    where e.session_id = p_session_id
      and e.seq <= next_seq - 200;
  end if;

  return query select next_seq, false;
end $$;

revoke all on function public.runtime_event_append from public, anon;
grant execute on function public.runtime_event_append to authenticated;

-- Persist an incremental checkpoint with size guard.
create or replace function public.runtime_session_checkpoint(
  p_session_id uuid,
  p_label text,
  p_payload jsonb default '{}'::jsonb
)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
begin
  if u is null then
    raise exception 'Authentication required';
  end if;
  if octet_length(coalesce(p_payload, '{}'::jsonb)::text) > 65536 then
    raise exception 'Checkpoint payload too large';
  end if;

  update public.runtime_sessions s
  set
    checkpoint_label = left(p_label, 200),
    checkpoint_payload = coalesce(p_payload, '{}'::jsonb),
    heartbeat_at = now(),
    updated_at = now()
  where s.id = p_session_id and s.user_id = u;

  return found;
end $$;

revoke all on function public.runtime_session_checkpoint from public, anon;
grant execute on function public.runtime_session_checkpoint to authenticated;

-- Cleanup expired/old terminal sessions (service_role scheduled maintenance).
create or replace function public.runtime_session_cleanup(
  older_than interval default interval '14 days'
)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  removed int;
begin
  delete from public.runtime_sessions s
  where s.state in ('completed', 'cancelled', 'failed')
    and s.updated_at < now() - coalesce(older_than, interval '14 days');
  get diagnostics removed = row_count;
  return removed;
end $$;

revoke all on function public.runtime_session_cleanup from public, anon, authenticated;
grant execute on function public.runtime_session_cleanup to service_role;
