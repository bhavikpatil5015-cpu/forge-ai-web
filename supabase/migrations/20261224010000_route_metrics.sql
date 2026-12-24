-- Orivelo AI Phase 5.3 — Additive Privacy-Preserving Route Performance Metrics
-- NOTE: Prepare-only migration. Do NOT apply to hosted Supabase without explicit approval.
-- Stores ONLY aggregated operational metrics per (model_id, task_category).
-- Never stores raw prompts, private source code, credentials, or personal data.

create table if not exists public.orivelo_route_metrics (
  model_id text not null check (char_length(model_id) between 3 and 200),
  task_category text not null check (
    task_category in (
      'conversation',
      'writing',
      'translation',
      'math',
      'reasoning',
      'image_analysis',
      'research',
      'code_generation',
      'software_development',
      'debugging',
      'codebase_analysis',
      'project_modification',
      'multi_step_dev'
    )
  ),
  attempts double precision not null default 0 check (attempts >= 0),
  successes double precision not null default 0 check (successes >= 0),
  tool_calls double precision not null default 0 check (tool_calls >= 0),
  tool_successes double precision not null default 0 check (tool_successes >= 0),
  validations_passed double precision not null default 0 check (validations_passed >= 0),
  repairs double precision not null default 0 check (repairs >= 0),
  rate_limits double precision not null default 0 check (rate_limits >= 0),
  errors double precision not null default 0 check (errors >= 0),
  fallbacks double precision not null default 0 check (fallbacks >= 0),
  ema_latency_ms double precision check (ema_latency_ms is null or ema_latency_ms >= 0),
  updated_at timestamptz not null default now(),
  primary key (model_id, task_category)
);

alter table public.orivelo_route_metrics enable row level security;

-- Authenticated users may read sanitized aggregate metrics only; writes happen
-- exclusively via trusted server service role.
drop policy if exists "orivelo_route_metrics_read" on public.orivelo_route_metrics;
create policy "orivelo_route_metrics_read"
  on public.orivelo_route_metrics
  for select
  to authenticated
  using (true);
