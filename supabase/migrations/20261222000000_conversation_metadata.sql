-- Additive migration for Phase 3B conversation metadata (pinned, project).
-- Depends on 20261221162439_forge_web.sql.
-- Safe and non-destructive: adds nullable/defaulted columns, one index, and
-- updates forge_save / forge_read / forge_private.save_own with explicit column
-- lists and strict auth.uid() isolation preserved.

begin;

alter table public.conversations
  add column if not exists pinned boolean not null default false,
  add column if not exists project text check (project is null or char_length(project) <= 80);

create index if not exists conversation_pinned_recent
  on public.conversations(user_id, pinned desc, updated_at desc);

create or replace function public.forge_save(u uuid, expected bigint, value jsonb, importing boolean)
returns bigint
language plpgsql security invoker set search_path='' as $$
declare rev bigint; c jsonb; was_imported boolean;
begin
  insert into public.profiles(user_id) values(u) on conflict do nothing;
  select revision,imported into rev,was_imported from public.profiles where user_id=u for update;
  if rev<>expected or (importing and was_imported) then return -1; end if;

  update public.profiles
  set name=value->>'name', revision=rev+1, imported=imported or importing, active_at=now()
  where user_id=u;

  insert into public.preferences(user_id,theme,language,instructions,share_context)
  values(
    u,
    value->>'theme',
    coalesce(value->>'language','English'),
    coalesce(value->>'instructions',''),
    coalesce((value->>'shareContext')::boolean,true)
  )
  on conflict(user_id) do update set
    theme=excluded.theme,
    language=excluded.language,
    instructions=excluded.instructions,
    share_context=excluded.share_context;

  delete from public.agent_assignments where user_id=u and not exists(
    select from jsonb_array_elements(value->'tasks') x where x->>'id'=id
  );
  insert into public.agent_assignments as a(user_id,id,body,position)
  select u,x->>'id',x,n from jsonb_array_elements(value->'tasks') with ordinality v(x,n)
  on conflict(user_id,id) do update set body=excluded.body, position=excluded.position
  where a.body<>excluded.body or a.position<>excluded.position;

  delete from public.conversations where user_id=u and not exists(
    select from jsonb_array_elements(value->'conversations') x where x->>'id'=id
  );
  for c in select * from jsonb_array_elements(value->'conversations') loop
    insert into public.conversations(user_id,id,title,mode,updated_at,pinned,project)
    values(
      u,
      c->>'id',
      c->>'title',
      c->>'mode',
      (c->>'updatedAt')::bigint,
      coalesce((c->>'pinned')::boolean,false),
      nullif(btrim(c->>'project'),'')
    )
    on conflict(user_id,id) do update set
      title=excluded.title,
      updated_at=excluded.updated_at,
      mode=excluded.mode,
      pinned=excluded.pinned,
      project=excluded.project;

    delete from public.messages where user_id=u and conversation_id=c->>'id' and not exists(
      select from jsonb_array_elements(c->'messages') x where x->>'id'=id
    );
    insert into public.messages as m(user_id,conversation_id,id,position,body)
    select u,c->>'id',x->>'id',n,x from jsonb_array_elements(c->'messages') with ordinality a(x,n)
    on conflict(user_id,conversation_id,id) do update set body=excluded.body, position=excluded.position
    where m.body<>excluded.body or m.position<>excluded.position;
  end loop;

  return rev+1;
end $$;

create or replace function public.forge_read(u uuid, known bigint)
returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when p.revision=known then jsonb_build_object('revision',known) else
    jsonb_build_object(
      'revision', p.revision,
      'imported', p.imported,
      'state', jsonb_build_object(
        'name', p.name,
        'theme', f.theme,
        'language', f.language,
        'instructions', f.instructions,
        'shareContext', f.share_context,
        'tasks', coalesce((select jsonb_agg(body order by position) from public.agent_assignments where user_id=u),'[]'),
        'conversations', coalesce((
          select jsonb_agg(
            (
              jsonb_build_object(
                'id', c.id,
                'title', c.title,
                'mode', c.mode,
                'updatedAt', c.updated_at,
                'pinned', c.pinned,
                'messages', coalesce((
                  select jsonb_agg(body order by position)
                  from public.messages
                  where user_id=u and conversation_id=c.id
                ),'[]')
              ) || case
                when c.project is not null then jsonb_build_object('project', c.project)
                else '{}'::jsonb
              end
            )
            order by c.pinned desc, c.updated_at desc
          )
          from public.conversations c where c.user_id=u
        ),'[]')
      )
    )
  end
  from public.profiles p
  join public.preferences f using(user_id)
  where p.user_id=u
$$;

create or replace function forge_private.save_own(expected bigint, value jsonb, importing boolean)
returns bigint
language plpgsql security definer set search_path='' as $$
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

  if exists(
    select 1 from jsonb_array_elements(value->'conversations') c
    where jsonb_typeof(c->'id') is distinct from 'string'
    or length(c->>'id') not between 1 and 128
    or jsonb_typeof(c->'title') is distinct from 'string'
    or length(c->>'title') not between 1 and 512
    or coalesce(c->>'mode','') not in ('assistant','agent')
    or (c ? 'pinned' and jsonb_typeof(c->'pinned') is distinct from 'boolean')
    or (c ? 'project' and (jsonb_typeof(c->'project') is distinct from 'string' or length(c->>'project')>80))
    or jsonb_typeof(c->'messages') is distinct from 'array'
    or jsonb_array_length(c->'messages')>2000
    or exists(
      select 1 from jsonb_array_elements(c->'messages') m
      where jsonb_typeof(m->'content') is distinct from 'string' or length(m->>'content')>64000
      or jsonb_typeof(m->'id') is distinct from 'string' or length(m->>'id') not between 1 and 128
      or jsonb_typeof(m->'createdAt') is distinct from 'number'
      or coalesce(m->>'role','') not in ('assistant','user')
      or (m ? 'attachments' and jsonb_typeof(m->'attachments') is distinct from 'array')
      or (m ? 'fileIds' and jsonb_typeof(m->'fileIds') is distinct from 'array')
    )
  )
  or exists(
    select 1 from jsonb_array_elements(value->'tasks') t
    where jsonb_typeof(t->'id') is distinct from 'string' or length(t->>'id') not between 1 and 128
    or jsonb_typeof(t->'title') is distinct from 'string' or length(t->>'title') not between 1 and 512
    or jsonb_typeof(t->'owner') is distinct from 'string' or jsonb_typeof(t->'done') is distinct from 'boolean'
  )
  then raise exception 'Invalid workspace records'; end if;

  return public.forge_save(owner_id,expected,value,importing);
end $$;

revoke execute on function public.forge_save(uuid,bigint,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.forge_save(uuid,bigint,jsonb,boolean) to service_role;
grant execute on function public.forge_read(uuid,bigint) to authenticated,service_role;
revoke all on function forge_private.save_own(bigint,jsonb,boolean) from public,anon,authenticated;
grant execute on function forge_private.save_own(bigint,jsonb,boolean) to authenticated;

commit;
