/**
 * Client for the cloud Agent API (Cloudflare Pages Functions, /api/agent/*).
 * All calls are authenticated HTTPS with the agent token. Network failures and
 * 5xx/429 responses are retried with exponential backoff.
 */
import type {
  ActivityEvent,
  AgentTask,
  CreateQaResultRequest,
  EnqueueTaskRequest,
  HeartbeatRequest,
  JobStatus,
  NormalizedJob,
  Preferences,
  SaveAnalysisRequest,
} from '@uba/shared';
import { z } from 'zod';
import {
  CreateDeploymentRequestSchema,
  CreateNotificationRequestSchema,
  CreateProposalRequestSchema,
  DemoLogsRequestSchema,
  FinishRunRequestSchema,
  StartRunRequestSchema,
  UpdateDeploymentRequestSchema,
  UpsertDemoRequestSchema,
  UpsertGithubRepoRequestSchema,
} from '@uba/shared';
import { logger } from './log';

const log = logger('api');

export class ApiRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export class OfflineError extends Error {}

export interface ScheduleRow {
  id: string;
  time_of_day: string;
  timezone: string;
  enabled: boolean;
  last_run_at: string | null;
}
export interface PortfolioRow {
  id: string;
  title: string;
  url: string;
  description: string;
  tags: string[];
}
export interface AgentConfigResponse {
  user_id: string;
  email: string | null;
  preferences: Preferences;
  preferences_valid: boolean;
  schedules: ScheduleRow[];
  portfolio: PortfolioRow[];
}

export interface JobRow extends NormalizedJob {
  id: string;
  status: JobStatus;
  match_score: number | null;
  canonical_url: string | null;
  failure_reason: string | null;
  discovered_at: string;
}
export interface JobBundle {
  job: JobRow;
  analysis: (SaveAnalysisRequest & { id: string; created_at: string }) | null;
  approval: { demo_requirements: string | null; demo_plan: unknown } | null;
  demo: {
    id: string;
    slug: string;
    name: string;
    live_url: string | null;
    status: string;
    qa_status: string;
    fix_iterations: number;
    plan: unknown;
    workspace_path: string | null;
    github_repositories?: { html_url: string } | { html_url: string }[] | null;
  } | null;
  proposal: { id: string; body: string; version: number } | null;
}
export interface Usage {
  deployments_this_month: number;
  demos_today: number;
  analyses_today: number;
  demo_projects: number;
}

type In<T extends z.ZodType> = z.input<T>;

export interface AgentApi {
  readonly mode: 'cloud' | 'local';
  heartbeat(hb: HeartbeatRequest): Promise<void>;
  config(): Promise<AgentConfigResponse>;
  usage(): Promise<Usage>;
  scheduleRan(scheduleId: string): Promise<void>;
  claimTask(agentId: string, leaseSeconds: number): Promise<AgentTask | null>;
  extendLease(taskId: string, leaseSeconds: number): Promise<void>;
  completeTask(taskId: string, result: Record<string, unknown>): Promise<void>;
  failTask(taskId: string, error: string, retryable: boolean): Promise<{ will_retry: boolean }>;
  deferTask(taskId: string, until: Date, reason: string): Promise<void>;
  enqueueTask(req: Partial<EnqueueTaskRequest> & { type: EnqueueTaskRequest['type'] }): Promise<string>;
  upsertJobs(jobs: NormalizedJob[]): Promise<{ id: string; created: boolean }[]>;
  getJob(jobId: string): Promise<JobBundle>;
  transition(jobId: string, to: JobStatus, reason?: string | null, opts?: { failureReason?: string; expectedFrom?: JobStatus }): Promise<JobRow>;
  markFiltered(jobId: string, violations: string[]): Promise<void>;
  saveAnalysis(jobId: string, req: SaveAnalysisRequest): Promise<{ id: string }>;
  startRun(req: In<typeof StartRunRequestSchema>): Promise<{ id: string }>;
  finishRun(runId: string, req: In<typeof FinishRunRequestSchema>): Promise<void>;
  activity(events: ActivityEvent[]): Promise<void>;
  upsertDemo(req: In<typeof UpsertDemoRequestSchema>): Promise<{ id: string; created: boolean }>;
  demoLogs(demoId: string, entries: In<typeof DemoLogsRequestSchema>['entries']): Promise<void>;
  upsertGithubRepo(demoId: string, req: In<typeof UpsertGithubRepoRequestSchema>): Promise<void>;
  createDeployment(demoId: string, req: In<typeof CreateDeploymentRequestSchema>): Promise<{ id: string }>;
  updateDeployment(deploymentId: string, req: In<typeof UpdateDeploymentRequestSchema>): Promise<void>;
  saveQaResult(demoId: string, req: CreateQaResultRequest): Promise<{ id: string }>;
  uploadScreenshot(demoId: string, filename: string, data: Buffer): Promise<string | null>;
  createProposal(req: In<typeof CreateProposalRequestSchema>): Promise<{ id: string; version: number }>;
  notification(req: In<typeof CreateNotificationRequestSchema>): Promise<void>;
  purgeExpired(): Promise<Record<string, unknown>>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class HttpAgentApi implements AgentApi {
  readonly mode = 'cloud' as const;
  private base: string;
  private token: string;

  constructor(dashboardUrl: string, token: string) {
    this.base = `${dashboardUrl}/api/agent`;
    this.token = token;
  }

  private async req<T>(method: 'GET' | 'POST', path: string, body?: unknown, attempts = 4): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30_000);
      try {
        const res = await fetch(`${this.base}${path}`, {
          method,
          headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', 'user-agent': 'uba-agent/0.1' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
        });
        const text = await res.text();
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = { error: text.slice(0, 300) };
        }
        if (res.ok) return json as T;
        const message = (json as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
        if (res.status === 429 || res.status >= 500) {
          lastErr = new ApiRequestError(res.status, message);
          const retryAfter = Number(res.headers.get('retry-after')) * 1000;
          await sleep(retryAfter > 0 ? Math.min(retryAfter, 60_000) : 1000 * 2 ** i);
          continue;
        }
        throw new ApiRequestError(res.status, message);
      } catch (err) {
        if (err instanceof ApiRequestError && err.status < 500 && err.status !== 429) throw err;
        lastErr = err;
        if (i < attempts - 1) await sleep(1000 * 2 ** i);
      } finally {
        clearTimeout(timer);
      }
    }
    if (lastErr instanceof ApiRequestError) throw lastErr;
    throw new OfflineError(`Dashboard API unreachable: ${(lastErr as Error)?.message ?? 'unknown error'}`);
  }

  async heartbeat(hb: HeartbeatRequest) {
    await this.req('POST', '/heartbeat', hb, 1);
  }
  config() {
    return this.req<AgentConfigResponse>('GET', '/config');
  }
  usage() {
    return this.req<Usage>('GET', '/usage');
  }
  async scheduleRan(id: string) {
    await this.req('POST', `/schedules/${id}/ran`, {});
  }
  async claimTask(agentId: string, leaseSeconds: number) {
    const r = await this.req<{ task: AgentTask | null }>('POST', '/tasks/claim', { agent_id: agentId, lease_seconds: leaseSeconds }, 1);
    return r.task;
  }
  async extendLease(taskId: string, leaseSeconds: number) {
    await this.req('POST', `/tasks/${taskId}/lease`, { lease_seconds: leaseSeconds });
  }
  async completeTask(taskId: string, result: Record<string, unknown>) {
    await this.req('POST', `/tasks/${taskId}/complete`, { result });
  }
  failTask(taskId: string, error: string, retryable: boolean) {
    return this.req<{ will_retry: boolean }>('POST', `/tasks/${taskId}/fail`, { error: error.slice(0, 4000), retryable });
  }
  async deferTask(taskId: string, until: Date, reason: string) {
    await this.req('POST', `/tasks/${taskId}/defer`, { until: until.toISOString(), reason });
  }
  async enqueueTask(req: Partial<EnqueueTaskRequest> & { type: EnqueueTaskRequest['type'] }) {
    const r = await this.req<{ id: string }>('POST', '/tasks', req);
    return r.id;
  }
  async upsertJobs(jobs: NormalizedJob[]) {
    const out: { id: string; created: boolean }[] = [];
    for (let i = 0; i < jobs.length; i += 50) {
      const r = await this.req<{ results: { id: string; created: boolean }[] }>('POST', '/jobs/upsert', { jobs: jobs.slice(i, i + 50) });
      out.push(...r.results);
    }
    return out;
  }
  getJob(jobId: string) {
    return this.req<JobBundle>('GET', `/jobs/${jobId}`);
  }
  async transition(jobId: string, to: JobStatus, reason: string | null = null, opts: { failureReason?: string; expectedFrom?: JobStatus } = {}) {
    const r = await this.req<{ job: JobRow }>('POST', `/jobs/${jobId}/transition`, {
      to,
      reason: reason?.slice(0, 2000) ?? null,
      failure_reason: opts.failureReason?.slice(0, 4000) ?? null,
      expected_from: opts.expectedFrom,
    });
    return r.job;
  }
  async markFiltered(jobId: string, violations: string[]) {
    await this.req('POST', `/jobs/${jobId}/filtered`, { violations });
  }
  saveAnalysis(jobId: string, req: SaveAnalysisRequest) {
    return this.req<{ id: string }>('POST', `/jobs/${jobId}/analysis`, req);
  }
  startRun(req: In<typeof StartRunRequestSchema>) {
    return this.req<{ id: string }>('POST', '/runs', req);
  }
  async finishRun(runId: string, req: In<typeof FinishRunRequestSchema>) {
    await this.req('POST', `/runs/${runId}/finish`, req);
  }
  async activity(events: ActivityEvent[]) {
    for (let i = 0; i < events.length; i += 100) await this.req('POST', '/activity', { events: events.slice(i, i + 100) });
  }
  upsertDemo(req: In<typeof UpsertDemoRequestSchema>) {
    return this.req<{ id: string; created: boolean }>('POST', '/demos', req);
  }
  async demoLogs(demoId: string, entries: In<typeof DemoLogsRequestSchema>['entries']) {
    for (let i = 0; i < entries.length; i += 50) await this.req('POST', `/demos/${demoId}/logs`, { entries: entries.slice(i, i + 50) });
  }
  async upsertGithubRepo(demoId: string, req: In<typeof UpsertGithubRepoRequestSchema>) {
    await this.req('POST', `/demos/${demoId}/github`, req);
  }
  createDeployment(demoId: string, req: In<typeof CreateDeploymentRequestSchema>) {
    return this.req<{ id: string }>('POST', `/demos/${demoId}/deployments`, req);
  }
  async updateDeployment(id: string, req: In<typeof UpdateDeploymentRequestSchema>) {
    await this.req('POST', `/deployments/${id}`, req);
  }
  saveQaResult(demoId: string, req: CreateQaResultRequest) {
    return this.req<{ id: string }>('POST', `/demos/${demoId}/qa`, req);
  }
  async uploadScreenshot(demoId: string, filename: string, data: Buffer): Promise<string | null> {
    const r = await this.req<{ path: string; signed_url: string }>('POST', '/storage/upload-url', { demo_id: demoId, filename });
    const res = await fetch(r.signed_url, {
      method: 'PUT',
      headers: { 'content-type': filename.endsWith('.png') ? 'image/png' : 'image/jpeg', 'x-upsert': 'false' },
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      log.warn(`Screenshot upload failed (${res.status}) for ${filename}`);
      return null;
    }
    return r.path;
  }
  createProposal(req: In<typeof CreateProposalRequestSchema>) {
    return this.req<{ id: string; version: number }>('POST', '/proposals', req);
  }
  async notification(req: In<typeof CreateNotificationRequestSchema>) {
    await this.req('POST', '/notifications', req);
  }
  purgeExpired() {
    return this.req<Record<string, unknown>>('POST', '/maintenance/purge', {});
  }
}
