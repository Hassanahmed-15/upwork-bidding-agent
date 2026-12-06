-- Upwork API & MCP Terms compliance.
--  1. Data retention: Upwork-sourced job content (MCP outputs and anything derived from
--     them) is purged after 30 days. Rows are redacted in place, not deleted, so your own
--     proposals and demos (which reference the job) are kept. The Upwork job id and
--     canonical URL are retained only as references, to avoid re-importing a purged job.
--  2. Searches are user-directed only (enforced in the agent API and the agent); the
--     search_schedules table now drives reminders, not automatic searches.

alter table public.jobs add column if not exists purged_at timestamptz;

create or replace function public.purge_expired_upwork_data(p_user uuid, p_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 30)));
  v_jobs integer;
  v_analyses integer;
  v_activity integer;
  v_notifications integer;
  v_runs integer;
begin
  with expired as (
    select id from public.jobs
     where user_id = p_user and purged_at is null and discovered_at < v_cutoff
     for update
  )
  update public.jobs j set
    title = 'Job details removed after 30 days (Upwork data retention)',
    description = '',
    fixed_budget = null, hourly_min = null, hourly_max = null,
    experience_level = null, skills = '{}', category = null, duration = null, workload = null,
    client = '{}'::jsonb,
    proposals_text = null, proposals_min = null, proposals_max = null,
    interviewing_count = null, invites_sent = null, posted_at = null,
    source_data = null, filter_violations = '{}', status_reason = null,
    purged_at = now()
  from expired e
  where j.id = e.id;
  get diagnostics v_jobs = row_count;

  -- Analyses are derived from the job post and client stats: remove them.
  delete from public.job_analyses a
   using public.jobs j
   where a.job_id = j.id and j.user_id = p_user and j.purged_at is not null;
  get diagnostics v_analyses = row_count;

  -- Operational logs that quote job titles or analysis text.
  delete from public.activity_log where user_id = p_user and created_at < v_cutoff;
  get diagnostics v_activity = row_count;
  delete from public.notifications where user_id = p_user and created_at < v_cutoff;
  get diagnostics v_notifications = row_count;
  update public.agent_runs set input_summary = '', output_summary = ''
   where user_id = p_user and started_at < v_cutoff and (input_summary <> '' or output_summary <> '');
  get diagnostics v_runs = row_count;
  -- Status-change reasons can include job details.
  update public.job_status_history set reason = null where user_id = p_user and created_at < v_cutoff and reason is not null;

  return jsonb_build_object('jobs_purged', v_jobs, 'analyses_deleted', v_analyses, 'activity_deleted', v_activity,
                            'notifications_deleted', v_notifications, 'runs_redacted', v_runs, 'cutoff', v_cutoff);
end $$;

-- Dashboard: purge your own expired data (called on load so retention holds even if the Mac is offline).
create or replace function public.purge_my_expired_data()
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = 'insufficient_privilege'; end if;
  return public.purge_expired_upwork_data(auth.uid(), 30);
end $$;

-- Scheduled job: every user.
create or replace function public.purge_expired_upwork_data_all()
returns integer
language plpgsql security definer set search_path = public as $$
declare u record; n integer := 0;
begin
  for u in select id from public.users loop
    perform public.purge_expired_upwork_data(u.id, 30);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.purge_expired_upwork_data(uuid, integer) from public, anon, authenticated;
grant execute on function public.purge_expired_upwork_data(uuid, integer) to service_role;
revoke execute on function public.purge_expired_upwork_data_all() from public, anon, authenticated;
grant execute on function public.purge_expired_upwork_data_all() to service_role;
revoke execute on function public.purge_my_expired_data() from public, anon;
grant execute on function public.purge_my_expired_data() to authenticated;

-- Daily purge with pg_cron when available (Supabase provides it on all plans).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('uba-upwork-retention', '17 3 * * *', 'select public.purge_expired_upwork_data_all()');
  end if;
exception when others then
  raise notice 'pg_cron not enabled (%); retention still runs from the dashboard and the agent', sqlerrm;
end $$;

comment on table public.search_schedules is 'Search REMINDER times. Upwork API & MCP Terms allow only user-directed searches, so these times trigger a reminder, never an automatic search.';
