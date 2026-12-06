import { z } from 'zod';
import { ClientAnalysisOutputSchema, DemoPlanSchema, JobAnalysisOutputSchema } from './ai-schemas';
import { NormalizedJobSchema } from './jobs';
import {
  AGENT_ROLES,
  DEMO_STATUSES,
  DEPLOYMENT_STATUSES,
  JOB_STATUSES,
  NOTIFICATION_EVENTS,
  QA_STATUSES,
  TASK_TYPES,
} from './statuses';

/**
 * Contract for the local agent -> cloud API (Cloudflare Pages Functions, /api/agent/*).
 * Both the server and the agent client validate against these schemas.
 */

const uuid = z.string().uuid();
const shortText = (max: number) => z.string().max(max);

export const IntegrationStateSchema = z.object({
  status: z.enum(['connected', 'not_configured', 'error', 'unknown']),
  detail: shortText(500).default(''),
  checked_at: z.string().datetime({ offset: true }).optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});
export type IntegrationState = z.infer<typeof IntegrationStateSchema>;

export const INTEGRATION_KEYS = ['ollama', 'upwork_mcp', 'github', 'cloudflare', 'telegram', 'playwright', 'sandbox'] as const;
export type IntegrationKey = (typeof INTEGRATION_KEYS)[number];

export const HeartbeatRequestSchema = z.object({
  agent_id: shortText(100).min(1),
  hostname: shortText(200).default(''),
  version: shortText(50).default(''),
  status: z.enum(['online', 'busy', 'degraded']),
  current_task_id: uuid.nullable().default(null),
  integrations: z.partialRecord(z.enum(INTEGRATION_KEYS), IntegrationStateSchema).default({}),
  system: z.record(z.string(), z.unknown()).default({}),
});
export type HeartbeatRequest = z.infer<typeof HeartbeatRequestSchema>;

export const ClaimTaskRequestSchema = z.object({
  agent_id: shortText(100).min(1),
  types: z.array(z.enum(TASK_TYPES)).optional(),
  lease_seconds: z.number().int().min(60).max(4 * 3600).default(1800),
});

export const ExtendLeaseRequestSchema = z.object({ lease_seconds: z.number().int().min(60).max(4 * 3600).default(1800) });

export const CompleteTaskRequestSchema = z.object({ result: z.record(z.string(), z.unknown()).default({}) });

export const FailTaskRequestSchema = z.object({
  error: shortText(4000),
  retryable: z.boolean().default(false),
});

export const EnqueueTaskRequestSchema = z.object({
  type: z.enum(TASK_TYPES),
  job_id: uuid.nullable().default(null),
  payload: z.record(z.string(), z.unknown()).default({}),
  dedupe_key: shortText(200).nullable().default(null),
  priority: z.number().int().min(0).max(100).default(50),
});
export type EnqueueTaskRequest = z.infer<typeof EnqueueTaskRequestSchema>;

export const UpsertJobsRequestSchema = z.object({
  jobs: z.array(NormalizedJobSchema).min(1).max(100),
});

export const TransitionRequestSchema = z.object({
  to: z.enum(JOB_STATUSES),
  reason: shortText(2000).nullable().default(null),
  failure_reason: shortText(4000).nullable().default(null),
  expected_from: z.enum(JOB_STATUSES).optional(),
});

export const ScoreBreakdownSchema = z.record(
  z.string(),
  z.object({ score: z.number(), weight: z.number(), weighted: z.number(), source: z.string(), reason: z.string() }),
);

export const SaveAnalysisRequestSchema = z.object({
  model: shortText(120),
  // No scoring (Upwork API & MCP Terms §5.9). Kept nullable for older rows.
  score: z.number().int().min(0).max(100).nullable().default(null),
  score_breakdown: ScoreBreakdownSchema.default({}),
  analysis: JobAnalysisOutputSchema,
  client_analysis: ClientAnalysisOutputSchema.nullable(),
  demo_plan: DemoPlanSchema.nullable(),
  filter_unknowns: z.array(shortText(300)).default([]),
  notes: z.array(shortText(500)).default([]),
});
export type SaveAnalysisRequest = z.infer<typeof SaveAnalysisRequestSchema>;

export const StartRunRequestSchema = z.object({
  role: z.enum(AGENT_ROLES),
  task_id: uuid.nullable().default(null),
  job_id: uuid.nullable().default(null),
  model: shortText(120).nullable().default(null),
  input_summary: shortText(4000).default(''),
});

export const FinishRunRequestSchema = z.object({
  status: z.enum(['succeeded', 'failed', 'cancelled']),
  output_summary: shortText(8000).default(''),
  error: shortText(4000).nullable().default(null),
  tokens_in: z.number().int().min(0).nullable().default(null),
  tokens_out: z.number().int().min(0).nullable().default(null),
});

export const ActivityRequestSchema = z.object({
  events: z
    .array(
      z.object({
        level: z.enum(['debug', 'info', 'success', 'warn', 'error']).default('info'),
        event: shortText(100),
        message: shortText(2000),
        job_id: uuid.nullable().default(null),
        run_id: uuid.nullable().default(null),
        details: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .min(1)
    .max(100),
});
export type ActivityEvent = z.input<typeof ActivityRequestSchema>['events'][number];

export const UpsertDemoRequestSchema = z.object({
  job_id: uuid,
  name: shortText(200).optional(),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,57}$/)
    .optional(),
  status: z.enum(DEMO_STATUSES).optional(),
  stack: shortText(100).optional(),
  plan: DemoPlanSchema.nullable().optional(),
  requirements: shortText(20000).optional(),
  workspace_path: shortText(1000).optional(),
  error: shortText(4000).nullable().optional(),
  fix_iterations: z.number().int().min(0).optional(),
  live_url: z.string().url().nullable().optional(),
  qa_status: z.enum(QA_STATUSES).optional(),
});

export const DemoLogsRequestSchema = z.object({
  entries: z
    .array(
      z.object({
        step: shortText(100),
        level: z.enum(['debug', 'info', 'success', 'warn', 'error']).default('info'),
        message: shortText(2000),
        output: shortText(20000).nullable().default(null),
      }),
    )
    .min(1)
    .max(50),
});

export const UpsertGithubRepoRequestSchema = z.object({
  owner: shortText(100),
  name: shortText(100),
  html_url: z.string().url(),
  default_branch: shortText(100).default('main'),
  private: z.boolean().default(false),
  commit: z.object({ sha: shortText(64), message: shortText(500), at: z.string().datetime({ offset: true }) }).nullable().default(null),
});

export const CreateDeploymentRequestSchema = z.object({
  project_name: shortText(100),
  status: z.enum(DEPLOYMENT_STATUSES).default('pending'),
  commit_sha: shortText(64).nullable().default(null),
});

export const UpdateDeploymentRequestSchema = z.object({
  status: z.enum(DEPLOYMENT_STATUSES),
  url: z.string().url().nullable().optional(),
  production_url: z.string().url().nullable().optional(),
  provider_deployment_id: shortText(100).nullable().optional(),
  verified: z.boolean().optional(),
  build_log: shortText(50000).nullable().optional(),
  error: shortText(4000).nullable().optional(),
});

const qaItem = z.object({
  name: shortText(300),
  page: shortText(500).default('/'),
  viewport: shortText(50).default(''),
  detail: shortText(2000).default(''),
});
export type QaItem = z.infer<typeof qaItem>;

export const CreateQaResultRequestSchema = z.object({
  deployment_id: uuid.nullable().default(null),
  iteration: z.number().int().min(0),
  status: z.enum(QA_STATUSES),
  target_url: z.string().url(),
  passed: z.array(qaItem).max(500).default([]),
  failed: z.array(qaItem).max(500).default([]),
  skipped: z.array(qaItem).max(500).default([]),
  console_errors: z.array(qaItem).max(200).default([]),
  network_failures: z.array(qaItem).max(200).default([]),
  broken_links: z.array(qaItem).max(200).default([]),
  visual_issues: z.array(qaItem).max(200).default([]),
  suggested_fixes: z.array(shortText(2000)).max(100).default([]),
  summary: shortText(4000).default(''),
  screenshots: z
    .array(
      z.object({
        page_path: shortText(500),
        viewport: shortText(50),
        storage_path: shortText(500),
        width: z.number().int(),
        height: z.number().int(),
      }),
    )
    .max(60)
    .default([]),
});
export type CreateQaResultRequest = z.input<typeof CreateQaResultRequestSchema>;

export const UploadUrlRequestSchema = z.object({
  demo_id: uuid,
  filename: z.string().regex(/^[a-zA-Z0-9._-]{1,120}\.(png|jpg|jpeg|webp)$/),
});

export const CreateProposalRequestSchema = z.object({
  job_id: uuid,
  demo_id: uuid.nullable().default(null),
  body: shortText(10000).min(1),
  suggested_bid_amount: z.number().min(0).nullable().default(null),
  suggested_bid_type: z.enum(['fixed', 'hourly']).default('fixed'),
  suggested_timeline: shortText(500).default(''),
  portfolio_links: z.array(z.object({ title: shortText(200), url: z.string().url() })).max(10).default([]),
  demo_url: z.string().url().nullable().default(null),
  model: shortText(120).nullable().default(null),
  style_report: z.object({ fixes: z.array(z.string()), warnings: z.array(z.string()), wordCount: z.number() }).nullable().default(null),
});

export const CreateNotificationRequestSchema = z.object({
  job_id: uuid.nullable().default(null),
  channel: z.enum(['telegram', 'dashboard']),
  event: z.enum(NOTIFICATION_EVENTS),
  title: shortText(300),
  body: shortText(4000).default(''),
  url: z.string().url().nullable().default(null),
  status: z.enum(['pending', 'sent', 'failed', 'skipped']),
  error: shortText(1000).nullable().default(null),
});

/** Shape of a task row as returned to the agent. */
export interface AgentTask {
  id: string;
  type: (typeof TASK_TYPES)[number];
  job_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  created_at: string;
}
