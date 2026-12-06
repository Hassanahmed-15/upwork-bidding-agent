-- Upwork Bidding Agent: core schema
-- All user data is keyed by user_id (auth.users.id) and protected by RLS (see 0003).

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Users & preferences
-- ---------------------------------------------------------------------------
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Preferences are validated by the shared zod schema (packages/shared/src/preferences.ts)
-- on every write and read; stored as one JSON document so filters can evolve without migrations.
create table public.user_preferences (
  user_id uuid primary key references public.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  portfolio_seeded boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.search_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  time_of_day text not null check (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone text not null default 'Asia/Karachi',
  enabled boolean not null default true,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, time_of_day)
);

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  upwork_job_id text,
  canonical_url text,
  url text,
  title text not null,
  description text not null default '',
  job_type text not null default 'unknown' check (job_type in ('fixed', 'hourly', 'unknown')),
  fixed_budget numeric(12, 2),
  hourly_min numeric(10, 2),
  hourly_max numeric(10, 2),
  currency text not null default 'USD',
  experience_level text check (experience_level in ('entry', 'intermediate', 'expert')),
  skills text[] not null default '{}',
  category text,
  duration text,
  workload text,
  client jsonb not null default '{}'::jsonb,
  proposals_text text,
  proposals_min integer,
  proposals_max integer,
  interviewing_count integer,
  invites_sent integer,
  posted_at timestamptz,
  source text not null check (source in ('upwork_mcp', 'manual')),
  source_data jsonb,
  discovered_at timestamptz not null default now(),
  status text not null default 'DISCOVERED',
  status_changed_at timestamptz not null default now(),
  status_reason text,
  failure_reason text,
  match_score integer check (match_score between 0 and 100),
  saved_for_later boolean not null default false,
  filter_violations text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Duplicate prevention: one row per Upwork job id, and per canonical URL.
create unique index jobs_user_upwork_id_key on public.jobs (user_id, upwork_job_id) where upwork_job_id is not null;
create unique index jobs_user_canonical_url_key on public.jobs (user_id, canonical_url) where canonical_url is not null;
create index jobs_user_status_idx on public.jobs (user_id, status, status_changed_at desc);
create index jobs_user_discovered_idx on public.jobs (user_id, discovered_at desc);
create index jobs_user_score_idx on public.jobs (user_id, match_score desc nulls last);

create table public.job_status_history (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.jobs (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  from_status text,
  to_status text not null,
  reason text,
  actor text not null default 'system',
  created_at timestamptz not null default now()
);
create index job_status_history_job_idx on public.job_status_history (job_id, created_at);

create table public.job_analyses (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  model text not null,
  score integer not null check (score between 0 and 100),
  score_breakdown jsonb not null default '{}'::jsonb,
  analysis jsonb not null,
  client_analysis jsonb,
  demo_plan jsonb,
  filter_unknowns text[] not null default '{}',
  notes text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index job_analyses_job_idx on public.job_analyses (job_id, created_at desc);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  decision text not null check (decision in ('approved', 'rejected', 'saved_for_later')),
  demo_requirements text,
  demo_plan jsonb,
  notes text,
  decided_at timestamptz not null default now()
);
create index approvals_job_idx on public.approvals (job_id, decided_at desc);

-- ---------------------------------------------------------------------------
-- Agent task queue, runs, activity
-- ---------------------------------------------------------------------------
create table public.agent_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  type text not null check (type in ('search_jobs', 'import_job', 'analyse_job', 'build_demo', 'write_proposal', 'check_integrations')),
  job_id uuid references public.jobs (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  priority integer not null default 50,
  attempts integer not null default 0,
  max_attempts integer not null default 2,
  dedupe_key text,
  run_after timestamptz not null default now(),
  claimed_by text,
  lease_expires_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  error text,
  result jsonb,
  created_by text not null default 'system',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agent_tasks_queue_idx on public.agent_tasks (user_id, status, priority desc, created_at);
create unique index agent_tasks_dedupe_key on public.agent_tasks (user_id, dedupe_key)
  where dedupe_key is not null and status in ('queued', 'running');

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  task_id uuid references public.agent_tasks (id) on delete set null,
  job_id uuid references public.jobs (id) on delete cascade,
  role text not null,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed', 'cancelled')),
  model text,
  input_summary text not null default '',
  output_summary text not null default '',
  error text,
  tokens_in integer,
  tokens_out integer,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer
);
create index agent_runs_user_idx on public.agent_runs (user_id, started_at desc);
create index agent_runs_job_idx on public.agent_runs (job_id, started_at desc);

create table public.activity_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete cascade,
  run_id uuid references public.agent_runs (id) on delete set null,
  level text not null default 'info' check (level in ('debug', 'info', 'success', 'warn', 'error')),
  source text not null default 'agent' check (source in ('agent', 'dashboard', 'system')),
  event text not null,
  message text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index activity_log_user_idx on public.activity_log (user_id, created_at desc);
create index activity_log_job_idx on public.activity_log (job_id, created_at desc);

create table public.agent_heartbeats (
  user_id uuid not null references public.users (id) on delete cascade,
  agent_id text not null,
  hostname text not null default '',
  version text not null default '',
  status text not null default 'online' check (status in ('online', 'busy', 'degraded')),
  current_task_id uuid,
  integrations jsonb not null default '{}'::jsonb,
  system jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, agent_id)
);

-- Local agent credentials: only the SHA-256 hash is stored.
create table public.agent_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null default 'MacBook agent',
  token_hash text not null unique,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table public.api_rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);

-- ---------------------------------------------------------------------------
-- Demos, GitHub, deployments, QA
-- ---------------------------------------------------------------------------
create table public.demo_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  name text not null,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,57}$'),
  stack text not null default 'nextjs',
  status text not null default 'queued' check (status in ('queued', 'planning', 'coding', 'building', 'deploying', 'testing', 'fixing', 'ready', 'failed')),
  plan jsonb,
  requirements text,
  workspace_path text,
  fix_iterations integer not null default 0,
  live_url text,
  qa_status text not null default 'pending' check (qa_status in ('pending', 'passed', 'failed', 'partial', 'error')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, job_id),
  unique (user_id, slug)
);
create index demo_projects_user_idx on public.demo_projects (user_id, updated_at desc);

create table public.demo_build_logs (
  id bigint generated always as identity primary key,
  demo_id uuid not null references public.demo_projects (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  step text not null,
  level text not null default 'info' check (level in ('debug', 'info', 'success', 'warn', 'error')),
  message text not null,
  output text,
  created_at timestamptz not null default now()
);
create index demo_build_logs_demo_idx on public.demo_build_logs (demo_id, created_at);

create table public.github_repositories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  demo_id uuid not null unique references public.demo_projects (id) on delete cascade,
  owner text not null,
  name text not null,
  full_name text generated always as (owner || '/' || name) stored,
  html_url text not null,
  default_branch text not null default 'main',
  private boolean not null default false,
  latest_commit_sha text,
  commits jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.deployments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  demo_id uuid not null references public.demo_projects (id) on delete cascade,
  provider text not null default 'cloudflare_pages',
  project_name text not null,
  provider_deployment_id text,
  url text,
  production_url text,
  status text not null default 'pending' check (status in ('pending', 'deploying', 'verifying', 'live', 'failed', 'limit_reached')),
  verified boolean not null default false,
  verified_at timestamptz,
  commit_sha text,
  build_log text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index deployments_demo_idx on public.deployments (demo_id, created_at desc);
create index deployments_user_month_idx on public.deployments (user_id, created_at);

create table public.qa_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  demo_id uuid not null references public.demo_projects (id) on delete cascade,
  deployment_id uuid references public.deployments (id) on delete set null,
  iteration integer not null default 0,
  status text not null check (status in ('pending', 'passed', 'failed', 'partial', 'error')),
  target_url text not null,
  passed jsonb not null default '[]'::jsonb,
  failed jsonb not null default '[]'::jsonb,
  skipped jsonb not null default '[]'::jsonb,
  console_errors jsonb not null default '[]'::jsonb,
  network_failures jsonb not null default '[]'::jsonb,
  broken_links jsonb not null default '[]'::jsonb,
  visual_issues jsonb not null default '[]'::jsonb,
  suggested_fixes jsonb not null default '[]'::jsonb,
  summary text not null default '',
  created_at timestamptz not null default now()
);
create index qa_results_demo_idx on public.qa_results (demo_id, created_at desc);

create table public.qa_screenshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  qa_result_id uuid not null references public.qa_results (id) on delete cascade,
  demo_id uuid not null references public.demo_projects (id) on delete cascade,
  page_path text not null,
  viewport text not null,
  storage_path text not null,
  width integer,
  height integer,
  created_at timestamptz not null default now()
);
create index qa_screenshots_result_idx on public.qa_screenshots (qa_result_id);

-- ---------------------------------------------------------------------------
-- Proposals, portfolio, notifications
-- ---------------------------------------------------------------------------
create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  demo_id uuid references public.demo_projects (id) on delete set null,
  version integer not null default 1,
  body text not null,
  edited_body text,
  suggested_bid_amount numeric(12, 2),
  suggested_bid_type text not null default 'fixed' check (suggested_bid_type in ('fixed', 'hourly')),
  suggested_timeline text not null default '',
  portfolio_links jsonb not null default '[]'::jsonb,
  demo_url text,
  model text,
  style_report jsonb,
  status text not null default 'draft' check (status in ('draft', 'copied', 'submitted', 'superseded')),
  copied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, version)
);
create index proposals_user_idx on public.proposals (user_id, created_at desc);

create table public.portfolio_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  title text not null,
  url text not null check (url ~* '^https?://'),
  description text not null default '',
  tags text[] not null default '{}',
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, url)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete cascade,
  channel text not null check (channel in ('telegram', 'dashboard')),
  event text not null,
  title text not null,
  body text not null default '',
  url text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  error text,
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['users', 'user_preferences', 'search_schedules', 'jobs', 'agent_tasks', 'demo_projects', 'github_repositories', 'proposals', 'portfolio_projects']
  loop
    execute format('create trigger %I_set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;
