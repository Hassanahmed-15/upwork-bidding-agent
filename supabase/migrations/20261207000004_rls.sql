-- Row Level Security.
-- Browser (anon key + user JWT): read own rows; write only preferences, schedules,
-- portfolio, and limited proposal/notification columns. Job status changes go through RPCs.
-- Agent: never talks to PostgREST directly; the Cloudflare Pages Function uses the
-- service role server-side after authenticating the agent token.

do $$
declare t text;
begin
  foreach t in array array[
    'users', 'user_preferences', 'search_schedules', 'jobs', 'job_status_history', 'job_analyses', 'approvals',
    'agent_tasks', 'agent_runs', 'activity_log', 'agent_heartbeats', 'agent_tokens', 'api_rate_limits',
    'demo_projects', 'demo_build_logs', 'github_repositories', 'deployments', 'qa_results', 'qa_screenshots',
    'proposals', 'portfolio_projects', 'notifications', 'job_status_transitions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on table public.%I from authenticated', t);
  end loop;
end $$;

-- Read-own policies for every user-scoped table.
do $$
declare t text;
begin
  foreach t in array array[
    'user_preferences', 'search_schedules', 'jobs', 'job_status_history', 'job_analyses', 'approvals', 'agent_tasks',
    'agent_runs', 'activity_log', 'agent_heartbeats', 'demo_projects', 'demo_build_logs', 'github_repositories',
    'deployments', 'qa_results', 'qa_screenshots', 'proposals', 'portfolio_projects', 'notifications'
  ] loop
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))', t || '_select_own', t);
  end loop;
end $$;

create policy users_select_own on public.users for select to authenticated using (id = (select auth.uid()));
grant update (display_name) on public.users to authenticated;
create policy users_update_own on public.users for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy transitions_read on public.job_status_transitions for select to authenticated using (true);

-- Preferences: user owns and edits their single row.
grant insert (user_id, data, portfolio_seeded), update (data, portfolio_seeded) on public.user_preferences to authenticated;
create policy user_preferences_insert_own on public.user_preferences for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy user_preferences_update_own on public.user_preferences for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Schedules: full CRUD on own rows.
grant insert (user_id, time_of_day, timezone, enabled), update (time_of_day, timezone, enabled), delete
  on public.search_schedules to authenticated;
create policy search_schedules_insert_own on public.search_schedules for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy search_schedules_update_own on public.search_schedules for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy search_schedules_delete_own on public.search_schedules for delete to authenticated
  using (user_id = (select auth.uid()));

-- Portfolio: full CRUD on own rows.
grant insert (user_id, title, url, description, tags, active, sort_order),
      update (title, url, description, tags, active, sort_order), delete
  on public.portfolio_projects to authenticated;
create policy portfolio_insert_own on public.portfolio_projects for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy portfolio_update_own on public.portfolio_projects for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy portfolio_delete_own on public.portfolio_projects for delete to authenticated
  using (user_id = (select auth.uid()));

-- Proposals: user may edit their draft text and mark it copied. Never anything else.
grant update (edited_body, status, copied_at) on public.proposals to authenticated;
create policy proposals_update_own on public.proposals for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and status in ('draft', 'copied', 'submitted', 'superseded'));

-- Notifications: user may mark as read.
grant update (read_at) on public.notifications to authenticated;
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Agent tokens: user can list metadata (never the hash).
revoke select on public.agent_tokens from authenticated;
grant select (id, user_id, name, token_prefix, created_at, last_used_at, revoked_at) on public.agent_tokens to authenticated;
create policy agent_tokens_select_own on public.agent_tokens for select to authenticated using (user_id = (select auth.uid()));

-- api_rate_limits: no policies; service role only.
revoke all on public.api_rate_limits from authenticated;

-- Realtime for live dashboard updates (only exists on Supabase, skipped elsewhere).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.jobs, public.agent_tasks, public.activity_log,
      public.agent_heartbeats, public.demo_projects, public.proposals;
  end if;
end $$;
