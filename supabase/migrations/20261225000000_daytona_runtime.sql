-- Orivelo AI — Daytona Cloud Linux Runtime Additive Migration
--
-- Updates legacy domain & preview URL validation constraints on
-- `cloud_sandboxes` and `cloud_sandbox_transition` to accept official
-- Daytona proxy domains (`*.daytona.io`, `*.daytona.work`, `*.daytona.works`)
-- and sets default workspace root to `/home/daytona/workspace`.

alter table public.cloud_sandboxes
  alter column workspace_root set default '/home/daytona/workspace';

alter table public.cloud_sandboxes
  drop constraint if exists cloud_sandboxes_domain_check;

alter table public.cloud_sandboxes
  add constraint cloud_sandboxes_domain_check
  check (domain is null or domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*\.daytona\.(io|work|works)$');

alter table public.cloud_sandboxes
  drop constraint if exists cloud_sandboxes_preview_url_check;

alter table public.cloud_sandboxes
  add constraint cloud_sandboxes_preview_url_check
  check (preview_url is null or preview_url ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.daytona\.(io|work|works)(/.*)?$');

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
  if p_domain is not null and p_domain !~ '^[a-z0-9-]+(\.[a-z0-9-]+)*\.daytona\.(io|work|works)$' then
    raise exception 'Invalid Daytona sandbox domain';
  end if;
  if p_preview_url is not null and p_preview_url !~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)*\.daytona\.(io|work|works)(/.*)?$' then
    raise exception 'Invalid Daytona preview URL origin';
  end if;

  insert into public.cloud_sandboxes (
    user_id, project_id, state, sandbox_id, domain, workspace_root,
    preview_port, preview_url, preview_pid, started_at, expires_at,
    capabilities, last_checkpoint_id, error, last_activity_at
  ) values (
    p_user_id, p_project_id, p_state, p_sandbox_id, p_domain, '/home/daytona/workspace',
    p_preview_port, p_preview_url, p_preview_pid, p_started_at, p_expires_at,
    coalesce(p_capabilities, '{}'::jsonb), p_last_checkpoint_id,
    case when p_state = 'failed' then left(p_error, 1000) else null end,
    now()
  )
  on conflict (user_id, project_id) do update set
    state = excluded.state,
    sandbox_id = coalesce(excluded.sandbox_id, cloud_sandboxes.sandbox_id),
    domain = coalesce(excluded.domain, cloud_sandboxes.domain),
    preview_port = case when excluded.state in ('terminated', 'expired', 'failed') then null else coalesce(excluded.preview_port, cloud_sandboxes.preview_port) end,
    preview_url = case when excluded.state in ('terminated', 'expired', 'failed') then null else coalesce(excluded.preview_url, cloud_sandboxes.preview_url) end,
    preview_pid = case when excluded.state in ('terminated', 'expired', 'failed') then null else coalesce(excluded.preview_pid, cloud_sandboxes.preview_pid) end,
    started_at = coalesce(excluded.started_at, cloud_sandboxes.started_at),
    expires_at = coalesce(excluded.expires_at, cloud_sandboxes.expires_at),
    capabilities = coalesce(excluded.capabilities, cloud_sandboxes.capabilities),
    last_checkpoint_id = coalesce(excluded.last_checkpoint_id, cloud_sandboxes.last_checkpoint_id),
    last_saved_at = case when excluded.state = 'saving' then now() else cloud_sandboxes.last_saved_at end,
    error = case when excluded.state = 'failed' then left(p_error, 1000) else null end,
    last_activity_at = now(),
    updated_at = now(),
    revision = cloud_sandboxes.revision + 1;

  return true;
end $$;

revoke all on function public.cloud_sandbox_transition(uuid, text, text, text, text, int, text, int, timestamptz, timestamptz, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.cloud_sandbox_transition(uuid, text, text, text, text, int, text, int, timestamptz, timestamptz, jsonb, text, text) to service_role;
