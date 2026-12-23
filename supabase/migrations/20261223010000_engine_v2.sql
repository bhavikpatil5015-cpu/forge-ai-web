-- Orivelo AI Phase 3.2 — Persistent Autonomous Operations (Additive Migration)
-- Extends public.engine_jobs with execution leases, heartbeats, visibility timeouts,
-- idempotency keys, and atomic claim/complete functions inspired by PGMQ & Graphile Worker.

alter table public.engine_jobs
  add column if not exists lease_owner text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists heartbeat_at timestamptz,
  add column if not exists idempotency_key text,
  add column if not exists checkpoint_step text,
  add column if not exists checkpoint_meta jsonb not null default '{}';

create unique index if not exists engine_jobs_idempotency
  on public.engine_jobs (owner_id, project_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists engine_jobs_lease_expiry
  on public.engine_jobs (lease_expires_at)
  where state = 'running' and lease_expires_at is not null;

-- Atomically claim the next ready job OR reclaim a job whose lease expired.
create or replace function public.engine_claim(
  worker_id text,
  lease_seconds int default 60
)
returns table (
  owner_id uuid,
  project_id text,
  id uuid,
  revision bigint,
  dependency uuid,
  attempts int,
  metadata jsonb,
  checkpoint_step text,
  checkpoint_meta jsonb
)
language plpgsql security definer set search_path = '' as $$
declare
  j public.engine_jobs;
  clamped_lease int := greatest(10, least(600, coalesce(lease_seconds, 60)));
begin
  if worker_id is null or char_length(worker_id) < 1 or char_length(worker_id) > 120 then
    raise exception 'Invalid worker_id';
  end if;

  select x.* into j
  from public.engine_jobs x
  where x.available_at <= now()
    and (
      x.state = 'queued'
      or (x.state = 'running' and x.lease_expires_at is not null and x.lease_expires_at <= now())
    )
    and (
      x.dependency is null
      or exists (
        select 1 from public.engine_jobs d
        where d.owner_id = x.owner_id
          and d.project_id = x.project_id
          and d.id = x.dependency
          and d.state in ('completed', 'failed', 'cancelled')
      )
    )
  order by x.created_at asc
  limit 1
  for update skip locked;

  if not found then
    return;
  end if;

  update public.engine_jobs e
  set
    state = 'running',
    attempts = e.attempts + 1,
    lease_owner = worker_id,
    lease_expires_at = now() + make_interval(secs => clamped_lease),
    heartbeat_at = now(),
    events = case
      when jsonb_array_length(e.events) < 50 then
        e.events || jsonb_build_object(
          'state', 'running',
          'at', now(),
          'worker', worker_id,
          'attempt', e.attempts + 1,
          'reclaimed', (j.state = 'running')
        )
      else e.events
    end
  where e.owner_id = j.owner_id
    and e.project_id = j.project_id
    and e.id = j.id
  returning e.* into j;

  return query select
    j.owner_id,
    j.project_id,
    j.id,
    j.revision,
    j.dependency,
    j.attempts,
    j.metadata,
    j.checkpoint_step,
    j.checkpoint_meta;
end $$;

revoke all on function public.engine_claim from public, anon, authenticated;
grant execute on function public.engine_claim to service_role;

-- Renew execution lease and persist an incremental checkpoint.
create or replace function public.engine_heartbeat(
  worker_id text,
  job_owner uuid,
  job_project text,
  job_id uuid,
  lease_seconds int default 60,
  step_name text default null,
  step_meta jsonb default null
)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  clamped_lease int := greatest(10, least(600, coalesce(lease_seconds, 60)));
begin
  if step_meta is not null and octet_length(step_meta::text) > 16384 then
    raise exception 'Checkpoint metadata too large';
  end if;

  update public.engine_jobs e
  set
    heartbeat_at = now(),
    lease_expires_at = now() + make_interval(secs => clamped_lease),
    checkpoint_step = coalesce(step_name, e.checkpoint_step),
    checkpoint_meta = coalesce(step_meta, e.checkpoint_meta)
  where e.owner_id = job_owner
    and e.project_id = job_project
    and e.id = job_id
    and e.state = 'running'
    and e.lease_owner = worker_id;

  return found;
end $$;

revoke all on function public.engine_heartbeat from public, anon, authenticated;
grant execute on function public.engine_heartbeat to service_role;

-- Atomically finalize, retry, or fail a leased job. Rejects stale workers.
create or replace function public.engine_complete(
  worker_id text,
  job_owner uuid,
  job_project text,
  job_id uuid,
  outcome text,
  doc jsonb default null,
  detail jsonb default null
)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  j public.engine_jobs;
  final_state text;
  agg_bytes bigint;
begin
  if outcome not in ('completed', 'retry', 'failed') then
    raise exception 'Invalid outcome';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(job_owner::text, 1));

  select * into j
  from public.engine_jobs e
  where e.owner_id = job_owner
    and e.project_id = job_project
    and e.id = job_id
    and e.state = 'running'
    and e.lease_owner = worker_id
  for update;

  if not found then
    raise exception 'Lease lost or job not running';
  end if;

  if outcome = 'completed' and doc is not null then
    select coalesce(sum(octet_length(e.checkpoint::text)), 0)
    into agg_bytes
    from public.engine_jobs e
    where e.owner_id = job_owner and e.id <> job_id;
    if agg_bytes + octet_length(doc::text) > 8000000 then
      final_state := 'failed';
      doc := null;
    else
      final_state := 'completed';
    end if;
  elsif outcome = 'retry' then
    final_state := case when j.attempts >= 3 then 'failed' else 'queued' end;
    doc := null;
  else
    final_state := outcome;
    doc := null;
  end if;

  update public.engine_jobs e
  set
    state = final_state,
    checkpoint = doc,
    lease_owner = null,
    lease_expires_at = null,
    available_at = case
      when final_state = 'queued' then now() + interval '30 seconds' * greatest(1, e.attempts)
      else e.available_at
    end,
    events = case
      when jsonb_array_length(e.events) < 50 then
        e.events || jsonb_build_object(
          'state', final_state,
          'at', clock_timestamp(),
          'attempt', e.attempts,
          'worker', worker_id,
          'detail', detail
        )
      else e.events
    end
  where e.owner_id = job_owner
    and e.project_id = job_project
    and e.id = job_id;

  return final_state;
end $$;

revoke all on function public.engine_complete from public, anon, authenticated;
grant execute on function public.engine_complete to service_role;

-- Idempotent enqueue helper for retried client submissions.
create or replace function public.engine_enqueue_idempotent(
  project text,
  job uuid,
  idem_key text,
  expected bigint,
  details jsonb default '{}',
  parent uuid default null,
  require_approval boolean default false
)
returns table (job_id uuid, state text, deduplicated boolean)
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  existing_id uuid;
  existing_state text;
  target text;
begin
  if u is null then raise exception 'Authentication required'; end if;
  if idem_key is null or char_length(idem_key) < 4 or char_length(idem_key) > 120 then
    raise exception 'Invalid idempotency key';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(u::text, 0));

  select e.id, e.state into existing_id, existing_state
  from public.engine_jobs e
  where e.owner_id = u
    and e.project_id = project
    and e.idempotency_key = idem_key;

  if found then
    return query select existing_id, existing_state, true;
    return;
  end if;

  if not exists (
    select 1 from public.studio_projects
    where owner_id = u and id = project and revision = expected
  ) then
    raise exception 'Revision conflict';
  end if;

  if (select count(*) from public.engine_jobs where owner_id = u) >= 100 then
    raise exception 'Task quota';
  end if;

  target := case when require_approval then 'waiting' else 'queued' end;

  insert into public.engine_jobs(
    owner_id, project_id, id, revision, dependency, idempotency_key,
    metadata, state, events
  )
  values (
    u, project, job, expected, parent, idem_key,
    details, target, jsonb_build_array(jsonb_build_object('state', target, 'at', now()))
  );

  return query select job, target, false;
end $$;

revoke all on function public.engine_enqueue_idempotent from public, anon;
grant execute on function public.engine_enqueue_idempotent to authenticated;
