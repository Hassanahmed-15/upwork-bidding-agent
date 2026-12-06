-- RPC functions.
--  * "user" RPCs are called from the dashboard with the user's JWT; they check auth.uid().
--  * "service" RPCs are called only by the agent API (service role) and are not executable
--    by anon/authenticated (see grants at the bottom).

-- ---------------------------------------------------------------------------
-- New user bootstrap
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, email) values (new.id, new.email) on conflict (id) do nothing;
  insert into public.user_preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into public.search_schedules (user_id, time_of_day, timezone)
  values (new.id, '09:00', 'Asia/Karachi'), (new.id, '14:00', 'Asia/Karachi'), (new.id, '21:00', 'Asia/Karachi')
  on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function public._owned_job(p_job_id uuid) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = 'insufficient_privilege';
  end if;
  select * into v_job from public.jobs where id = p_job_id and user_id = auth.uid();
  if not found then
    raise exception 'Job not found' using errcode = 'no_data_found';
  end if;
  return v_job;
end $$;

create or replace function public._max_attempts(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  -- Note: greatest()/least() ignore NULLs, so coalesce must happen first.
  select least(greatest(coalesce(
    (select (data -> 'usage_limits' ->> 'max_task_attempts')::int from public.user_preferences where user_id = p_user),
    2), 1), 5);
$$;

create or replace function public.enqueue_task(
  p_user uuid,
  p_type text,
  p_job_id uuid default null,
  p_payload jsonb default '{}'::jsonb,
  p_dedupe_key text default null,
  p_priority integer default 50,
  p_created_by text default 'system'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  insert into public.agent_tasks (user_id, type, job_id, payload, dedupe_key, priority, created_by, max_attempts)
  values (p_user, p_type, p_job_id, coalesce(p_payload, '{}'::jsonb), p_dedupe_key, p_priority, p_created_by, public._max_attempts(p_user))
  on conflict (user_id, dedupe_key) where dedupe_key is not null and status in ('queued', 'running') do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.agent_tasks
     where user_id = p_user and dedupe_key = p_dedupe_key and status in ('queued', 'running')
     limit 1;
  end if;
  return v_id;
end $$;

create or replace function public._log(p_user uuid, p_job uuid, p_level text, p_event text, p_message text, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.activity_log (user_id, job_id, level, source, event, message, details)
  values (p_user, p_job, p_level, 'dashboard', p_event, p_message, coalesce(p_details, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- User RPCs: approval workflow
-- ---------------------------------------------------------------------------

-- The ONLY path that queues a demo build. Requires an explicit user action.
create or replace function public.approve_job(p_job_id uuid, p_demo_requirements text default null, p_demo_plan jsonb default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_job public.jobs := public._owned_job(p_job_id);
  v_task uuid;
begin
  if v_job.status in ('SHORTLISTED', 'REJECTED', 'ARCHIVED') then
    perform public.transition_job(p_job_id, 'AWAITING_DEMO_APPROVAL', 'Moved to approval by user', 'user');
    v_job.status := 'AWAITING_DEMO_APPROVAL';
  end if;
  if v_job.status <> 'AWAITING_DEMO_APPROVAL' then
    raise exception 'Job must be awaiting demo approval (currently %)', v_job.status using errcode = 'check_violation';
  end if;
  if p_demo_requirements is not null and length(p_demo_requirements) > 20000 then
    raise exception 'Demo requirements are too long' using errcode = 'check_violation';
  end if;

  insert into public.approvals (job_id, user_id, decision, demo_requirements, demo_plan)
  values (p_job_id, v_job.user_id, 'approved', p_demo_requirements, p_demo_plan);

  perform public.transition_job(p_job_id, 'DEMO_QUEUED', 'Demo approved by user', 'user');
  update public.jobs set saved_for_later = false where id = p_job_id;

  v_task := public.enqueue_task(v_job.user_id, 'build_demo', p_job_id, '{}'::jsonb, 'build_demo:' || p_job_id, 70, 'user');
  perform public._log(v_job.user_id, p_job_id, 'success', 'demo_approved', 'Demo approved: ' || v_job.title, jsonb_build_object('task_id', v_task));
  return v_task;
end $$;

create or replace function public.reject_job(p_job_id uuid, p_notes text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  insert into public.approvals (job_id, user_id, decision, notes) values (p_job_id, v_job.user_id, 'rejected', p_notes);
  perform public.transition_job(p_job_id, 'REJECTED', coalesce(p_notes, 'Rejected by user'), 'user');
  -- Cancel any queued work for this job.
  update public.agent_tasks set status = 'cancelled', finished_at = now(), error = 'Job rejected'
   where job_id = p_job_id and status = 'queued';
  perform public._log(v_job.user_id, p_job_id, 'info', 'job_rejected', 'Rejected: ' || v_job.title);
end $$;

create or replace function public.save_job_for_later(p_job_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  insert into public.approvals (job_id, user_id, decision) values (p_job_id, v_job.user_id, 'saved_for_later');
  if v_job.status <> 'SHORTLISTED' then
    perform public.transition_job(p_job_id, 'SHORTLISTED', 'Saved for later by user', 'user');
  end if;
  update public.jobs set saved_for_later = true where id = p_job_id;
  perform public._log(v_job.user_id, p_job_id, 'info', 'job_saved', 'Saved for later: ' || v_job.title);
end $$;

create or replace function public.request_job_approval(p_job_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  perform public.transition_job(p_job_id, 'AWAITING_DEMO_APPROVAL', 'Moved to approval queue by user', 'user');
end $$;

create or replace function public.archive_job(p_job_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  perform public.transition_job(p_job_id, 'ARCHIVED', coalesce(p_reason, 'Archived by user'), 'user');
  update public.agent_tasks set status = 'cancelled', finished_at = now(), error = 'Job archived'
   where job_id = p_job_id and status = 'queued';
end $$;

create or replace function public.mark_job_submitted(p_job_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  perform public.transition_job(p_job_id, 'SUBMITTED', 'Proposal submitted manually on Upwork', 'user');
  update public.proposals set status = 'submitted' where job_id = p_job_id and status in ('draft', 'copied');
  perform public._log(v_job.user_id, p_job_id, 'success', 'proposal_submitted', 'Marked as submitted: ' || v_job.title);
end $$;

create or replace function public.reanalyse_job(p_job_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  if v_job.status not in ('DISCOVERED', 'SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'ARCHIVED', 'FAILED') then
    raise exception 'Cannot re-analyse a job in status %', v_job.status using errcode = 'check_violation';
  end if;
  return public.enqueue_task(v_job.user_id, 'analyse_job', p_job_id, '{"force": true}'::jsonb, 'analyse_job:' || p_job_id, 60, 'user');
end $$;

-- Retry a failed job from the right stage: demo pipeline if it was approved, otherwise analysis.
create or replace function public.retry_job(p_job_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_job public.jobs := public._owned_job(p_job_id);
  v_approved boolean;
  v_has_demo_ready boolean;
begin
  if v_job.status <> 'FAILED' then
    raise exception 'Only failed jobs can be retried (currently %)', v_job.status using errcode = 'check_violation';
  end if;
  select exists (select 1 from public.approvals where job_id = p_job_id and decision = 'approved') into v_approved;
  select exists (select 1 from public.demo_projects where job_id = p_job_id and status = 'ready') into v_has_demo_ready;
  if v_has_demo_ready then
    perform public.transition_job(p_job_id, 'WRITING_PROPOSAL', 'Retry proposal by user', 'user');
    return public.enqueue_task(v_job.user_id, 'write_proposal', p_job_id, '{}'::jsonb, 'write_proposal:' || p_job_id, 60, 'user');
  elsif v_approved then
    perform public.transition_job(p_job_id, 'DEMO_QUEUED', 'Retry demo by user', 'user');
    return public.enqueue_task(v_job.user_id, 'build_demo', p_job_id, '{"retry": true}'::jsonb, 'build_demo:' || p_job_id, 70, 'user');
  else
    return public.enqueue_task(v_job.user_id, 'analyse_job', p_job_id, '{"force": true}'::jsonb, 'analyse_job:' || p_job_id, 60, 'user');
  end if;
end $$;

create or replace function public.regenerate_proposal(p_job_id uuid, p_instructions text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_job public.jobs := public._owned_job(p_job_id);
begin
  if v_job.status <> 'READY_FOR_REVIEW' then
    raise exception 'Proposals can be regenerated once the job is ready for review' using errcode = 'check_violation';
  end if;
  perform public.transition_job(p_job_id, 'WRITING_PROPOSAL', 'Proposal regeneration requested', 'user');
  return public.enqueue_task(v_job.user_id, 'write_proposal', p_job_id,
    jsonb_build_object('instructions', left(coalesce(p_instructions, ''), 2000)), 'write_proposal:' || p_job_id, 60, 'user');
end $$;

-- Manual import fallback (when MCP search is unavailable or for a specific job).
create or replace function public.import_manual_job(
  p_url text,
  p_title text,
  p_description text,
  p_job_type text default 'unknown',
  p_fixed_budget numeric default null,
  p_hourly_min numeric default null,
  p_hourly_max numeric default null,
  p_skills text[] default '{}',
  p_client_country text default null,
  p_upwork_job_id text default null,
  p_canonical_url text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Title is required' using errcode = 'check_violation'; end if;
  if length(p_title) > 500 or length(coalesce(p_description, '')) > 50000 then
    raise exception 'Title or description too long' using errcode = 'check_violation';
  end if;
  if p_url is not null and p_url !~* '^https://([a-z0-9-]+\.)*upwork\.com/' then
    raise exception 'Job URL must be an https://www.upwork.com link' using errcode = 'check_violation';
  end if;
  if p_job_type not in ('fixed', 'hourly', 'unknown') then
    raise exception 'Invalid job type' using errcode = 'check_violation';
  end if;

  select id into v_id from public.jobs
   where user_id = v_user
     and ((p_upwork_job_id is not null and upwork_job_id = p_upwork_job_id)
       or (p_canonical_url is not null and canonical_url = p_canonical_url))
   limit 1;
  if v_id is not null then
    raise exception 'This job is already in your list' using errcode = 'unique_violation', detail = v_id::text;
  end if;

  insert into public.jobs (user_id, upwork_job_id, canonical_url, url, title, description, job_type, fixed_budget,
                           hourly_min, hourly_max, skills, client, source, source_data)
  values (v_user, p_upwork_job_id, p_canonical_url, p_url, trim(p_title), coalesce(p_description, ''), p_job_type,
          p_fixed_budget, p_hourly_min, p_hourly_max, coalesce(p_skills, '{}'),
          case when p_client_country is null then '{}'::jsonb else jsonb_build_object('country', p_client_country) end,
          'manual', jsonb_build_object('imported_via', 'dashboard'))
  returning id into v_id;

  perform public.enqueue_task(v_user, 'import_job', v_id, '{}'::jsonb, 'import_job:' || v_id, 60, 'user');
  perform public._log(v_user, v_id, 'info', 'job_imported', 'Imported manually: ' || trim(p_title));
  return v_id;
end $$;

create or replace function public.run_search_now()
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = 'insufficient_privilege'; end if;
  perform public._log(v_user, null, 'info', 'search_requested', 'Manual job search requested');
  return public.enqueue_task(v_user, 'search_jobs', null, '{"trigger": "manual"}'::jsonb, 'search_jobs', 40, 'user');
end $$;

create or replace function public.check_integrations_now()
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = 'insufficient_privilege'; end if;
  return public.enqueue_task(v_user, 'check_integrations', null, '{}'::jsonb, 'check_integrations', 90, 'user');
end $$;

create or replace function public.cancel_task(p_task_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.agent_tasks set status = 'cancelled', finished_at = now(), error = 'Cancelled by user'
   where id = p_task_id and user_id = auth.uid() and status = 'queued';
end $$;

-- ---------------------------------------------------------------------------
-- Agent tokens (plaintext returned exactly once; only the hash is stored)
-- ---------------------------------------------------------------------------
create or replace function public.create_agent_token(p_name text default 'MacBook agent')
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_token text;
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = 'insufficient_privilege'; end if;
  -- 2 x UUIDv4 = 244 bits of CSPRNG entropy.
  v_token := 'uba_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.agent_tokens (user_id, name, token_hash, token_prefix)
  values (v_user, left(coalesce(nullif(trim(p_name), ''), 'MacBook agent'), 100),
          encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(v_token, 10));
  perform public._log(v_user, null, 'info', 'agent_token_created', 'Agent token created: ' || left(v_token, 10) || '…');
  return v_token;
end $$;

create or replace function public.revoke_agent_token(p_token_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.agent_tokens set revoked_at = now() where id = p_token_id and user_id = auth.uid() and revoked_at is null;
end $$;

-- ---------------------------------------------------------------------------
-- Dashboard stats
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_stats()
returns jsonb
language sql stable security definer set search_path = public as $$
  with j as (select status, discovered_at from public.jobs where user_id = auth.uid())
  select jsonb_build_object(
    'total_jobs', (select count(*) from j),
    'discovered_today', (select count(*) from j where discovered_at > now() - interval '24 hours'),
    'shortlisted', (select count(*) from j where status = 'SHORTLISTED'),
    'awaiting_approval', (select count(*) from j where status = 'AWAITING_DEMO_APPROVAL'),
    'building', (select count(*) from j where status in ('DEMO_QUEUED', 'BUILDING', 'FIXING', 'DEPLOYING', 'TESTING')),
    'deployed', (select count(*) from public.demo_projects d where d.user_id = auth.uid() and d.live_url is not null),
    'proposals_ready', (select count(*) from j where status = 'READY_FOR_REVIEW'),
    'submitted', (select count(*) from j where status = 'SUBMITTED'),
    'failed', (select count(*) from j where status = 'FAILED')
      + (select count(*) from public.agent_tasks t where t.user_id = auth.uid() and t.status = 'failed'
           and t.job_id is null and t.finished_at > now() - interval '7 days'),
    'queued_tasks', (select count(*) from public.agent_tasks t where t.user_id = auth.uid() and t.status = 'queued'),
    'deployments_this_month', (select count(*) from public.deployments d where d.user_id = auth.uid()
           and d.created_at >= date_trunc('month', now()))
  );
$$;

-- ---------------------------------------------------------------------------
-- Service RPCs (agent API only)
-- ---------------------------------------------------------------------------

-- Authenticate an agent token hash and apply a per-token, per-minute rate limit.
create or replace function public.agent_authenticate(p_token_hash text, p_limit_per_minute integer default 240)
returns table (user_id uuid, token_id uuid, allowed boolean, request_count integer)
language plpgsql security definer set search_path = public as $$
declare
  v_tok public.agent_tokens;
  v_count integer;
begin
  select * into v_tok from public.agent_tokens t where t.token_hash = p_token_hash and t.revoked_at is null;
  if not found then return; end if;
  insert into public.api_rate_limits as r (key, window_start, count)
  values ('agent:' || v_tok.id, date_trunc('minute', now()), 1)
  on conflict (key, window_start) do update set count = r.count + 1
  returning r.count into v_count;
  if v_tok.last_used_at is null or v_tok.last_used_at < now() - interval '1 minute' then
    update public.agent_tokens set last_used_at = now() where id = v_tok.id;
  end if;
  if random() < 0.01 then
    delete from public.api_rate_limits where window_start < now() - interval '1 hour';
  end if;
  return query select v_tok.user_id, v_tok.id, v_count <= p_limit_per_minute, v_count;
end $$;

create or replace function public.claim_agent_task(p_user uuid, p_agent_id text, p_types text[] default null, p_lease_seconds integer default 1800)
returns setof public.agent_tasks
language plpgsql security definer set search_path = public as $$
declare v_task public.agent_tasks;
begin
  -- Recover tasks whose lease expired (agent crashed or the Mac slept mid-task).
  update public.agent_tasks
     set status = case when attempts >= max_attempts then 'failed' else 'queued' end,
         finished_at = case when attempts >= max_attempts then now() else null end,
         error = 'Lease expired (agent stopped responding) after attempt ' || attempts,
         claimed_by = null, lease_expires_at = null
   where user_id = p_user and status = 'running' and lease_expires_at < now();

  select * into v_task from public.agent_tasks
   where user_id = p_user and status = 'queued' and run_after <= now()
     and (p_types is null or type = any (p_types))
   order by priority desc, created_at
   for update skip locked
   limit 1;
  if not found then return; end if;

  update public.agent_tasks
     set status = 'running', claimed_by = p_agent_id, attempts = attempts + 1, started_at = now(),
         lease_expires_at = now() + make_interval(secs => p_lease_seconds), error = null
   where id = v_task.id
   returning * into v_task;
  return next v_task;
end $$;

-- Insert or refresh discovered jobs, deduplicated by Upwork id or canonical URL.
-- Never overwrites status; refreshes volatile fields (proposal counts, client stats).
create or replace function public.upsert_jobs(p_user uuid, p_jobs jsonb)
returns table (id uuid, created boolean)
language plpgsql security definer set search_path = public as $$
declare
  j jsonb;
  v_id uuid;
begin
  for j in select * from jsonb_array_elements(p_jobs) loop
    v_id := null;
    select x.id into v_id from public.jobs x
     where x.user_id = p_user
       and ((j ->> 'upwork_job_id' is not null and x.upwork_job_id = j ->> 'upwork_job_id')
         or (j ->> 'canonical_url' is not null and x.canonical_url = j ->> 'canonical_url'))
     limit 1;
    if v_id is not null then
      update public.jobs set
        proposals_text = coalesce(j ->> 'proposals_text', proposals_text),
        proposals_min = coalesce((j ->> 'proposals_min')::int, proposals_min),
        proposals_max = coalesce((j ->> 'proposals_max')::int, proposals_max),
        interviewing_count = coalesce((j ->> 'interviewing_count')::int, interviewing_count),
        invites_sent = coalesce((j ->> 'invites_sent')::int, invites_sent),
        client = case when j -> 'client' is not null and j -> 'client' <> '{}'::jsonb then client || (j -> 'client') else client end,
        source_data = coalesce(j -> 'source_data', source_data)
      where jobs.id = v_id;
      id := v_id; created := false;
    else
      insert into public.jobs (user_id, upwork_job_id, canonical_url, url, title, description, job_type, fixed_budget,
        hourly_min, hourly_max, currency, experience_level, skills, category, duration, workload, client,
        proposals_text, proposals_min, proposals_max, interviewing_count, invites_sent, posted_at, source, source_data)
      values (
        p_user, j ->> 'upwork_job_id', j ->> 'canonical_url', j ->> 'url', j ->> 'title', coalesce(j ->> 'description', ''),
        coalesce(j ->> 'job_type', 'unknown'), (j ->> 'fixed_budget')::numeric, (j ->> 'hourly_min')::numeric,
        (j ->> 'hourly_max')::numeric, coalesce(j ->> 'currency', 'USD'), j ->> 'experience_level',
        coalesce(array(select jsonb_array_elements_text(j -> 'skills')), '{}'), j ->> 'category', j ->> 'duration',
        j ->> 'workload', coalesce(j -> 'client', '{}'::jsonb), j ->> 'proposals_text', (j ->> 'proposals_min')::int,
        (j ->> 'proposals_max')::int, (j ->> 'interviewing_count')::int, (j ->> 'invites_sent')::int,
        (j ->> 'posted_at')::timestamptz, j ->> 'source', j -> 'source_data')
      returning jobs.id into v_id;
      id := v_id; created := true;
    end if;
    return next;
  end loop;
end $$;

create or replace function public.agent_usage(p_user uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'deployments_this_month', (select count(*) from public.deployments where user_id = p_user and created_at >= date_trunc('month', now())),
    'demos_today', (select count(*) from public.agent_tasks where user_id = p_user and type = 'build_demo'
                      and started_at >= now() - interval '24 hours' and attempts = 1),
    'analyses_today', (select count(*) from public.job_analyses where user_id = p_user and created_at >= now() - interval '24 hours'),
    'demo_projects', (select count(*) from public.demo_projects where user_id = p_user)
  );
$$;

-- ---------------------------------------------------------------------------
-- Grants: user RPCs to authenticated only; service RPCs to service_role only.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;

do $$
declare f text;
begin
  foreach f in array array[
    'approve_job(uuid, text, jsonb)', 'reject_job(uuid, text)', 'save_job_for_later(uuid)', 'request_job_approval(uuid)',
    'archive_job(uuid, text)', 'mark_job_submitted(uuid)', 'reanalyse_job(uuid)', 'retry_job(uuid)',
    'regenerate_proposal(uuid, text)',
    'import_manual_job(text, text, text, text, numeric, numeric, numeric, text[], text, text, text)',
    'run_search_now()', 'check_integrations_now()', 'cancel_task(uuid)', 'create_agent_token(text)',
    'revoke_agent_token(uuid)', 'dashboard_stats()'
  ] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;

  foreach f in array array[
    'transition_job(uuid, text, text, text, text, text)', 'enqueue_task(uuid, text, uuid, jsonb, text, integer, text)',
    '_log(uuid, uuid, text, text, text, jsonb)', '_owned_job(uuid)', '_max_attempts(uuid)',
    'agent_authenticate(text, integer)', 'claim_agent_task(uuid, text, text[], integer)', 'upsert_jobs(uuid, jsonb)',
    'agent_usage(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
