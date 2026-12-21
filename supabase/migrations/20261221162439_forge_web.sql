begin;
create schema if not exists forge_private;
revoke all on schema forge_private from public, anon, authenticated;
grant usage on schema forge_private to authenticated,service_role;
create table public.profiles(
 user_id uuid primary key references auth.users on delete cascade,
 name text not null default '', revision bigint not null default 0 check(revision>=0),
 imported boolean not null default false, active_at timestamptz not null default now()
);
create table public.preferences(
 user_id uuid primary key references auth.users on delete cascade,
 theme text not null check(theme in ('light','dark')), language text not null,
 instructions text not null, share_context boolean not null
);
create table public.conversations(
 user_id uuid references auth.users on delete cascade,id text,title text not null,
 mode text not null check(mode in ('assistant','agent')), updated_at bigint not null,
 primary key(user_id,id)
);
create index conversation_recent on public.conversations(user_id,updated_at desc);
create table public.messages(
 user_id uuid,conversation_id text,id text,position integer not null,body jsonb not null check(body->>'role' in ('assistant','user')),
 primary key(user_id,conversation_id,id),
 foreign key(user_id,conversation_id) references public.conversations on delete cascade
);
create index message_order on public.messages(user_id,conversation_id,position);
create table public.agent_assignments(
 user_id uuid references auth.users on delete cascade,id text,body jsonb not null, position integer not null,primary key(user_id,id)
);
create table public.attachments(
 user_id uuid references auth.users on delete cascade,id uuid default gen_random_uuid(),
 name text not null,bytes integer not null check(bytes between 1 and 65536),created_at timestamptz default now(),
 primary key(user_id,id)
);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('forge-private','forge-private',false,65536,array['text/plain']);
-- Uploads and deletes are server-only so validation cannot be bypassed.
create policy forge_private_read on storage.objects for select to authenticated
 using(bucket_id='forge-private' and split_part(name,'/',1)=(select auth.uid())::text);
create table public.agent_tasks(
 user_id uuid references auth.users on delete cascade,id uuid,kind text not null check(kind in ('assistant','agent','team','workflow','upload')),
 status text not null default 'running' check(status in ('running','done','failed','cancelled')),
 created_at timestamptz not null default now(),finished_at timestamptz,primary key(user_id,id)
);
create index task_recent on public.agent_tasks(user_id,created_at desc);
create table public.agent_execution_events(
 user_id uuid,task_id uuid,step int,label text not null,result text not null,created_at timestamptz default now(),
 primary key(user_id,task_id,step),foreign key(user_id,task_id) references public.agent_tasks on delete cascade
);
create table public.usage_records(
 user_id uuid,task_id uuid,step int, input_tokens integer,output_tokens integer,created_at timestamptz not null default now(),
 primary key(user_id,task_id,step),foreign key(user_id,task_id) references public.agent_tasks on delete cascade
);
create table public.usage_limits(singleton boolean primary key default true check(singleton),daily integer not null check(daily between 1 and 500), concurrent integer not null check(concurrent between 1 and 4));
insert into public.usage_limits values(true,30,2);
do $$
declare t text;
begin
 foreach t in array array['dev_team_projects','research_projects','automation_workflows'] loop
 execute format('create table public.%I(user_id uuid references auth.users on delete cascade,id uuid default gen_random_uuid(),title text not null,body jsonb not null,created_at timestamptz not null default now(),primary key(user_id,id))',t);
 execute format('create index on public.%I(user_id,created_at desc)',t);
 end loop;
 foreach t in array array['profiles','preferences','conversations','messages','agent_assignments','attachments','agent_tasks','agent_execution_events','usage_records','dev_team_projects','research_projects','automation_workflows','usage_limits'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on public.%I to service_role',t);
 if t<>'usage_limits' then
 execute format('grant select on public.%I to authenticated',t);
 execute format('create policy owner_read on public.%I for select to authenticated using(user_id=(select auth.uid()))',t);
 end if;
 end loop;
end $$;

-- Called with the authenticated UUID by server routes only. A stale edit
-- cannot replace newer messages. The client retries its pending changes.
create function public.forge_save(u uuid, expected bigint, value jsonb, importing boolean) returns bigint
language plpgsql security invoker set search_path='' as $$
declare rev bigint; c jsonb; was_imported boolean;
begin
 insert into public.profiles(user_id) values(u) on conflict do nothing;
 select revision,imported into rev,was_imported from public.profiles where user_id=u for update;
 if rev<>expected or (importing and was_imported) then return -1; end if;
 update public.profiles set name=value->>'name',revision=rev+1,imported=imported or importing,active_at=now() where user_id=u;
 insert into public.preferences values(u,value->>'theme',coalesce(value->>'language','English'),coalesce(value->>'instructions',''),coalesce((value->>'shareContext')::boolean,true))
 on conflict(user_id) do update set theme=excluded.theme,language=excluded.language,instructions=excluded.instructions,share_context=excluded.share_context;
 delete from public.agent_assignments where user_id=u and not exists(
   select from jsonb_array_elements(value->'tasks') x where x->>'id'=id);
 insert into public.agent_assignments as a select u,x->>'id',x,n from jsonb_array_elements(value->'tasks') with ordinality v(x,n)
 on conflict(user_id,id) do update set body=excluded.body,position=excluded.position
 where a.body<>excluded.body or a.position<>excluded.position;
 delete from public.conversations where user_id=u and not exists(select from jsonb_array_elements(value->'conversations') x where x->>'id'=id);
 for c in select * from jsonb_array_elements(value->'conversations') loop
 insert into public.conversations values(u,c->>'id',c->>'title',c->>'mode',(c->>'updatedAt')::bigint)
 on conflict(user_id,id) do update set title=excluded.title,updated_at=excluded.updated_at,mode=excluded.mode;
 delete from public.messages where user_id=u and conversation_id=c->>'id' and not exists(select from jsonb_array_elements(c->'messages') x where x->>'id'=id);
 insert into public.messages as m select u,c->>'id',x->>'id',n,x from jsonb_array_elements(c->'messages') with ordinality a(x,n)
 on conflict(user_id,conversation_id,id) do update set body=excluded.body,position=excluded.position where m.body<>excluded.body or m.position<>excluded.position;
 end loop;
 return rev+1;
end $$;
create function public.forge_read(u uuid, known bigint) returns jsonb language sql stable security invoker set search_path='' as $$
 select case when p.revision=known then jsonb_build_object('revision',known) else
 jsonb_build_object('revision',p.revision,'imported',p.imported,'state',jsonb_build_object(
 'name',p.name,'theme',f.theme,'language',f.language,'instructions',f.instructions,'shareContext',f.share_context,
 'tasks',coalesce((select jsonb_agg(body order by position) from public.agent_assignments where user_id=u),'[]'),
 'conversations',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'mode',c.mode,'updatedAt',c.updated_at,
 'messages',coalesce((select jsonb_agg(body order by position) from public.messages where user_id=u and conversation_id=c.id),'[]')) order by c.updated_at desc)
 from public.conversations c where c.user_id=u),'[]'))) end
 from public.profiles p join public.preferences f using(user_id) where p.user_id=u
$$;

create function public.forge_reserve(u uuid, request_id uuid, operation text) returns text
language plpgsql security invoker set search_path='' as $$
declare lim public.usage_limits; uploads boolean:=operation='upload';
begin
 perform pg_advisory_xact_lock(hashtextextended(u::text,0));
 select * into strict lim from public.usage_limits;
 update public.agent_tasks set status='failed',finished_at=now() where user_id=u and status='running' and created_at<now()-interval '4 minutes';
 if exists(select from public.agent_tasks where user_id=u and id=request_id) then return 'duplicate'; end if;
 if (select count(*) from public.agent_tasks where user_id=u and status='running')>=lim.concurrent then return 'busy'; end if;
 if (select count(*) from public.agent_tasks where user_id=u and created_at>now()-interval '1 minute')>=10
 or (select count(*) from public.agent_tasks where user_id=u and (kind='upload')=uploads and created_at>now()-interval '24 hours')>=(case when uploads then 30 else lim.daily end) then return 'limited'; end if;
 insert into public.agent_tasks(user_id,id,kind) values(u,request_id,operation);
 return 'ok';
end $$;
create function public.forge_stats() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('active24h',(select count(distinct user_id) from public.agent_tasks where created_at>now()-interval '24 hours'),
'calls',(select count(*) from public.usage_records),'reportedTokens',(select sum(input_tokens+output_tokens) from public.usage_records),
'failures',(select count(*) from public.agent_tasks where status='failed'),
'agents',(select count(*) from public.agent_tasks where kind in ('agent','team','workflow')),
'limits',(select to_jsonb(l) from public.usage_limits l))
$$;
-- auth.users is not readable by service_role on hosted Supabase. Use
-- Auth Admin listUsers for registration totals in the route instead.
revoke execute on function public.forge_save,public.forge_read,public.forge_reserve,public.forge_stats from public,anon,authenticated;
grant execute on function public.forge_save,public.forge_read,public.forge_reserve,public.forge_stats to service_role;

-- A read uses the caller's RLS policies. The write entry point accepts no
-- owner parameter. Direct mutation of the snapshot tables stays revoked.
grant execute on function public.forge_read(uuid,bigint) to authenticated;
create function forge_private.save_own(expected bigint, value jsonb, importing boolean)
returns bigint language plpgsql security definer set search_path='' as $$
declare owner_id uuid := auth.uid();
begin
 if owner_id is null then raise insufficient_privilege; end if;
 if expected is null or expected<0 or importing is null or value is null
 or octet_length(value::text)>3145728
 or jsonb_typeof(value->'conversations') is distinct from 'array'
 or jsonb_typeof(value->'tasks') is distinct from 'array'
 or jsonb_typeof(value->'name') is distinct from 'string'
 or length(value->>'name')>100 or length(value->>'instructions')>1200 or length(value->>'language')>48
 or jsonb_array_length(value->'conversations')>500 or jsonb_array_length(value->'tasks')>500
 then raise exception 'Invalid workspace'; end if;
 if exists(select 1 from jsonb_array_elements(value->'conversations') c
 where jsonb_typeof(c->'id') is distinct from 'string'
 or length(c->>'id') not between 1 and 128
 or jsonb_typeof(c->'title') is distinct from 'string'
 or length(c->>'title') not between 1 and 512
 or jsonb_typeof(c->'messages') is distinct from 'array'
 or jsonb_array_length(c->'messages')>2000
 or exists(select 1 from jsonb_array_elements(c->'messages') m
 where jsonb_typeof(m->'content') is distinct from 'string' or length(m->>'content')>64000
 or jsonb_typeof(m->'id') is distinct from 'string' or length(m->>'id') not between 1 and 128
 or jsonb_typeof(m->'createdAt') is distinct from 'number'
 or coalesce(m->>'role','') not in ('assistant','user')
 or (m ? 'attachments' and jsonb_typeof(m->'attachments') is distinct from 'array')
 or (m ? 'fileIds' and jsonb_typeof(m->'fileIds') is distinct from 'array')))
 or exists(select 1 from jsonb_array_elements(value->'tasks') t
 where jsonb_typeof(t->'id') is distinct from 'string' or length(t->>'id') not between 1 and 128
 or jsonb_typeof(t->'title') is distinct from 'string' or length(t->>'title') not between 1 and 512
 or jsonb_typeof(t->'owner') is distinct from 'string' or jsonb_typeof(t->'done') is distinct from 'boolean')
 then raise exception 'Invalid workspace records'; end if;
 return public.forge_save(owner_id,expected,value,importing);
end $$;
create function public.forge_save_own(expected bigint,value jsonb,importing boolean)
returns bigint language sql security invoker set search_path='' as $$
 select forge_private.save_own(expected,value,importing)
$$;
revoke all on function forge_private.save_own,public.forge_save_own from public,anon,authenticated;
grant execute on function forge_private.save_own,public.forge_save_own to authenticated;

-- Project records are immutable. Revisions of a brief or notebook entry
-- are separate records. Users may erase their execution text but not usage.
do $$
declare t text;
begin
 foreach t in array array['dev_team_projects','research_projects','automation_workflows'] loop
 execute format('alter table public.%I add constraint valid_project check(char_length(title) between 1 and 4000 and jsonb_typeof(body)=''object'' and octet_length(body::text)<=65536)',t);
 execute format('grant insert(user_id,title,body),delete on public.%I to authenticated',t);
 execute format('create policy own_insert on public.%I for insert to authenticated with check(user_id=(select auth.uid()))',t);
 execute format('create policy own_delete on public.%I for delete to authenticated using(user_id=(select auth.uid()))',t);
 end loop;
end $$;
alter table public.automation_workflows add constraint valid_steps check(
 jsonb_typeof(body->'steps') is not distinct from 'array'
 and jsonb_array_length(body->'steps') between 1 and 5
 and not jsonb_path_exists(body,'$.steps[*] ? (@.type() != "string")'));
alter table public.dev_team_projects add constraint valid_brief check(
 jsonb_typeof(body->'brief') is not distinct from 'string' and length(body->>'brief') between 1 and 4000
 and jsonb_typeof(body->'assignments') is not distinct from 'string' and length(body->>'assignments')<=6000);
alter table public.research_projects add constraint valid_notes check(
 jsonb_typeof(body->'note') is not distinct from 'string'
 and jsonb_typeof(body->'experiment') is not distinct from 'string'
 and jsonb_typeof(body->'result') is not distinct from 'string');
grant delete on public.agent_execution_events to authenticated;
create policy own_report_delete on public.agent_execution_events for delete to authenticated
 using(user_id=(select auth.uid()));
create index execution_recent on public.agent_execution_events(user_id,created_at desc);
create index attachment_recent on public.attachments(user_id,created_at desc);
create index usage_recent on public.usage_records(user_id,created_at desc);

-- A narrowly scoped session freshness check for the account deletion function.
create function forge_private.recent_session(u uuid,sid uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 return exists(select 1 from auth.sessions s where s.id=sid and s.user_id=u
 and s.created_at>now()-interval '5 minutes' and (s.not_after is null or s.not_after>now()));
end $$;
create function public.forge_recent_session(u uuid,sid uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select forge_private.recent_session(u,sid)
$$;
revoke all on function forge_private.recent_session,public.forge_recent_session from public,anon,authenticated;
grant execute on function forge_private.recent_session,public.forge_recent_session to service_role;

-- Realtime carries invalidation counters only. No conversation content,
-- filenames, report text or direct DELETE events are needed in the feed.
create table public.workspace_signals(
 user_id uuid references auth.users on delete cascade,
 topic text check(topic in ('workspace','runs','team','lab','operations','files')),
 version bigint not null default 1,
 primary key(user_id,topic)
);
alter table public.workspace_signals enable row level security;
revoke all on public.workspace_signals from public,anon,authenticated;
grant select on public.workspace_signals to authenticated;
create policy own_signals on public.workspace_signals for select to authenticated
 using(user_id=(select auth.uid()));
create function forge_private.signal_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare owner_id uuid;
begin
 if tg_op='DELETE' then owner_id:=old.user_id; else owner_id:=new.user_id; end if;
 if exists(select 1 from auth.users where id=owner_id) then
 insert into public.workspace_signals as s(user_id,topic) values(owner_id,tg_argv[0])
 on conflict(user_id,topic) do update set version=s.version+1;
 end if;
 return null;
end $$;
revoke all on function forge_private.signal_change from public,anon,authenticated;
-- Each successful conversation, preference or assignment transaction
-- changes profiles.revision once, no matter how many messages were saved.
create trigger workspace_updated after update of revision on public.profiles
 for each row execute function forge_private.signal_change('workspace');
create trigger task_updated after insert or update on public.agent_tasks
 for each row execute function forge_private.signal_change('runs');
create trigger step_updated after insert or delete on public.agent_execution_events
 for each row execute function forge_private.signal_change('runs');
create trigger team_updated after insert or delete on public.dev_team_projects
 for each row execute function forge_private.signal_change('team');
create trigger research_updated after insert or delete on public.research_projects
 for each row execute function forge_private.signal_change('lab');
create trigger workflow_updated after insert or delete on public.automation_workflows
 for each row execute function forge_private.signal_change('operations');
create trigger file_updated after insert or delete on public.attachments
 for each row execute function forge_private.signal_change('files');
do $$
begin
 if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select from pg_publication_tables where pubname='supabase_realtime'
 and schemaname='public' and tablename='workspace_signals') then
 alter publication supabase_realtime add table public.workspace_signals;
 end if;
end $$;
commit;
