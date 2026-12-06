/**
 * Agent API: the only channel between the local MacBook agent and the cloud.
 * Runs as a Cloudflare Pages Function (functions/api/[[route]].ts).
 *
 * Security model
 *  - The agent sends `Authorization: Bearer uba_...`. We SHA-256 it and look the hash
 *    up via the `agent_authenticate` RPC, which also applies a per-minute rate limit.
 *  - The Supabase service-role key exists only as a Cloudflare secret on this server.
 *  - Every query is scoped to the token's user_id (service role bypasses RLS, so this
 *    is enforced explicitly in each handler via own*() helpers).
 *  - All payloads are validated with the shared zod schemas.
 */
import { Hono, type Context } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  ActivityRequestSchema,
  canonicalJobUrl,
  ClaimTaskRequestSchema,
  CompleteTaskRequestSchema,
  CreateDeploymentRequestSchema,
  CreateNotificationRequestSchema,
  CreateProposalRequestSchema,
  CreateQaResultRequestSchema,
  DEFAULT_PREFERENCES,
  DemoLogsRequestSchema,
  EnqueueTaskRequestSchema,
  ExtendLeaseRequestSchema,
  FailTaskRequestSchema,
  FinishRunRequestSchema,
  HeartbeatRequestSchema,
  PreferencesSchema,
  SaveAnalysisRequestSchema,
  StartRunRequestSchema,
  TransitionRequestSchema,
  UpdateDeploymentRequestSchema,
  UploadUrlRequestSchema,
  UpsertDemoRequestSchema,
  UpsertGithubRepoRequestSchema,
  UpsertJobsRequestSchema,
  USER_DIRECTED_SEARCH_TRIGGERS,
} from '@uba/shared';

export interface AgentApiEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  AGENT_RATE_LIMIT_PER_MINUTE?: string;
}

type Vars = { userId: string; tokenId: string; db: SupabaseClient };
type Ctx = Context<{ Bindings: AgentApiEnv; Variables: Vars }>;

export type DbFactory = (env: AgentApiEnv) => SupabaseClient;

const MAX_BODY_BYTES = 1_000_000;
const uuidParam = z.string().uuid();

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function body<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const len = Number(c.req.header('content-length') ?? '0');
  if (len > MAX_BODY_BYTES) throw new ApiError(413, 'Payload too large');
  let json: unknown;
  try {
    const text = await c.req.text();
    if (text.length > MAX_BODY_BYTES) throw new ApiError(413, 'Payload too large');
    json = text ? JSON.parse(text) : {};
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, 'Body must be valid JSON');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new ApiError(400, `Invalid request: ${issues.join('; ')}`);
  }
  return parsed.data;
}

function param(c: Ctx, name: string): string {
  const v = c.req.param(name);
  if (!uuidParam.safeParse(v).success) throw new ApiError(400, `Invalid ${name}`);
  return v as string;
}

function check<T>(res: { data: T; error: { message: string; code?: string } | null }, what: string): T {
  if (res.error) {
    const code = res.error.code;
    // Postgres check_violation / raise exception / serialization -> conflict, unique -> 409
    if (code === '23514' || code === 'P0001' || code === '40001' || code === '23505') throw new ApiError(409, res.error.message);
    if (code === 'P0002' || code === 'PGRST116') throw new ApiError(404, `${what} not found`);
    throw new ApiError(500, `${what} failed: ${res.error.message}`);
  }
  return res.data;
}

async function ownRow(c: Ctx, table: string, id: string, columns = 'id'): Promise<Record<string, unknown>> {
  const { data, error } = await c.var.db.from(table).select(columns).eq('id', id).eq('user_id', c.var.userId).maybeSingle();
  if (error) throw new ApiError(500, error.message);
  if (!data) throw new ApiError(404, `${table} row not found`);
  return data as unknown as Record<string, unknown>;
}

export function createAgentApi(dbFactory: DbFactory) {
  const app = new Hono<{ Bindings: AgentApiEnv; Variables: Vars }>().basePath('/api');

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json({ error: err.message }, err.status as 400);
    console.error('agent-api error', err);
    return c.json({ error: 'Internal error' }, 500);
  });

  app.get('/health', (c) => c.json({ ok: true, service: 'uba-agent-api', time: new Date().toISOString() }));

  // ---- Authentication + rate limiting -------------------------------------
  app.use('/agent/*', async (c, next) => {
    if (!c.env.SUPABASE_URL || !c.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new ApiError(503, 'Agent API is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY secrets missing)');
    }
    const auth = c.req.header('authorization') ?? '';
    const m = auth.match(/^Bearer\s+(uba_[0-9a-f]{64})$/);
    if (!m) throw new ApiError(401, 'Missing or malformed agent token');
    const db = dbFactory(c.env);
    const limit = Number(c.env.AGENT_RATE_LIMIT_PER_MINUTE ?? '240') || 240;
    const { data, error } = await db.rpc('agent_authenticate', { p_token_hash: await sha256Hex(m[1]!), p_limit_per_minute: limit });
    if (error) {
      // Log and surface only the error code/hint (never keys) so misconfiguration is diagnosable.
      console.error('agent_authenticate failed', error.code, error.message);
      const hint = /Invalid API key|JWT|apikey/i.test(error.message)
        ? 'the Supabase key secret is invalid (check SUPABASE_SERVICE_ROLE_KEY)'
        : error.code === '42501'
          ? 'permission denied: SUPABASE_SERVICE_ROLE_KEY looks like the anon/publishable key, not the service_role/secret key'
          : error.code === 'PGRST202'
            ? 'agent_authenticate() not found: run the Supabase migrations'
            : `database error ${error.code ?? ''}`.trim();
      throw new ApiError(500, `Authentication backend error: ${hint}`);
    }
    const row = (Array.isArray(data) ? data[0] : data) as { user_id: string; token_id: string; allowed: boolean } | undefined;
    if (!row) throw new ApiError(401, 'Invalid or revoked agent token');
    if (!row.allowed) {
      c.header('Retry-After', '60');
      throw new ApiError(429, 'Rate limit exceeded');
    }
    c.set('userId', row.user_id);
    c.set('tokenId', row.token_id);
    c.set('db', db);
    await next();
  });

  // ---- Heartbeat & config -------------------------------------------------
  app.post('/agent/heartbeat', async (c) => {
    const hb = await body(c, HeartbeatRequestSchema);
    check(
      await c.var.db.from('agent_heartbeats').upsert(
        {
          user_id: c.var.userId,
          agent_id: hb.agent_id,
          hostname: hb.hostname,
          version: hb.version,
          status: hb.status,
          current_task_id: hb.current_task_id,
          integrations: hb.integrations,
          system: hb.system,
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,agent_id' },
      ),
      'heartbeat',
    );
    return c.json({ ok: true, server_time: new Date().toISOString() });
  });

  app.get('/agent/config', async (c) => {
    const db = c.var.db;
    const uid = c.var.userId;
    const [prefs, schedules, portfolio, user] = await Promise.all([
      db.from('user_preferences').select('data').eq('user_id', uid).maybeSingle(),
      db.from('search_schedules').select('id, time_of_day, timezone, enabled, last_run_at').eq('user_id', uid).order('time_of_day'),
      db.from('portfolio_projects').select('id, title, url, description, tags').eq('user_id', uid).eq('active', true).order('sort_order'),
      db.from('users').select('email, display_name').eq('id', uid).maybeSingle(),
    ]);
    const raw = (prefs.data?.data ?? {}) as Record<string, unknown>;
    const parsed = PreferencesSchema.safeParse(Object.keys(raw).length ? raw : DEFAULT_PREFERENCES);
    return c.json({
      user_id: uid,
      email: user.data?.email ?? null,
      preferences: parsed.success ? parsed.data : DEFAULT_PREFERENCES,
      preferences_valid: parsed.success,
      schedules: check(schedules, 'schedules') ?? [],
      portfolio: check(portfolio, 'portfolio') ?? [],
    });
  });

  app.post('/agent/schedules/:id/ran', async (c) => {
    const id = param(c, 'id');
    await ownRow(c, 'search_schedules', id);
    check(await c.var.db.from('search_schedules').update({ last_run_at: new Date().toISOString() }).eq('id', id).eq('user_id', c.var.userId), 'schedule');
    return c.json({ ok: true });
  });

  app.get('/agent/usage', async (c) => {
    const data = check(await c.var.db.rpc('agent_usage', { p_user: c.var.userId }), 'usage');
    return c.json(data);
  });

  // Upwork data retention (30 days). Also runs daily via pg_cron and on dashboard load.
  app.post('/agent/maintenance/purge', async (c) => {
    const data = check(await c.var.db.rpc('purge_expired_upwork_data', { p_user: c.var.userId, p_days: 30 }), 'purge');
    return c.json(data);
  });

  // ---- Task queue --------------------------------------------------------
  app.post('/agent/tasks/claim', async (c) => {
    const req = await body(c, ClaimTaskRequestSchema);
    const data = check(
      await c.var.db.rpc('claim_agent_task', { p_user: c.var.userId, p_agent_id: req.agent_id, p_types: req.types ?? null, p_lease_seconds: req.lease_seconds }),
      'claim',
    ) as unknown[];
    const task = Array.isArray(data) ? data[0] : data;
    return c.json({ task: task ?? null });
  });

  app.post('/agent/tasks', async (c) => {
    const req = await body(c, EnqueueTaskRequestSchema);
    if (req.type === 'build_demo') throw new ApiError(403, 'Demo builds can only be queued by approving a job in the dashboard');
    if (req.type === 'search_jobs' && !(USER_DIRECTED_SEARCH_TRIGGERS as readonly string[]).includes(String(req.payload.trigger))) {
      throw new ApiError(403, 'Upwork searches must be user-directed (Upwork API & MCP Terms): use Run search now or `search:now`');
    }
    if (req.job_id) await ownRow(c, 'jobs', req.job_id);
    const id = check(
      await c.var.db.rpc('enqueue_task', {
        p_user: c.var.userId,
        p_type: req.type,
        p_job_id: req.job_id,
        p_payload: req.payload,
        p_dedupe_key: req.dedupe_key,
        p_priority: req.priority,
        p_created_by: 'agent',
      }),
      'enqueue',
    );
    return c.json({ id });
  });

  app.post('/agent/tasks/:id/lease', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, ExtendLeaseRequestSchema);
    check(
      await c.var.db
        .from('agent_tasks')
        .update({ lease_expires_at: new Date(Date.now() + req.lease_seconds * 1000).toISOString() })
        .eq('id', id)
        .eq('user_id', c.var.userId)
        .eq('status', 'running'),
      'lease',
    );
    return c.json({ ok: true });
  });

  app.post('/agent/tasks/:id/complete', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, CompleteTaskRequestSchema);
    check(
      await c.var.db
        .from('agent_tasks')
        .update({ status: 'succeeded', finished_at: new Date().toISOString(), result: req.result, lease_expires_at: null })
        .eq('id', id)
        .eq('user_id', c.var.userId),
      'complete task',
    );
    return c.json({ ok: true });
  });

  app.post('/agent/tasks/:id/fail', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, FailTaskRequestSchema);
    const task = (await ownRow(c, 'agent_tasks', id, 'id, attempts, max_attempts')) as { attempts: number; max_attempts: number };
    const retry = req.retryable && task.attempts < task.max_attempts;
    check(
      await c.var.db
        .from('agent_tasks')
        .update({
          status: retry ? 'queued' : 'failed',
          error: req.error,
          finished_at: retry ? null : new Date().toISOString(),
          lease_expires_at: null,
          claimed_by: null,
          // Back off before a retry.
          run_after: retry ? new Date(Date.now() + 2 * 60_000 * task.attempts).toISOString() : undefined,
        })
        .eq('id', id)
        .eq('user_id', c.var.userId),
      'fail task',
    );
    return c.json({ ok: true, will_retry: retry });
  });

  app.post('/agent/tasks/:id/defer', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, z.object({ until: z.string().datetime({ offset: true }), reason: z.string().max(500) }));
    await ownRow(c, 'agent_tasks', id);
    check(
      await c.var.db
        .from('agent_tasks')
        .update({ status: 'queued', run_after: req.until, error: req.reason, lease_expires_at: null, claimed_by: null, attempts: 0 })
        .eq('id', id)
        .eq('user_id', c.var.userId),
      'defer task',
    );
    return c.json({ ok: true });
  });

  // ---- Jobs ----------------------------------------------------------------
  app.post('/agent/jobs/upsert', async (c) => {
    const req = await body(c, UpsertJobsRequestSchema);
    const rows = req.jobs.map((j) => ({ ...j, canonical_url: canonicalJobUrl(j.url) }));
    const data = check(await c.var.db.rpc('upsert_jobs', { p_user: c.var.userId, p_jobs: rows }), 'upsert jobs') as { id: string; created: boolean }[];
    return c.json({ results: data ?? [] });
  });

  app.get('/agent/jobs/:id', async (c) => {
    const id = param(c, 'id');
    const db = c.var.db;
    const uid = c.var.userId;
    const job = await ownRow(c, 'jobs', id, '*');
    const [analysis, approval, demo, proposal] = await Promise.all([
      db.from('job_analyses').select('*').eq('job_id', id).eq('user_id', uid).order('created_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('approvals').select('*').eq('job_id', id).eq('user_id', uid).eq('decision', 'approved').order('decided_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('demo_projects').select('*, github_repositories(*)').eq('job_id', id).eq('user_id', uid).maybeSingle(),
      db.from('proposals').select('*').eq('job_id', id).eq('user_id', uid).order('version', { ascending: false }).limit(1).maybeSingle(),
    ]);
    return c.json({ job, analysis: analysis.data ?? null, approval: approval.data ?? null, demo: demo.data ?? null, proposal: proposal.data ?? null });
  });

  app.post('/agent/jobs/:id/transition', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, TransitionRequestSchema);
    await ownRow(c, 'jobs', id);
    if (req.to === 'DEMO_QUEUED' || req.to === 'SUBMITTED') {
      throw new ApiError(403, `Only the user can move a job to ${req.to}`);
    }
    const job = check(
      await c.var.db.rpc('transition_job', {
        p_job_id: id,
        p_to: req.to,
        p_reason: req.reason,
        p_actor: 'agent',
        p_failure_reason: req.failure_reason,
        p_expected_from: req.expected_from ?? null,
      }),
      'transition',
    );
    return c.json({ job });
  });

  app.post('/agent/jobs/:id/filtered', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, z.object({ violations: z.array(z.string().max(300)).max(50) }));
    await ownRow(c, 'jobs', id);
    check(await c.var.db.from('jobs').update({ filter_violations: req.violations }).eq('id', id).eq('user_id', c.var.userId), 'filter');
    return c.json({ ok: true });
  });

  app.post('/agent/jobs/:id/analysis', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, SaveAnalysisRequestSchema);
    await ownRow(c, 'jobs', id);
    const row = check(
      await c.var.db
        .from('job_analyses')
        .insert({
          job_id: id,
          user_id: c.var.userId,
          model: req.model,
          score: req.score,
          score_breakdown: req.score_breakdown,
          analysis: req.analysis,
          client_analysis: req.client_analysis,
          demo_plan: req.demo_plan,
          filter_unknowns: req.filter_unknowns,
          notes: req.notes,
        })
        .select('id')
        .single(),
      'save analysis',
    );
    check(await c.var.db.from('jobs').update({ match_score: req.score }).eq('id', id).eq('user_id', c.var.userId), 'score');
    return c.json(row);
  });

  // ---- Runs & activity -------------------------------------------------------
  app.post('/agent/runs', async (c) => {
    const req = await body(c, StartRunRequestSchema);
    if (req.job_id) await ownRow(c, 'jobs', req.job_id);
    if (req.task_id) await ownRow(c, 'agent_tasks', req.task_id);
    const row = check(await c.var.db.from('agent_runs').insert({ ...req, user_id: c.var.userId }).select('id').single(), 'start run');
    return c.json(row);
  });

  app.post('/agent/runs/:id/finish', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, FinishRunRequestSchema);
    const run = (await ownRow(c, 'agent_runs', id, 'id, started_at')) as { started_at: string };
    const finished = new Date();
    check(
      await c.var.db
        .from('agent_runs')
        .update({ ...req, finished_at: finished.toISOString(), duration_ms: finished.getTime() - new Date(run.started_at).getTime() })
        .eq('id', id)
        .eq('user_id', c.var.userId),
      'finish run',
    );
    return c.json({ ok: true });
  });

  app.post('/agent/activity', async (c) => {
    const req = await body(c, ActivityRequestSchema);
    const jobIds = [...new Set(req.events.map((e) => e.job_id).filter(Boolean))] as string[];
    if (jobIds.length) {
      const { data } = await c.var.db.from('jobs').select('id').eq('user_id', c.var.userId).in('id', jobIds);
      if ((data ?? []).length !== jobIds.length) throw new ApiError(404, 'Unknown job in activity events');
    }
    check(
      await c.var.db.from('activity_log').insert(req.events.map((e) => ({ ...e, user_id: c.var.userId, source: 'agent' }))),
      'activity',
    );
    return c.json({ ok: true });
  });

  // ---- Demos -------------------------------------------------------------------
  app.post('/agent/demos', async (c) => {
    const req = await body(c, UpsertDemoRequestSchema);
    await ownRow(c, 'jobs', req.job_id);
    const db = c.var.db;
    const existing = await db.from('demo_projects').select('id').eq('job_id', req.job_id).eq('user_id', c.var.userId).maybeSingle();
    if (existing.data) {
      const { job_id: _j, ...patch } = req;
      check(await db.from('demo_projects').update(patch).eq('id', existing.data.id).eq('user_id', c.var.userId), 'update demo');
      return c.json({ id: existing.data.id, created: false });
    }
    if (!req.name || !req.slug) throw new ApiError(400, 'name and slug are required when creating a demo');
    const row = check(await db.from('demo_projects').insert({ ...req, user_id: c.var.userId }).select('id').single(), 'create demo') as { id: string };
    return c.json({ id: row.id, created: true });
  });

  app.post('/agent/demos/:id/logs', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, DemoLogsRequestSchema);
    await ownRow(c, 'demo_projects', id);
    check(await c.var.db.from('demo_build_logs').insert(req.entries.map((e) => ({ ...e, demo_id: id, user_id: c.var.userId }))), 'logs');
    return c.json({ ok: true });
  });

  app.post('/agent/demos/:id/github', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, UpsertGithubRepoRequestSchema);
    await ownRow(c, 'demo_projects', id);
    const db = c.var.db;
    const existing = await db.from('github_repositories').select('id, commits').eq('demo_id', id).eq('user_id', c.var.userId).maybeSingle();
    const commits = ((existing.data?.commits as unknown[]) ?? []).concat(req.commit ? [req.commit] : []).slice(-50);
    const values = {
      user_id: c.var.userId,
      demo_id: id,
      owner: req.owner,
      name: req.name,
      html_url: req.html_url,
      default_branch: req.default_branch,
      private: req.private,
      latest_commit_sha: req.commit?.sha ?? undefined,
      commits,
    };
    check(await db.from('github_repositories').upsert(values, { onConflict: 'demo_id' }), 'github repo');
    return c.json({ ok: true });
  });

  app.post('/agent/demos/:id/deployments', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, CreateDeploymentRequestSchema);
    await ownRow(c, 'demo_projects', id);
    const row = check(await c.var.db.from('deployments').insert({ ...req, demo_id: id, user_id: c.var.userId }).select('id').single(), 'deployment');
    return c.json(row);
  });

  app.post('/agent/deployments/:id', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, UpdateDeploymentRequestSchema);
    await ownRow(c, 'deployments', id);
    const done = req.status === 'live' || req.status === 'failed' || req.status === 'limit_reached';
    check(
      await c.var.db
        .from('deployments')
        .update({
          ...req,
          verified_at: req.verified ? new Date().toISOString() : undefined,
          finished_at: done ? new Date().toISOString() : undefined,
        })
        .eq('id', id)
        .eq('user_id', c.var.userId),
      'update deployment',
    );
    return c.json({ ok: true });
  });

  app.post('/agent/demos/:id/qa', async (c) => {
    const id = param(c, 'id');
    const req = await body(c, CreateQaResultRequestSchema);
    await ownRow(c, 'demo_projects', id);
    if (req.deployment_id) await ownRow(c, 'deployments', req.deployment_id);
    const prefix = `${c.var.userId}/${id}/`;
    for (const s of req.screenshots) {
      if (!s.storage_path.startsWith(prefix)) throw new ApiError(400, 'Screenshot path outside this demo');
    }
    const { screenshots, ...result } = req;
    const row = check(await c.var.db.from('qa_results').insert({ ...result, demo_id: id, user_id: c.var.userId }).select('id').single(), 'qa result') as { id: string };
    if (screenshots.length) {
      check(
        await c.var.db.from('qa_screenshots').insert(screenshots.map((s) => ({ ...s, qa_result_id: row.id, demo_id: id, user_id: c.var.userId }))),
        'qa screenshots',
      );
    }
    return c.json(row);
  });

  app.post('/agent/storage/upload-url', async (c) => {
    const req = await body(c, UploadUrlRequestSchema);
    await ownRow(c, 'demo_projects', req.demo_id);
    const path = `${c.var.userId}/${req.demo_id}/${Date.now()}-${req.filename}`;
    const { data, error } = await c.var.db.storage.from('qa-screenshots').createSignedUploadUrl(path);
    if (error || !data) throw new ApiError(500, `Could not create upload URL: ${error?.message ?? 'unknown'}`);
    return c.json({ path, signed_url: data.signedUrl, token: data.token });
  });

  // ---- Proposals & notifications ---------------------------------------------
  app.post('/agent/proposals', async (c) => {
    const req = await body(c, CreateProposalRequestSchema);
    await ownRow(c, 'jobs', req.job_id);
    if (req.demo_id) await ownRow(c, 'demo_projects', req.demo_id);
    const db = c.var.db;
    const latest = await db.from('proposals').select('version').eq('job_id', req.job_id).eq('user_id', c.var.userId).order('version', { ascending: false }).limit(1).maybeSingle();
    const version = ((latest.data?.version as number | undefined) ?? 0) + 1;
    if (version > 1) {
      await db.from('proposals').update({ status: 'superseded' }).eq('job_id', req.job_id).eq('user_id', c.var.userId).in('status', ['draft', 'copied']);
    }
    const row = check(await db.from('proposals').insert({ ...req, version, user_id: c.var.userId, status: 'draft' }).select('id, version').single(), 'proposal');
    return c.json(row);
  });

  app.post('/agent/notifications', async (c) => {
    const req = await body(c, CreateNotificationRequestSchema);
    if (req.job_id) await ownRow(c, 'jobs', req.job_id);
    const row = check(
      await c.var.db
        .from('notifications')
        .insert({ ...req, user_id: c.var.userId, sent_at: req.status === 'sent' ? new Date().toISOString() : null })
        .select('id')
        .single(),
      'notification',
    );
    return c.json(row);
  });

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  return app;
}
