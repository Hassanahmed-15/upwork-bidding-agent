-- Upwork API & MCP Terms compliance (part 2).
--  §5.9: no AI scoring/ranking of job postings. Analyses no longer carry a score.
--  §8.5: data about other Upwork Users (the client's rating, spend, hires, location) may not
--        be stored beyond the 24-hour cache window without that user's consent, so client
--        details and raw MCP payloads are cleared 24 hours after discovery.
--  The 30-day hard limit for MCP outputs (§8.6) is unchanged.

alter table public.job_analyses alter column score drop not null;

create or replace function public.purge_expired_upwork_data(p_user uuid, p_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 30)));
  v_client_cutoff timestamptz := now() - interval '24 hours';
  v_clients integer;
  v_jobs integer;
  v_analyses integer;
  v_activity integer;
  v_notifications integer;
  v_runs integer;
begin
  -- 24h: client details (Upwork User Data about the client) and raw MCP payloads.
  update public.jobs
     set client = '{}'::jsonb, source_data = null
   where user_id = p_user and discovered_at < v_client_cutoff
     and (client <> '{}'::jsonb or source_data is not null);
  get diagnostics v_clients = row_count;
  update public.job_analyses set client_analysis = null
   where user_id = p_user and created_at < v_client_cutoff and client_analysis is not null;

  -- 30 days: all remaining job content.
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

  delete from public.job_analyses a
   using public.jobs j
   where a.job_id = j.id and j.user_id = p_user and j.purged_at is not null;
  get diagnostics v_analyses = row_count;

  delete from public.activity_log where user_id = p_user and created_at < v_cutoff;
  get diagnostics v_activity = row_count;
  delete from public.notifications where user_id = p_user and created_at < v_cutoff;
  get diagnostics v_notifications = row_count;
  update public.agent_runs set input_summary = '', output_summary = ''
   where user_id = p_user and started_at < v_cutoff and (input_summary <> '' or output_summary <> '');
  get diagnostics v_runs = row_count;
  update public.job_status_history set reason = null where user_id = p_user and created_at < v_cutoff and reason is not null;

  return jsonb_build_object('client_details_cleared', v_clients, 'jobs_purged', v_jobs, 'analyses_deleted', v_analyses,
                            'activity_deleted', v_activity, 'notifications_deleted', v_notifications, 'runs_redacted', v_runs);
end $$;

revoke execute on function public.purge_expired_upwork_data(uuid, integer) from public, anon, authenticated;
grant execute on function public.purge_expired_upwork_data(uuid, integer) to service_role;

-- Run hourly so the 24-hour client window is honoured closely.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('uba-upwork-retention');
    exception when others then null;
    end;
    perform cron.schedule('uba-upwork-retention', '7 * * * *', 'select public.purge_expired_upwork_data_all()');
  end if;
exception when others then
  raise notice 'pg_cron schedule not updated (%); retention still runs from the dashboard and the agent', sqlerrm;
end $$;
