-- Daily clean-up of search results you never acted on.
-- Jobs still in DISCOVERED or ARCHIVED (including ones hidden by your filters) are deleted
-- 24 hours after discovery, as long as you never analysed them, built a demo or wrote a
-- proposal for them. Anything you worked on stays (and still follows the 24h / 30-day rules).
-- Runs as part of purge_expired_upwork_data, so the hourly pg_cron job, the agent and the
-- dashboard all apply it.

create or replace function public.clear_untouched_jobs(p_user uuid, p_older_than interval default interval '24 hours')
returns integer
language plpgsql security definer set search_path = public as $$
declare v_deleted integer;
begin
  delete from public.jobs j
   where j.user_id = p_user
     and j.status in ('DISCOVERED', 'ARCHIVED')
     and j.discovered_at < now() - greatest(coalesce(p_older_than, interval '24 hours'), interval '0')
     and not exists (select 1 from public.job_analyses a where a.job_id = j.id)
     and not exists (select 1 from public.demo_projects d where d.job_id = j.id)
     and not exists (select 1 from public.proposals p where p.job_id = j.id)
     and not exists (select 1 from public.approvals ap where ap.job_id = j.id)
     and not exists (select 1 from public.agent_tasks t where t.job_id = j.id and t.status in ('queued', 'running'));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end $$;

revoke execute on function public.clear_untouched_jobs(uuid, interval) from public, anon, authenticated;
grant execute on function public.clear_untouched_jobs(uuid, interval) to service_role;

-- Keep the existing retention logic and add the daily clear on top of it.
alter function public.purge_expired_upwork_data(uuid, integer) rename to purge_expired_upwork_data_retention;
revoke execute on function public.purge_expired_upwork_data_retention(uuid, integer) from public, anon, authenticated;
grant execute on function public.purge_expired_upwork_data_retention(uuid, integer) to service_role;

create or replace function public.purge_expired_upwork_data(p_user uuid, p_days integer default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cleared integer;
begin
  v_cleared := public.clear_untouched_jobs(p_user, interval '24 hours');
  return public.purge_expired_upwork_data_retention(p_user, p_days) || jsonb_build_object('discovered_jobs_cleared', v_cleared);
end $$;

revoke execute on function public.purge_expired_upwork_data(uuid, integer) from public, anon, authenticated;
grant execute on function public.purge_expired_upwork_data(uuid, integer) to service_role;

-- "Clear now" for the signed-in user: removes every untouched search result immediately.
create or replace function public.clear_my_discovered_jobs()
returns integer
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = 'insufficient_privilege'; end if;
  return public.clear_untouched_jobs(auth.uid(), interval '0');
end $$;

revoke execute on function public.clear_my_discovered_jobs() from public, anon;
grant execute on function public.clear_my_discovered_jobs() to authenticated;
