begin;
create table public.research_agents (
  user_id uuid primary key references auth.users on delete cascade
);
create table public.research_queue (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null,
  request_key text not null,
  payload jsonb not null,
  target text not null,
  base_version timestamptz not null,
  state text not null default 'pending' check(state in ('pending','approved','rejected')),
  submitted timestamptz not null default clock_timestamp(),
  reviewer uuid,
  reviewed timestamptz,
  unique(actor,request_key)
);
create index research_target on public.research_queue(target);
alter table public.research_agents enable row level security;
alter table public.research_queue enable row level security;
revoke all on public.research_agents, public.research_queue from public,anon,authenticated;
grant select on public.research_queue to authenticated;
create policy review_only on public.research_queue for select to authenticated using ((select public.is_site_admin()));

-- One transaction per contribution. The same key always resolves before version checks.
create function public.submit_research(entry jsonb, preview boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid := auth.uid();
  q public.research_queue;
  a public.archives;
  names text[];
  hits text[];
  slug text := entry->>'id';
  k text := entry->>'key';
  field text;
begin
  if not (public.is_site_admin() or exists(select from public.research_agents where user_id=actor_id))
    then raise insufficient_privilege; end if;
  if entry is null or jsonb_typeof(entry)<>'object' or octet_length(entry::text)>1000000
    or coalesce(slug,'') !~ '^[a-z0-9][a-z0-9-]{0,119}$'
    or coalesce(k,'') !~ '^[a-zA-Z0-9._:-]{1,150}$'
    or trim(coalesce(entry->>'name',''))='' or trim(coalesce(entry->>'body',''))=''
    or entry - array['id','key','name','en','body','expected','origin','serial','aliases','tags','related_ids','private_ids','sources','works'] <> '{}'::jsonb
    or length(entry->>'body')>200000
    or (entry ? 'serial' and (coalesce(entry->>'serial','') !~ '^0(0[1-9]|[1-7][0-9]|8[01])$'
      or trim(coalesce(entry->>'origin',''))=''))
    then raise exception 'Invalid contribution'; end if;
  foreach field in array array['id','key','name','en','body','expected','serial','origin'] loop
    if entry ? field and jsonb_typeof(entry->field)<>'string' then raise exception 'Invalid text'; end if;
  end loop;
  foreach field in array array['aliases','tags','related_ids','private_ids','sources','works'] loop
    if entry ? field and (jsonb_typeof(entry->field)<>'array' or jsonb_array_length(entry->field)>200)
      then raise exception 'Invalid list'; end if;
  end loop;

  foreach field in array array['aliases','tags','related_ids','private_ids'] loop
    if exists(select from jsonb_array_elements(entry->field) v where jsonb_typeof(v)<>'string' or length(v::text)>202) then
      raise exception 'Invalid reference';
    end if;
  end loop;
  if exists(select from jsonb_array_elements(entry->'sources') s
      where jsonb_typeof(s)<>'object' or coalesce(s->>'url','') !~ '^https://' or coalesce(s->>'label','')='')
    or exists(select from jsonb_array_elements(entry->'works') w
      where jsonb_typeof(w)<>'object' or coalesce(w->>'title','')='' or jsonb_path_exists(w,'$.plates[*].path'))
    then raise exception 'Invalid source or work'; end if;

  perform pg_advisory_xact_lock(875210);
  select * into q from public.research_queue where actor=actor_id and request_key=k;
  if found then
    -- A batch restart may need the original CAS token before exact replay.
    if preview is true and q.payload-'expected'=entry and q.payload ? 'expected' then
      return jsonb_build_object('id',q.target,'version',q.payload->>'expected','state','preview');
    end if;
    if q.payload<>entry then raise exception 'Idempotency conflict' using errcode='PT409'; end if;
    return jsonb_build_object('id',q.target,'receipt',q.id,'state',q.state,'version',q.base_version,'replay',true);
  end if;
  select array_agg(lower(trim(n))) into names from
    jsonb_array_elements_text(coalesce(entry->'aliases','[]') || jsonb_build_array(entry->>'name',entry->>'en')) n
    where trim(n)<>'';
  select array_agg(distinct ar.id) into hits from public.archives ar
    left join public.research_queue r on r.target=ar.id and r.state<>'rejected'
      and (r.actor=actor_id or r.state='approved' or public.is_site_admin())
    where ar.kind='artist' and (ar.id=slug or lower(trim(ar.name))=any(names)
      or lower(trim(ar.en))=any(names) or exists(
        select from jsonb_array_elements_text(coalesce(r.payload->'aliases','[]') ||
          jsonb_build_array(r.payload->>'name',r.payload->>'en')) n where lower(trim(n))=any(names)));
  if cardinality(hits)>1 then raise exception 'Ambiguous identity' using errcode='PT409'; end if;
  select * into a from public.archives where id=coalesce(hits[1],slug) for update;
  if found and (a.kind<>'artist' or (a.status='draft' and not public.is_site_admin()
    and not exists(select from public.research_queue where target=a.id and actor=actor_id)))
    then raise exception 'Identity requires review' using errcode='PT409'; end if;
  if preview is true then
    return jsonb_build_object('id',coalesce(a.id,slug),'version',a.updated_at,'state','preview');
  end if;
  if a.id is null then
    if entry ? 'expected' then raise exception 'Missing target' using errcode='PT409'; end if;
    insert into public.archives(id,name,en,number)
      select slug,entry->>'name',coalesce(entry->>'en',''),coalesce(max(number),0)+1
      from public.archives where kind='artist' returning * into a;
  elsif (entry->>'expected')::timestamptz is distinct from a.updated_at then
    raise exception 'Version conflict' using errcode='PT409';
  end if;
  insert into public.research_queue(actor,request_key,target,payload,base_version)
    values(actor_id,k,a.id,entry,a.updated_at) returning * into q;
  return jsonb_build_object('id',a.id,'receipt',q.id,'state',q.state,'version',a.updated_at,'replay',false);
end;
$$;

-- Admin supplies validated additions only. Never take a replacement body or a publication flag.
create function public.review_research(ticket uuid, expected timestamptz, additions jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare q public.research_queue;
begin
  if not public.is_site_admin() then raise insufficient_privilege; end if;
  select * into strict q from public.research_queue where id=ticket and state='pending' for update;
  if additions is not null then
    if exists(select from jsonb_array_elements_text(additions->'related_ids') link
      where not exists(select from public.archives where id=link and status='published')) then
      raise exception 'Private or missing reference';
    end if;
    update public.archives set
      body=concat_ws(E'\n\n',nullif(body,''),nullif(q.payload->>'body','')),
      sources=sources || coalesce(additions->'sources','[]'),
      works=works || coalesce(additions->'works','[]'),
      tags=array(select distinct unnest(tags || array(select jsonb_array_elements_text(additions->'tags')))),
      related_ids=array(select distinct unnest(related_ids || array(select jsonb_array_elements_text(additions->'related_ids')))),
      verification='pending'
      where id=q.target and updated_at=expected and created_at<=q.submitted;
    if not found then raise exception 'Reload before reviewing' using errcode='PT409'; end if;
  end if;
  update public.research_queue set reviewer=auth.uid(),reviewed=clock_timestamp(),
    state=case when additions is null then 'rejected' else 'approved' end where id=ticket;
end;
$$;
revoke all on function public.submit_research(jsonb,boolean),public.review_research(uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.submit_research(jsonb,boolean),public.review_research(uuid,timestamptz,jsonb) to authenticated;

create policy published_plates on storage.objects for select to anon,authenticated using (
  bucket_id='archive-images' and exists(select from public.archives a where a.status='published'
    and a.works @> jsonb_build_array(jsonb_build_object('plates',jsonb_build_array(jsonb_build_object('path',storage.objects.name))))));
commit;
