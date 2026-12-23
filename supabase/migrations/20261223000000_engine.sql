-- No client-provided executable payloads. Jobs capture immutable Studio revisions.
create table public.engine_jobs (
 owner_id uuid not null, project_id text not null, id uuid not null,
 revision bigint not null, dependency uuid, created_at timestamptz not null default now(),
 state text not null default 'queued' check(state in ('queued','running','waiting','paused','completed','failed','cancelled')),
 attempts int not null default 0, available_at timestamptz not null default now(),
 metadata jsonb not null check(jsonb_typeof(metadata)='object' and octet_length(metadata::text)<=16384),
 checkpoint jsonb, events jsonb not null default '[]',
 primary key(owner_id,project_id,id),
 foreign key(owner_id,project_id) references public.studio_projects(owner_id,id) on delete cascade,
 foreign key(owner_id,project_id,dependency) references public.engine_jobs(owner_id,project_id,id),
 check(dependency is distinct from id)
);
alter table public.engine_jobs enable row level security;
revoke all on public.engine_jobs from public,anon,authenticated;
grant select on public.engine_jobs to authenticated;
create policy own_engine on public.engine_jobs for select to authenticated using(owner_id=(select auth.uid()));
create index engine_ready on public.engine_jobs(available_at,created_at) where state in ('queued','running');

create function public.engine_task(project text, job uuid, action text, expected bigint, details jsonb default '{}', parent uuid default null)
returns text language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); s text; target text;
begin
 if u is null then raise exception 'Authentication required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(u::text,0));
 select state into s from public.engine_jobs where owner_id=u and project_id=project and id=job for update;
 if action in ('enqueue','request') then
   if found then return s; end if;
   if not exists(select from public.studio_projects where owner_id=u and id=project and revision=expected) then raise exception 'Revision conflict'; end if;
   if (select count(*) from public.engine_jobs where owner_id=u)>=100 then raise exception 'Task quota'; end if;
   target:=case when action='enqueue' then 'queued' else 'waiting' end;
   insert into public.engine_jobs(owner_id,project_id,id,revision,dependency,metadata,state,events)
    values(u,project,job,expected,parent,details,target,jsonb_build_array(jsonb_build_object('state',target,'at',now())));
   return target;
 end if;
 if action='purge' and s in ('completed','failed','cancelled') then
   delete from public.engine_jobs where owner_id=u and project_id=project and id=job;
   return 'removed';
 end if;
 target:=case when action='cancel' and s in ('waiting','queued','paused','running') then 'cancelled'
  when action='pause' and s='queued' then 'paused'
  when (action='resume' and s='paused') or (action='approve' and s='waiting') then 'queued' end;
 if target is null then raise exception 'Invalid transition'; end if;
 update public.engine_jobs set state=target,events=events||jsonb_build_object('state',target,'at',now())
 where owner_id=u and project_id=project and id=job and jsonb_array_length(events)<50;
 if not found then raise exception 'Transition quota'; end if;
 return target;
end $$;
revoke all on function public.engine_task from public,anon;
grant execute on function public.engine_task to authenticated;

-- Call from a trusted scheduler. A crash before commit rolls the job back.
create function public.engine_tick() returns uuid language plpgsql security definer set search_path='' as $$
declare j public.engine_jobs; doc jsonb; final_state text;
begin
 if not pg_try_advisory_xact_lock(42311233) then return null; end if;
 select * into j from public.engine_jobs x where state in ('queued','running') and available_at<=now()
 and (dependency is null or exists(select from public.engine_jobs d where d.owner_id=x.owner_id and d.project_id=x.project_id and d.id=x.dependency and d.state in ('completed','failed','cancelled')))
 order by created_at limit 1 for update skip locked;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(j.owner_id::text,1));
 update public.engine_jobs set state='running',attempts=attempts+1,events=events||jsonb_build_object('state','running','at',now())
 where owner_id=j.owner_id and project_id=j.project_id and id=j.id;
 begin
   select files into doc from public.studio_projects where owner_id=j.owner_id and id=j.project_id and revision=j.revision;
   if doc is null or (j.dependency is not null and not exists(select from public.engine_jobs where owner_id=j.owner_id and project_id=j.project_id and id=j.dependency and state='completed')) then
     final_state:='failed'; doc:=null;
   elsif (select coalesce(sum(octet_length(checkpoint::text)),0) from public.engine_jobs where owner_id=j.owner_id)+octet_length(doc::text)>8000000 then
     final_state:='failed'; doc:=null;
   else final_state:='completed'; end if;
 exception when others then
   final_state:=case when j.attempts>=2 then 'failed' else 'queued' end; doc:=null;
 end;
 update public.engine_jobs set state=final_state,checkpoint=doc,available_at=now()+interval '30 seconds'*(1+j.attempts),
 events=events||jsonb_build_object('state',final_state,'at',clock_timestamp(),'attempt',j.attempts+1)
 where owner_id=j.owner_id and project_id=j.project_id and id=j.id;
 return j.id;
end $$;
revoke all on function public.engine_tick from public,anon,authenticated;
grant execute on function public.engine_tick to service_role;

-- Publish invalidations only. File contents and task details stay behind RLS.
create function forge_private.engine_signal() returns trigger
language plpgsql security definer set search_path='' as $$
declare u uuid;
begin
 u:=case when tg_op='DELETE' then old.owner_id else new.owner_id end;
 if exists(select from auth.users where id=u) then
   insert into public.workspace_signals as s(user_id,topic) values(u,'operations')
   on conflict(user_id,topic) do update set version=s.version+1;
 end if;
 return null;
end $$;
revoke all on function forge_private.engine_signal from public,anon,authenticated;
create trigger engine_change after insert or update or delete on public.engine_jobs
 for each row execute function forge_private.engine_signal();
