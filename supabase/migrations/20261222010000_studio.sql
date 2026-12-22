-- Review only. Current files plus the previous version of each changed file.
create table public.studio_projects (
 owner_id uuid not null references auth.users(id) on delete cascade,
 id text not null check(length(id) between 1 and 100),
 name text not null check(length(name) between 1 and 120),
 revision bigint not null,
 files jsonb not null,
 updated_at timestamptz not null default now(),
 primary key(owner_id,id)
);
alter table public.studio_projects enable row level security;
revoke all on public.studio_projects from public, anon, authenticated;
grant select on public.studio_projects to authenticated;
create policy studio_owner on public.studio_projects for select to authenticated using (owner_id=(select auth.uid()));

create sequence public.studio_revision;
revoke all on sequence public.studio_revision from public, anon, authenticated;
create table public.studio_limits (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 started timestamptz not null,
 writes integer not null
);
alter table public.studio_limits enable row level security;
revoke all on public.studio_limits from public, anon, authenticated;

create function public.studio_push(project_id text, title text, expected bigint, changes jsonb, remove_project boolean default false)
returns bigint language plpgsql security definer set search_path='' as $$
declare
 uid uuid := auth.uid();
 doc jsonb;
 rev bigint;
 item record;
begin
 if uid is null or expected is null or jsonb_typeof(changes) is distinct from 'object' or octet_length(changes::text)>2000000 then raise exception 'Invalid request'; end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
 insert into public.studio_limits as lim values(uid, now(), 1)
 on conflict(owner_id) do update set
 writes=case when lim.started<=now()-interval '1 minute' then 1 else lim.writes+1 end,
 started=case when lim.started<=now()-interval '1 minute' then now() else lim.started end;
 if (select writes from public.studio_limits where owner_id=uid)>30 then raise exception 'Write rate limited'; end if;
 select revision,files into rev,doc from public.studio_projects where owner_id=uid and id=project_id;
 if coalesce(rev,0)<>expected then raise exception 'Revision conflict'; end if;
 if remove_project then
 delete from public.studio_projects where owner_id=uid and id=project_id;
 return 0;
 end if;
 doc:=coalesce(doc,'{}');
 -- Server-generated revisions prevent stale writes after delete and recreate.
 rev:=nextval('public.studio_revision');
 for item in select * from jsonb_each(changes) loop
 if length(item.key) not between 1 and 200 or item.key ~ '(^|/)([.]{0,2})(/|$)|[:[:cntrl:]]' or strpos(item.key,chr(92))>0 or cardinality(string_to_array(item.key,'/'))>16 then raise exception 'Invalid path'; end if;
 if item.value='null'::jsonb then doc:=doc-item.key;
 elsif jsonb_typeof(item.value)='string' and octet_length(item.value#>>'{}')<=262144 then
 doc:=jsonb_set(doc,array[item.key],jsonb_build_object('content',item.value,'version',rev,'previous',doc->item.key->'content'));
 else raise exception 'Invalid file'; end if;
 end loop;
 if exists(select 1 from jsonb_object_keys(doc) k group by lower(k) having count(*)>1) then raise exception 'Duplicate path'; end if;
 if (select count(*) from jsonb_object_keys(doc))>120 or octet_length(doc::text)>4000000 then raise exception 'Project quota'; end if;
 insert into public.studio_projects values(uid,project_id,title,rev,doc,now())
 on conflict(owner_id,id) do update set name=excluded.name,revision=excluded.revision,files=excluded.files,updated_at=now();
 if (select count(*)>20 or sum(octet_length(files::text))>10000000 from public.studio_projects where owner_id=uid) then raise exception 'Storage quota'; end if;
 return rev;
end $$;
revoke all on function public.studio_push from public,anon;
grant execute on function public.studio_push to authenticated;
