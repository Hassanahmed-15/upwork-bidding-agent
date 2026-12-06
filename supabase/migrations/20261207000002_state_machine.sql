-- Job status state machine, enforced in the database so no client (dashboard,
-- agent, or SQL console via PostgREST) can make an invalid transition.
-- Rows mirror packages/shared/src/statuses.ts (JOB_TRANSITIONS); a test keeps them in sync.

create table public.job_status_transitions (
  from_status text not null,
  to_status text not null,
  primary key (from_status, to_status)
);

insert into public.job_status_transitions (from_status, to_status) values
  ('DISCOVERED', 'ANALYSING'),
  ('DISCOVERED', 'ARCHIVED'),
  ('DISCOVERED', 'REJECTED'),
  ('DISCOVERED', 'FAILED'),
  ('ANALYSING', 'SHORTLISTED'),
  ('ANALYSING', 'AWAITING_DEMO_APPROVAL'),
  ('ANALYSING', 'ARCHIVED'),
  ('ANALYSING', 'FAILED'),
  ('ANALYSING', 'DISCOVERED'),
  ('SHORTLISTED', 'AWAITING_DEMO_APPROVAL'),
  ('SHORTLISTED', 'ANALYSING'),
  ('SHORTLISTED', 'REJECTED'),
  ('SHORTLISTED', 'ARCHIVED'),
  ('AWAITING_DEMO_APPROVAL', 'DEMO_QUEUED'),
  ('AWAITING_DEMO_APPROVAL', 'REJECTED'),
  ('AWAITING_DEMO_APPROVAL', 'SHORTLISTED'),
  ('AWAITING_DEMO_APPROVAL', 'ANALYSING'),
  ('AWAITING_DEMO_APPROVAL', 'ARCHIVED'),
  ('REJECTED', 'AWAITING_DEMO_APPROVAL'),
  ('REJECTED', 'ARCHIVED'),
  ('DEMO_QUEUED', 'BUILDING'),
  ('DEMO_QUEUED', 'FAILED'),
  ('DEMO_QUEUED', 'AWAITING_DEMO_APPROVAL'),
  ('BUILDING', 'DEPLOYING'),
  ('BUILDING', 'FIXING'),
  ('BUILDING', 'FAILED'),
  ('DEPLOYING', 'TESTING'),
  ('DEPLOYING', 'FIXING'),
  ('DEPLOYING', 'FAILED'),
  ('TESTING', 'WRITING_PROPOSAL'),
  ('TESTING', 'FIXING'),
  ('TESTING', 'FAILED'),
  ('FIXING', 'BUILDING'),
  ('FIXING', 'DEPLOYING'),
  ('FIXING', 'FAILED'),
  ('WRITING_PROPOSAL', 'READY_FOR_REVIEW'),
  ('WRITING_PROPOSAL', 'FAILED'),
  ('READY_FOR_REVIEW', 'SUBMITTED'),
  ('READY_FOR_REVIEW', 'WRITING_PROPOSAL'),
  ('READY_FOR_REVIEW', 'DEMO_QUEUED'),
  ('READY_FOR_REVIEW', 'ARCHIVED'),
  ('SUBMITTED', 'ARCHIVED'),
  ('FAILED', 'ANALYSING'),
  ('FAILED', 'DEMO_QUEUED'),
  ('FAILED', 'WRITING_PROPOSAL'),
  ('FAILED', 'AWAITING_DEMO_APPROVAL'),
  ('FAILED', 'ARCHIVED'),
  ('ARCHIVED', 'SHORTLISTED'),
  ('ARCHIVED', 'AWAITING_DEMO_APPROVAL'),
  ('ARCHIVED', 'ANALYSING')
;

alter table public.jobs add constraint jobs_status_valid check (status in (
  'DISCOVERED', 'ANALYSING', 'SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'REJECTED', 'DEMO_QUEUED', 'BUILDING',
  'TESTING', 'FIXING', 'DEPLOYING', 'WRITING_PROPOSAL', 'READY_FOR_REVIEW', 'SUBMITTED', 'FAILED', 'ARCHIVED'));

create or replace function public.jobs_status_guard() returns trigger
language plpgsql as $$
declare
  v_reason text := nullif(current_setting('app.status_reason', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status <> 'DISCOVERED' then
      raise exception 'New jobs must start in DISCOVERED (got %)', new.status using errcode = 'check_violation';
    end if;
    new.status_changed_at := now();
    return new;
  end if;

  if new.status is distinct from old.status then
    if not exists (
      select 1 from public.job_status_transitions t where t.from_status = old.status and t.to_status = new.status
    ) then
      raise exception 'Invalid job status transition: % -> %', old.status, new.status using errcode = 'check_violation';
    end if;
    new.status_changed_at := now();
    new.status_reason := coalesce(v_reason, new.status_reason);
    if new.status = 'FAILED' then
      new.failure_reason := coalesce(new.failure_reason, v_reason, 'Unknown failure');
    elsif old.status = 'FAILED' then
      new.failure_reason := null;
    end if;
  end if;
  return new;
end $$;

create trigger jobs_status_guard
  before insert or update of status on public.jobs
  for each row execute function public.jobs_status_guard();

create or replace function public.jobs_status_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.job_status_history (job_id, user_id, from_status, to_status, reason, actor)
    values (
      new.id,
      new.user_id,
      case when tg_op = 'INSERT' then null else old.status end,
      new.status,
      coalesce(nullif(current_setting('app.status_reason', true), ''), new.status_reason),
      coalesce(nullif(current_setting('app.actor', true), ''), 'system')
    );
  end if;
  return null;
end $$;

create trigger jobs_status_history
  after insert or update of status on public.jobs
  for each row execute function public.jobs_status_history();

-- Single entry point for status changes. Callers: RPCs below (actor 'user') and the
-- agent API (actor 'agent'). p_expected_from provides optimistic concurrency.
create or replace function public.transition_job(
  p_job_id uuid,
  p_to text,
  p_reason text default null,
  p_actor text default 'system',
  p_failure_reason text default null,
  p_expected_from text default null
) returns public.jobs
language plpgsql security definer set search_path = public as $$
declare
  v_job public.jobs;
begin
  select * into v_job from public.jobs where id = p_job_id for update;
  if not found then
    raise exception 'Job % not found', p_job_id using errcode = 'no_data_found';
  end if;
  if p_expected_from is not null and v_job.status <> p_expected_from then
    raise exception 'Job % is %, expected %', p_job_id, v_job.status, p_expected_from using errcode = 'serialization_failure';
  end if;
  if v_job.status = p_to then
    return v_job;
  end if;
  perform set_config('app.status_reason', coalesce(p_reason, ''), true);
  perform set_config('app.actor', coalesce(p_actor, 'system'), true);
  update public.jobs
     set status = p_to,
         failure_reason = case when p_to = 'FAILED' then coalesce(p_failure_reason, p_reason) else failure_reason end
   where id = p_job_id
   returning * into v_job;
  perform set_config('app.status_reason', '', true);
  perform set_config('app.actor', '', true);
  return v_job;
end $$;
