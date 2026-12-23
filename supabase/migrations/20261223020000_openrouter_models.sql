-- Orivelo AI Phase 4 — Optional Additive Migration: OpenRouter Model & Provider Metering
-- Safe, backwards-compatible, zero destructive operations.
-- Tracks which provider and model handled each usage record without storing prompts or keys.

alter table public.usage_records
  add column if not exists provider text,
  add column if not exists model_id text;

create index if not exists usage_records_provider_model_idx
  on public.usage_records (user_id, provider, model_id)
  where provider is not null;
