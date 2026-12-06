/**
 * Job lifecycle state machine.
 *
 * This is the single source of truth for allowed transitions. The SQL migration
 * (supabase/migrations/0002_state_machine.sql) seeds the same table, and
 * supabase/tests/migrations.test.ts asserts the two stay identical.
 */
export const JOB_STATUSES = [
  'DISCOVERED',
  'ANALYSING',
  'SHORTLISTED',
  'AWAITING_DEMO_APPROVAL',
  'REJECTED',
  'DEMO_QUEUED',
  'BUILDING',
  'TESTING',
  'FIXING',
  'DEPLOYING',
  'WRITING_PROPOSAL',
  'READY_FOR_REVIEW',
  'SUBMITTED',
  'FAILED',
  'ARCHIVED',
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * Pipeline after approval:
 *   DEMO_QUEUED -> BUILDING -> DEPLOYING -> TESTING -> WRITING_PROPOSAL -> READY_FOR_REVIEW
 * with a bounded repair loop TESTING -> FIXING -> BUILDING -> DEPLOYING -> TESTING.
 * QA runs against the *deployed* site, so DEPLOYING precedes TESTING.
 */
export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  DISCOVERED: ['ANALYSING', 'ARCHIVED', 'REJECTED', 'FAILED'],
  ANALYSING: ['SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'ARCHIVED', 'FAILED', 'DISCOVERED'],
  SHORTLISTED: ['AWAITING_DEMO_APPROVAL', 'ANALYSING', 'REJECTED', 'ARCHIVED'],
  AWAITING_DEMO_APPROVAL: ['DEMO_QUEUED', 'REJECTED', 'SHORTLISTED', 'ANALYSING', 'ARCHIVED'],
  REJECTED: ['AWAITING_DEMO_APPROVAL', 'ARCHIVED'],
  DEMO_QUEUED: ['BUILDING', 'FAILED', 'AWAITING_DEMO_APPROVAL'],
  BUILDING: ['DEPLOYING', 'FIXING', 'FAILED'],
  DEPLOYING: ['TESTING', 'FIXING', 'FAILED'],
  TESTING: ['WRITING_PROPOSAL', 'FIXING', 'FAILED'],
  FIXING: ['BUILDING', 'DEPLOYING', 'FAILED'],
  WRITING_PROPOSAL: ['READY_FOR_REVIEW', 'FAILED'],
  READY_FOR_REVIEW: ['SUBMITTED', 'WRITING_PROPOSAL', 'DEMO_QUEUED', 'ARCHIVED'],
  SUBMITTED: ['ARCHIVED'],
  FAILED: ['ANALYSING', 'DEMO_QUEUED', 'WRITING_PROPOSAL', 'AWAITING_DEMO_APPROVAL', 'ARCHIVED'],
  ARCHIVED: ['SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'ANALYSING'],
};

export class InvalidTransitionError extends Error {
  readonly from: JobStatus;
  readonly to: JobStatus;
  constructor(from: JobStatus, to: JobStatus) {
    super(`Invalid job status transition: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.to = to;
  }
}

export function isJobStatus(value: unknown): value is JobStatus {
  return typeof value === 'string' && (JOB_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** Statuses where the local agent is actively working on the job. */
export const ACTIVE_PIPELINE_STATUSES: readonly JobStatus[] = [
  'ANALYSING',
  'DEMO_QUEUED',
  'BUILDING',
  'DEPLOYING',
  'TESTING',
  'FIXING',
  'WRITING_PROPOSAL',
];

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  DISCOVERED: 'Discovered',
  ANALYSING: 'Analysing',
  SHORTLISTED: 'Shortlisted',
  AWAITING_DEMO_APPROVAL: 'Awaiting demo approval',
  REJECTED: 'Rejected',
  DEMO_QUEUED: 'Demo queued',
  BUILDING: 'Building',
  TESTING: 'Testing',
  FIXING: 'Fixing',
  DEPLOYING: 'Deploying',
  WRITING_PROPOSAL: 'Writing proposal',
  READY_FOR_REVIEW: 'Ready for review',
  SUBMITTED: 'Submitted',
  FAILED: 'Failed',
  ARCHIVED: 'Archived',
};

export const TASK_TYPES = [
  'search_jobs',
  'import_job',
  'analyse_job',
  'build_demo',
  'write_proposal',
  'check_integrations',
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

/**
 * Upwork's API & MCP Terms allow searches only as a specific, user-directed task, not
 * scheduled or continuous monitoring. A search task must carry one of these triggers:
 * 'manual' = dashboard "Run search now", 'cli' = `npm run agent -- search:now`.
 */
export const USER_DIRECTED_SEARCH_TRIGGERS = ['manual', 'cli'] as const;
export const UPWORK_DATA_RETENTION_DAYS = 30;

export const TASK_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const DEMO_STATUSES = [
  'queued',
  'planning',
  'coding',
  'building',
  'deploying',
  'testing',
  'fixing',
  'ready',
  'failed',
] as const;
export type DemoStatus = (typeof DEMO_STATUSES)[number];

export const QA_STATUSES = ['pending', 'passed', 'failed', 'partial', 'error'] as const;
export type QaStatus = (typeof QA_STATUSES)[number];

export const DEPLOYMENT_STATUSES = ['pending', 'deploying', 'verifying', 'live', 'failed', 'limit_reached'] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];

export const AGENT_ROLES = [
  'job_discovery',
  'job_analyst',
  'client_analyst',
  'website_planner',
  'website_coder',
  'qa',
  'proposal_writer',
  'github',
  'deployer',
  'notifier',
  'scheduler',
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/** Roles that call an LLM and therefore have a configurable model. */
export const LLM_ROLES = [
  'job_analyst',
  'client_analyst',
  'website_planner',
  'website_coder',
  'qa',
  'proposal_writer',
] as const;
export type LlmRole = (typeof LLM_ROLES)[number];

export const NOTIFICATION_EVENTS = [
  'new_jobs',
  'approval_needed',
  'demo_started',
  'demo_deployed',
  'qa_failed',
  'proposal_ready',
  'task_failed',
  'search_reminder',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];
