-- Reddit may use its own OAuth endpoint. Only sources that always use Exa
-- share its queue gate. The worker checks the selected provider before a read.
begin;

create or replace function public.enqueue_scans() returns int language plpgsql set search_path = '' as $$
declare queued integer;
begin
  insert into public.scan_jobs(niche_id,source,scan_hour)
  select n.id, s.value,
    case when p.fast_discovery and s.value in ('hn','bluesky','shopify')
      then date_bin(interval '10 minutes',now(),'2000-01-01'::timestamptz)
      else date_trunc('hour',now()) end
  from public.niches n join public.profiles p on p.id=n.user_id cross join lateral unnest(n.sources) s(value)
  where n.active and p.credits>0
    and not exists(select 1 from public.scan_jobs j where j.niche_id=n.id and j.source=s.value
      and j.done_at is null and j.scan_hour>=date_trunc('hour',now())-interval '6 hours')
    and not exists(select 1 from public.source_backoffs b
      where s.value <> 'reddit' and b.source=case when s.value in ('x','forums','indiehackers') then 'exa' else s.value end and b.retry_at>now())
  on conflict(niche_id,source,scan_hour) do nothing;
  get diagnostics queued=row_count;
  return queued;
end $$;

create or replace function public.start_manual_scan(p_user uuid,p_niche uuid,p_request uuid,p_limit integer)
returns uuid language plpgsql set search_path='' as $$
declare n public.niches; existing uuid;
begin
  if p_limit is null or p_limit < 1 then raise exception 'Invalid scan limit'; end if;
  perform 1 from public.profiles where id=p_user for update;
  select * into strict n from public.niches where id=p_niche and user_id=p_user;
  select id into existing from public.scan_runs where id=p_request and user_id=p_user and niche_id=p_niche and credit_limit=p_limit;
  if found then return existing; end if;
  select r.id into existing from public.scan_runs r where r.niche_id=p_niche and r.credit_limit is not null
    and exists (select 1 from public.scan_jobs j where j.run_id=r.id and j.done_at is null and j.scan_hour>now()-interval '6 hours')
    order by r.started_at desc limit 1;
  if found then return existing; end if;
  insert into public.scan_runs (id,user_id,niche_id,service,credit_limit) values(p_request,p_user,p_niche,n.skill,p_limit);
  insert into public.scan_jobs(niche_id,source,scan_hour,run_id,available_at)
    select p_niche,s,clock_timestamp(),p_request,greatest(now(),b.retry_at)
    from unnest(n.sources) s left join public.source_backoffs b
      on s <> 'reddit' and b.source=case when s in ('x','indiehackers','forums') then 'exa' else s end;
  return p_request;
end $$;

create or replace function private.claim_ready_scan_jobs(p_run uuid,p_limit integer)
returns setof public.scan_jobs language sql security invoker set search_path='' as $$
  with ready as (
    select j.id from public.scan_jobs j
    where (p_run is null or j.run_id=p_run) and j.done_at is null and j.available_at<=now()
      and j.scan_hour>=case when p_run is null then date_trunc('hour',now()) else now() end - interval '6 hours'
      and (j.source='reddit' or j.candidates is not null or not exists (
        select 1 from public.source_backoffs b where b.retry_at>now() and b.source=
          case when j.source in ('x','forums','indiehackers') then 'exa' else j.source end
      ))
    order by j.scan_hour,j.available_at,j.id for update skip locked limit p_limit
  ) update public.scan_jobs j set lease=gen_random_uuid(),available_at=now()+interval '6 minutes',attempts=j.attempts+1
    from ready where j.id=ready.id returning j.*;
$$;

commit;
