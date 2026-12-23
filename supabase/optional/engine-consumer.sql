-- Optional infrastructure setup after reviewing the migration and enabling pg_cron.
-- Only a trusted scheduler operator should register this named queue consumer.
-- Each invocation processes at most one pending snapshot.
select cron.schedule(
  'orivelo-engine-checkpoint-consumer',
  '* * * * *',
  'select public.engine_tick()'
);
-- Stop the consumer without deleting queued tasks:
-- select cron.unschedule('orivelo-engine-checkpoint-consumer');
