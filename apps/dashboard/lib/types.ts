/**
 * Row types matching supabase/migrations. Kept hand-written (no codegen) so the
 * dashboard builds without a live database.
 */
import type {
  ClientAnalysisOutput,
  ClientInfo,
  DemoPlan,
  DemoStatus,
  DeploymentStatus,
  IntegrationKey,
  IntegrationState,
  JobAnalysisOutput,
  JobStatus,
  QaItem,
  QaStatus,
  TaskStatus,
  TaskType,
} from '@uba/shared';

export type LogLevel = 'debug' | 'info' | 'success' | 'warn' | 'error';

export interface JobRow {
  id: string;
  user_id: string;
  upwork_job_id: string | null;
  canonical_url: string | null;
  url: string | null;
  title: string;
  description: string;
  job_type: 'fixed' | 'hourly' | 'unknown';
  fixed_budget: number | null;
  hourly_min: number | null;
  hourly_max: number | null;
  currency: string;
  experience_level: 'entry' | 'intermediate' | 'expert' | null;
  skills: string[];
  category: string | null;
  duration: string | null;
  workload: string | null;
  client: ClientInfo;
  proposals_text: string | null;
  proposals_min: number | null;
  proposals_max: number | null;
  interviewing_count: number | null;
  invites_sent: number | null;
  posted_at: string | null;
  source: 'upwork_mcp' | 'manual';
  source_data: unknown;
  discovered_at: string;
  status: JobStatus;
  status_changed_at: string;
  status_reason: string | null;
  purged_at?: string | null;
  failure_reason: string | null;
  /** Legacy column; never displayed (no job scoring, Upwork API & MCP Terms §5.9). */
  match_score?: number | null;
  saved_for_later: boolean;
  filter_violations: string[];
  created_at: string;
  updated_at: string;
}

export interface JobAnalysisRow {
  id: string;
  job_id: string;
  user_id: string;
  model: string;
  /** Legacy: null for analyses created after scoring was removed. */
  score: number | null;
  score_breakdown: Record<string, unknown>;
  analysis: JobAnalysisOutput;
  /** Legacy: no longer produced or displayed. */
  client_analysis: ClientAnalysisOutput | null;
  demo_plan: DemoPlan | null;
  filter_unknowns: string[];
  notes: string[];
  created_at: string;
}

export interface JobStatusHistoryRow {
  id: number;
  job_id: string;
  from_status: JobStatus | null;
  to_status: JobStatus;
  reason: string | null;
  actor: string;
  created_at: string;
}

export interface ApprovalRow {
  id: string;
  job_id: string;
  decision: 'approved' | 'rejected' | 'saved_for_later';
  demo_requirements: string | null;
  demo_plan: DemoPlan | null;
  notes: string | null;
  decided_at: string;
}

export interface AgentTaskRow {
  id: string;
  user_id: string;
  type: TaskType;
  job_id: string | null;
  payload: Record<string, unknown>;
  status: TaskStatus;
  priority: number;
  attempts: number;
  max_attempts: number;
  dedupe_key: string | null;
  run_after: string;
  claimed_by: string | null;
  lease_expires_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
  result: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
}

export interface AgentRunRow {
  id: string;
  task_id: string | null;
  job_id: string | null;
  role: string;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  model: string | null;
  input_summary: string;
  output_summary: string;
  error: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
}

export interface ActivityRow {
  id: number;
  job_id: string | null;
  run_id: string | null;
  level: LogLevel;
  source: 'agent' | 'dashboard' | 'system';
  event: string;
  message: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface HeartbeatRow {
  user_id: string;
  agent_id: string;
  hostname: string;
  version: string;
  status: 'online' | 'busy' | 'degraded';
  current_task_id: string | null;
  integrations: Partial<Record<IntegrationKey, IntegrationState>>;
  system: Record<string, unknown>;
  started_at: string;
  last_seen_at: string;
}

export interface AgentTokenRow {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface GithubRepoRow {
  id: string;
  demo_id: string;
  owner: string;
  name: string;
  full_name: string;
  html_url: string;
  default_branch: string;
  private: boolean;
  latest_commit_sha: string | null;
  commits: { sha: string; message: string; at: string }[];
  updated_at: string;
}

export interface DemoProjectRow {
  id: string;
  job_id: string;
  name: string;
  slug: string;
  stack: string;
  status: DemoStatus;
  plan: DemoPlan | null;
  requirements: string | null;
  workspace_path: string | null;
  fix_iterations: number;
  live_url: string | null;
  qa_status: QaStatus;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface DemoBuildLogRow {
  id: number;
  demo_id: string;
  step: string;
  level: LogLevel;
  message: string;
  output: string | null;
  created_at: string;
}

export interface DeploymentRow {
  id: string;
  demo_id: string;
  provider: string;
  project_name: string;
  provider_deployment_id: string | null;
  url: string | null;
  production_url: string | null;
  status: DeploymentStatus;
  verified: boolean;
  verified_at: string | null;
  commit_sha: string | null;
  build_log: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface QaResultRow {
  id: string;
  demo_id: string;
  deployment_id: string | null;
  iteration: number;
  status: QaStatus;
  target_url: string;
  passed: QaItem[];
  failed: QaItem[];
  skipped: QaItem[];
  console_errors: QaItem[];
  network_failures: QaItem[];
  broken_links: QaItem[];
  visual_issues: QaItem[];
  suggested_fixes: string[];
  summary: string;
  created_at: string;
}

export interface QaScreenshotRow {
  id: string;
  qa_result_id: string;
  demo_id: string;
  page_path: string;
  viewport: string;
  storage_path: string;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface ProposalRow {
  id: string;
  job_id: string;
  demo_id: string | null;
  version: number;
  body: string;
  edited_body: string | null;
  suggested_bid_amount: number | null;
  suggested_bid_type: 'fixed' | 'hourly';
  suggested_timeline: string;
  portfolio_links: { title: string; url: string }[];
  demo_url: string | null;
  model: string | null;
  style_report: { fixes: string[]; warnings: string[]; wordCount: number } | null;
  status: 'draft' | 'copied' | 'submitted' | 'superseded';
  copied_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PortfolioRow {
  id: string;
  title: string;
  url: string;
  description: string;
  tags: string[];
  active: boolean;
  sort_order: number;
}

export interface ScheduleRow {
  id: string;
  time_of_day: string;
  timezone: string;
  enabled: boolean;
  last_run_at: string | null;
}

export interface NotificationRow {
  id: string;
  job_id: string | null;
  channel: 'telegram' | 'dashboard';
  event: string;
  title: string;
  body: string;
  url: string | null;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  error: string | null;
  sent_at: string | null;
  read_at: string | null;
  created_at: string;
}

export interface DashboardStats {
  total_jobs: number;
  discovered_today: number;
  shortlisted: number;
  awaiting_approval: number;
  building: number;
  deployed: number;
  proposals_ready: number;
  submitted: number;
  failed: number;
  queued_tasks: number;
  deployments_this_month: number;
}
