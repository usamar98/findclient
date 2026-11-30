begin;

-- The scheduled backfill reads a small batch of unassessed scan records.
-- Rows leave this index as soon as their assessment has been saved.
create index if not exists leads_pending_qualification on public.leads(posted_at desc)
  where niche_id is not null and intent_score is not null and buyer_intelligence->'qualification' is null;

-- Categories are assessed from the original post by the server. Scores alone
-- cannot distinguish an employer from a freelancer advertising a service.
create or replace trigger on_lead after insert on public.leads for each row
  when (new.score_method <> 'manual' and new.buyer_intelligence #>> '{qualification,category}' = 'A')
  execute function private.lead_alert();

create or replace trigger workflow_rules_apply after insert on public.leads for each row
  when (new.score_method <> 'manual' and new.buyer_intelligence #>> '{qualification,category}' = 'A')
  execute function private.apply_lead_rules();

create or replace function public.queue_digests() returns void
language sql security invoker set search_path = '' as $$
  insert into public.notifications(user_id, kind, event_key, payload)
  select p.id, 'digest', 'digest:' || p.id || ':' || current_date, jsonb_build_object('leads', items.val)
  from public.profiles p cross join lateral (
    select jsonb_agg(x order by x.intent_score desc, x.id) as val from (
      select id, title, intent_score from public.leads
      where user_id = p.id and score_method <> 'manual' and intent_score is not null
        and posted_at between now() - interval '24 hours' and now()
        and buyer_intelligence #>> '{qualification,category}' = 'A'
        and (buyer_intelligence #>> '{availability,state}') is distinct from 'closed'
        and status in ('new', 'saved')
      order by intent_score desc, id limit 5
    ) x
  ) items where p.digest_enabled and items.val is not null
  on conflict(event_key) do nothing;
$$;

-- Keep the existing RPC signature, ownership and service-role-only grants.
-- A legacy server may still save a job without an assessment during rollout.
-- That record stays in CRM history until an assessed save is received.
create or replace function public.track_inbox_job(p_owner uuid, p_job jsonb, p_applied boolean)
returns table(id uuid, applied_at timestamptz)
language sql security invoker set search_path = '' as $$
  insert into public.leads as l(user_id, source, url, author, title, body, posted_at, budget_signal,
    status, score_method, intent_reason, applied_at, buyer_intelligence)
  select p_owner, p_job->>'source', p_job->>'url', p_job->>'author', p_job->>'title', p_job->>'excerpt',
    (p_job->>'posted_at')::timestamptz, p_job->>'compensation', 'saved', 'manual',
    'Saved from a job listing.', case when p_applied then now() end,
    case when p_job ? 'qualification' then jsonb_build_object('qualification',p_job->'qualification') end
  where not (p_job ? 'qualification') or p_job #>> '{qualification,category}' in ('A','B')
  on conflict(user_id, url) do update
    set status = case when l.status = 'new' then 'saved' else l.status end,
        applied_at = coalesce(l.applied_at, excluded.applied_at),
        buyer_intelligence = case when l.score_method = 'manual' and excluded.buyer_intelligence is not null
          then coalesce(l.buyer_intelligence,'{}'::jsonb) || excluded.buyer_intelligence
          else l.buyer_intelligence end
  returning l.id, l.applied_at;
$$;

commit;
