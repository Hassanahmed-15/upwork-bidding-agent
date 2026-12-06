/**
 * LOCAL TEST MODE. An AgentApi backed by a JSON file on this Mac, used by
 * `uba-agent local:run` to exercise the full pipeline (analysis -> demo -> QA ->
 * proposal) before Supabase/Cloudflare are set up. Nothing here is shown in the
 * dashboard; output is written to <dataDir>/local-mode/.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertTransition,
  canonicalJobUrl,
  DEFAULT_PORTFOLIO,
  DEFAULT_PREFERENCES,
  PreferencesSchema,
  type AgentTask,
  type NormalizedJob,
} from '@uba/shared';
import type { AgentApi, AgentConfigResponse, JobBundle, JobRow, Usage } from './api';
import { logger } from './log';

const log = logger('local');

interface State {
  jobs: Record<string, JobRow>;
  analyses: Record<string, unknown[]>;
  approvals: Record<string, { demo_requirements: string | null; demo_plan: unknown }>;
  demos: Record<string, Record<string, unknown>>;
  deployments: Record<string, Record<string, unknown>>;
  qa: Record<string, unknown[]>;
  proposals: Record<string, { id: string; body: string; version: number; [k: string]: unknown }[]>;
  activity: unknown[];
  runs: Record<string, unknown>;
  history: { job_id: string; from: string; to: string; reason: string | null; at: string }[];
}

export class LocalFileApi implements AgentApi {
  readonly mode = 'local' as const;
  readonly dir: string;
  private file: string;
  private state: State;
  private prefsOverride: Partial<AgentConfigResponse['preferences']>;

  constructor(dataDir: string, prefsOverride: Partial<AgentConfigResponse['preferences']> = {}) {
    this.dir = join(dataDir, 'local-mode');
    mkdirSync(join(this.dir, 'screenshots'), { recursive: true });
    this.file = join(this.dir, 'state.json');
    this.prefsOverride = prefsOverride;
    this.state = existsSync(this.file)
      ? (JSON.parse(readFileSync(this.file, 'utf8')) as State)
      : { jobs: {}, analyses: {}, approvals: {}, demos: {}, deployments: {}, qa: {}, proposals: {}, activity: [], runs: {}, history: [] };
  }

  private save() {
    writeFileSync(this.file, JSON.stringify(this.state, null, 2));
  }

  approveLocally(jobId: string, requirements: string | null) {
    this.state.approvals[jobId] = { demo_requirements: requirements, demo_plan: null };
    const job = this.state.jobs[jobId]!;
    if (job.status !== 'AWAITING_DEMO_APPROVAL') {
      if (job.status === 'SHORTLISTED' || job.status === 'ARCHIVED') this.setStatus(jobId, 'AWAITING_DEMO_APPROVAL', 'local approval');
    }
    this.setStatus(jobId, 'DEMO_QUEUED', 'Approved in local test mode (explicit CLI flag)');
    this.save();
  }

  private setStatus(jobId: string, to: JobRow['status'], reason: string | null) {
    const job = this.state.jobs[jobId];
    if (!job) throw new Error('Job not found');
    if (job.status === to) return job;
    assertTransition(job.status, to);
    this.state.history.push({ job_id: jobId, from: job.status, to, reason, at: new Date().toISOString() });
    job.status = to;
    return job;
  }

  async heartbeat() {}
  async config(): Promise<AgentConfigResponse> {
    return {
      user_id: 'local',
      email: null,
      preferences: PreferencesSchema.parse({ ...DEFAULT_PREFERENCES, ...this.prefsOverride }),
      preferences_valid: true,
      schedules: [],
      portfolio: DEFAULT_PORTFOLIO.map((p, i) => ({ ...p, id: String(i) })),
    };
  }
  async usage(): Promise<Usage> {
    return { deployments_this_month: Object.keys(this.state.deployments).length, demos_today: 0, analyses_today: 0, demo_projects: Object.keys(this.state.demos).length };
  }
  async scheduleRan() {}
  async claimTask(): Promise<AgentTask | null> {
    return null;
  }
  async extendLease() {}
  async completeTask() {}
  async failTask() {
    return { will_retry: false };
  }
  async deferTask() {}
  async enqueueTask() {
    return randomUUID();
  }
  async upsertJobs(jobs: NormalizedJob[]) {
    return jobs.map((j) => {
      const canonical = canonicalJobUrl(j.url);
      const existing = Object.values(this.state.jobs).find((x) => (j.upwork_job_id && x.upwork_job_id === j.upwork_job_id) || (canonical && x.canonical_url === canonical));
      if (existing) return { id: existing.id, created: false };
      const id = randomUUID();
      this.state.jobs[id] = { ...j, id, status: 'DISCOVERED', match_score: null, canonical_url: canonical, failure_reason: null, discovered_at: new Date().toISOString() };
      this.save();
      return { id, created: true };
    });
  }
  async getJob(jobId: string): Promise<JobBundle> {
    const job = this.state.jobs[jobId];
    if (!job) throw new Error('Job not found');
    const demo = Object.values(this.state.demos).find((d) => d.job_id === jobId) as JobBundle['demo'] | undefined;
    const analyses = (this.state.analyses[jobId] ?? []) as JobBundle['analysis'][];
    const proposals = this.state.proposals[jobId] ?? [];
    return { job, analysis: analyses.at(-1) ?? null, approval: this.state.approvals[jobId] ?? null, demo: demo ?? null, proposal: proposals.at(-1) ?? null };
  }
  async transition(jobId: string, to: JobRow['status'], reason: string | null = null, opts: { failureReason?: string } = {}) {
    const job = this.setStatus(jobId, to, reason);
    if (to === 'FAILED') job.failure_reason = opts.failureReason ?? reason;
    this.save();
    log.info(`[local] job ${jobId.slice(0, 8)} -> ${to}${reason ? ` (${reason})` : ''}`);
    return job;
  }
  async markFiltered() {}
  async saveAnalysis(jobId: string, req: Parameters<AgentApi['saveAnalysis']>[1]) {
    const id = randomUUID();
    (this.state.analyses[jobId] ??= []).push({ ...req, id, created_at: new Date().toISOString() });
    this.state.jobs[jobId]!.match_score = req.score;
    this.save();
    return { id };
  }
  async startRun() {
    return { id: randomUUID() };
  }
  async finishRun() {}
  async activity(events: Parameters<AgentApi['activity']>[0]) {
    for (const e of events) log.info(`[activity] ${e.level ?? 'info'} ${e.event}: ${e.message}`);
    this.state.activity.push(...events.map((e) => ({ ...e, at: new Date().toISOString() })));
    this.save();
  }
  async upsertDemo(req: Parameters<AgentApi['upsertDemo']>[0]) {
    const existing = Object.entries(this.state.demos).find(([, d]) => d.job_id === req.job_id);
    if (existing) {
      Object.assign(existing[1], req);
      this.save();
      return { id: existing[0], created: false };
    }
    const id = randomUUID();
    this.state.demos[id] = { id, fix_iterations: 0, qa_status: 'pending', live_url: null, ...req };
    this.save();
    return { id, created: true };
  }
  async demoLogs(demoId: string, entries: Parameters<AgentApi['demoLogs']>[1]) {
    for (const e of entries) log.info(`[demo ${demoId.slice(0, 8)}] ${e.step}: ${e.message}`);
  }
  async upsertGithubRepo(demoId: string, req: Parameters<AgentApi['upsertGithubRepo']>[1]) {
    const d = this.state.demos[demoId];
    if (d) d.github_repositories = { html_url: req.html_url };
    this.save();
  }
  async createDeployment(demoId: string, req: Parameters<AgentApi['createDeployment']>[1]) {
    const id = randomUUID();
    this.state.deployments[id] = { id, demo_id: demoId, ...req };
    this.save();
    return { id };
  }
  async updateDeployment(id: string, req: Parameters<AgentApi['updateDeployment']>[1]) {
    Object.assign(this.state.deployments[id] ?? {}, req);
    this.save();
  }
  async saveQaResult(demoId: string, req: Parameters<AgentApi['saveQaResult']>[1]) {
    const id = randomUUID();
    (this.state.qa[demoId] ??= []).push({ id, ...req });
    this.save();
    return { id };
  }
  async uploadScreenshot(demoId: string, filename: string, data: Buffer) {
    const dir = join(this.dir, 'screenshots', demoId);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, filename);
    writeFileSync(path, data);
    return `local/${demoId}/${filename}`;
  }
  async createProposal(req: Parameters<AgentApi['createProposal']>[0]) {
    const list = (this.state.proposals[req.job_id] ??= []);
    const p = { ...req, id: randomUUID(), version: list.length + 1, body: req.body };
    list.push(p);
    writeFileSync(join(this.dir, `proposal-${req.job_id}.txt`), req.body);
    this.save();
    return { id: p.id, version: p.version };
  }
  async purgeExpired() {
    return { local: true };
  }
  async notification(req: Parameters<AgentApi['notification']>[0]) {
    log.info(`[notification:${req.channel}] ${req.title}`);
  }
}
