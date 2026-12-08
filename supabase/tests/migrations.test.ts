/**
 * Applies every migration to a real Postgres (PGlite, WASM) with minimal Supabase
 * stubs (roles, auth.uid(), storage schema) and verifies the security-critical
 * behaviour: RLS isolation, the state machine, the approval gate and the agent RPCs.
 */
import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { JOB_TRANSITIONS } from '../../packages/shared/src/statuses';

const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

const SUPABASE_STUBS = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

let db: PGlite;

async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

async function asService<T>(fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role service_role;`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role;`);
  }
}

async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  const res = await db.query<T>(sql, params);
  return res.rows[0] as T;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUBS);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    } catch (err) {
      throw new Error(`Migration ${f} failed: ${(err as Error).message}`);
    }
  }
  await db.exec(`insert into auth.users (id, email) values ('${USER_A}', 'a@example.com'), ('${USER_B}', 'b@example.com');`);
}, 60_000);

describe('schema bootstrap', () => {
  it('creates profile, preferences and the three default Asia/Karachi schedules for a new user', async () => {
    const prefs = await one<{ n: number }>(`select count(*)::int as n from public.user_preferences where user_id = $1`, [USER_A]);
    expect(prefs.n).toBe(1);
    const sched = await db.query<{ time_of_day: string; timezone: string }>(
      `select time_of_day, timezone from public.search_schedules where user_id = $1 order by time_of_day`,
      [USER_A],
    );
    expect(sched.rows).toEqual([
      { time_of_day: '09:00', timezone: 'Asia/Karachi' },
      { time_of_day: '14:00', timezone: 'Asia/Karachi' },
      { time_of_day: '21:00', timezone: 'Asia/Karachi' },
    ]);
  });

  it('keeps the SQL transition table identical to the TypeScript state machine', async () => {
    const rows = await db.query<{ from_status: string; to_status: string }>(`select from_status, to_status from public.job_status_transitions`);
    const sql = new Set(rows.rows.map((r) => `${r.from_status}>${r.to_status}`));
    const ts = new Set(Object.entries(JOB_TRANSITIONS).flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`)));
    expect(sql).toEqual(ts);
  });
});

describe('agent RPCs (service role)', () => {
  let jobId: string;

  it('upserts jobs and deduplicates by Upwork id and canonical URL', async () => {
    const jobs = [
      { upwork_job_id: '~01aaaabbbbcccc1111', canonical_url: 'https://www.upwork.com/jobs/~01aaaabbbbcccc1111', url: 'https://www.upwork.com/jobs/x_~01aaaabbbbcccc1111', title: 'Landing page for a dental clinic', description: 'Need a Next.js site', job_type: 'fixed', fixed_budget: 500, skills: ['Next.js'], client: { country: 'United States', rating: 4.9 }, source: 'upwork_mcp', proposals_min: 5 },
    ];
    const first = await asService(() => db.query<{ id: string; created: boolean }>(`select * from public.upsert_jobs($1::uuid, $2::jsonb)`, [USER_A, JSON.stringify(jobs)]));
    expect(first.rows[0]!.created).toBe(true);
    jobId = first.rows[0]!.id;

    const again = [{ ...jobs[0], proposals_min: 10, client: { total_hires: 3 } }];
    const second = await asService(() => db.query<{ id: string; created: boolean }>(`select * from public.upsert_jobs($1::uuid, $2::jsonb)`, [USER_A, JSON.stringify(again)]));
    expect(second.rows[0]).toEqual({ id: jobId, created: false });

    const row = await one<{ proposals_min: number; client: Record<string, unknown>; status: string }>(`select proposals_min, client, status from public.jobs where id = $1`, [jobId]);
    expect(row.proposals_min).toBe(10);
    expect(row.client).toMatchObject({ country: 'United States', rating: 4.9, total_hires: 3 });
    expect(row.status).toBe('DISCOVERED');

    // Same canonical URL without an id is still a duplicate.
    const byUrl = await asService(() =>
      db.query<{ id: string; created: boolean }>(`select * from public.upsert_jobs($1::uuid, $2::jsonb)`, [
        USER_A,
        JSON.stringify([{ upwork_job_id: null, canonical_url: 'https://www.upwork.com/jobs/~01aaaabbbbcccc1111', title: 'dup', source: 'upwork_mcp' }]),
      ]),
    );
    expect(byUrl.rows[0]!.created).toBe(false);
  });

  it('enforces valid status transitions and records history', async () => {
    await asService(() => db.query(`select public.transition_job($1, 'ANALYSING', 'analysis started', 'agent')`, [jobId]));
    await expect(asService(() => db.query(`select public.transition_job($1, 'READY_FOR_REVIEW', null, 'agent')`, [jobId]))).rejects.toThrow(/Invalid job status transition: ANALYSING -> READY_FOR_REVIEW/);
    await asService(() => db.query(`select public.transition_job($1, 'AWAITING_DEMO_APPROVAL', 'score 82', 'agent')`, [jobId]));
    const hist = await db.query<{ to_status: string; actor: string; reason: string | null }>(`select to_status, actor, reason from public.job_status_history where job_id = $1 order by id`, [jobId]);
    expect(hist.rows.map((r) => r.to_status)).toEqual(['DISCOVERED', 'ANALYSING', 'AWAITING_DEMO_APPROVAL']);
    expect(hist.rows[2]).toMatchObject({ actor: 'agent', reason: 'score 82' });
  });

  it('rejects stale optimistic-concurrency transitions', async () => {
    await expect(asService(() => db.query(`select public.transition_job($1, 'SHORTLISTED', null, 'agent', null, 'ANALYSING')`, [jobId]))).rejects.toThrow(/expected ANALYSING/);
  });

  it('refuses to insert a job directly in a later status', async () => {
    await expect(db.query(`insert into public.jobs (user_id, title, source, status) values ($1, 'x', 'manual', 'BUILDING')`, [USER_A])).rejects.toThrow(/must start in DISCOVERED/);
  });

  it('does not let a user queue a demo build except through approve_job', async () => {
    await expect(asUser(USER_A, () => db.query(`insert into public.agent_tasks (user_id, type, job_id) values ($1, 'build_demo', $2)`, [USER_A, jobId]))).rejects.toThrow(/permission denied/);
    await expect(asUser(USER_A, () => db.query(`update public.jobs set status = 'DEMO_QUEUED' where id = $1`, [jobId]))).rejects.toThrow(/permission denied/);
    await expect(asUser(USER_A, () => db.query(`select public.enqueue_task($1, 'build_demo', $2)`, [USER_A, jobId]))).rejects.toThrow(/permission denied/);
  });

  it('approve_job queues exactly one build task and moves the job to DEMO_QUEUED', async () => {
    const res = await asUser(USER_A, () => db.query<{ approve_job: string }>(`select public.approve_job($1, 'Focus on the booking flow', null)`, [jobId]));
    const taskId = res.rows[0]!.approve_job;
    expect(taskId).toMatch(/[0-9a-f-]{36}/);
    const job = await one<{ status: string }>(`select status from public.jobs where id = $1`, [jobId]);
    expect(job.status).toBe('DEMO_QUEUED');
    const approvals = await one<{ n: number; req: string }>(`select count(*)::int as n, max(demo_requirements) as req from public.approvals where job_id = $1 and decision = 'approved'`, [jobId]);
    expect(approvals).toEqual({ n: 1, req: 'Focus on the booking flow' });
    // A second approval is refused because the job is no longer awaiting approval.
    await expect(asUser(USER_A, () => db.query(`select public.approve_job($1)`, [jobId]))).rejects.toThrow(/must be awaiting demo approval/);
  });

  it('user B cannot see or approve user A jobs', async () => {
    const visible = await asUser(USER_B, () => db.query(`select id from public.jobs`));
    expect(visible.rows).toHaveLength(0);
    await expect(asUser(USER_B, () => db.query(`select public.approve_job($1)`, [jobId]))).rejects.toThrow(/Job not found/);
    const tasks = await asUser(USER_B, () => db.query(`select id from public.agent_tasks`));
    expect(tasks.rows).toHaveLength(0);
  });

  it('claims tasks atomically and recovers expired leases', async () => {
    const claimed = await asService(() => db.query<{ id: string; type: string; attempts: number; status: string }>(`select id, type, attempts, status from public.claim_agent_task($1, 'mac-1', null, 60)`, [USER_A]));
    expect(claimed.rows).toHaveLength(1);
    expect(claimed.rows[0]).toMatchObject({ type: 'build_demo', attempts: 1, status: 'running' });
    const none = await asService(() => db.query(`select * from public.claim_agent_task($1, 'mac-1', null, 60)`, [USER_A]));
    expect(none.rows).toHaveLength(0);

    await db.query(`update public.agent_tasks set lease_expires_at = now() - interval '1 minute' where id = $1`, [claimed.rows[0]!.id]);
    const reclaimed = await asService(() => db.query<{ id: string; attempts: number }>(`select id, attempts from public.claim_agent_task($1, 'mac-1', null, 60)`, [USER_A]));
    expect(reclaimed.rows[0]).toMatchObject({ id: claimed.rows[0]!.id, attempts: 2 });

    // After max attempts the expired task is failed, not requeued.
    await db.query(`update public.agent_tasks set lease_expires_at = now() - interval '1 minute' where id = $1`, [claimed.rows[0]!.id]);
    await asService(() => db.query(`select * from public.claim_agent_task($1, 'mac-1', null, 60)`, [USER_A]));
    const final = await one<{ status: string }>(`select status from public.agent_tasks where id = $1`, [claimed.rows[0]!.id]);
    expect(final.status).toBe('failed');
  });

  it('deduplicates queued tasks by dedupe key', async () => {
    const a = await asUser(USER_A, () => db.query<{ run_search_now: string }>(`select public.run_search_now()`));
    const b = await asUser(USER_A, () => db.query<{ run_search_now: string }>(`select public.run_search_now()`));
    expect(a.rows[0]!.run_search_now).toBe(b.rows[0]!.run_search_now);
  });
});

describe('manual import and user RPCs', () => {
  it('imports a manual job, enqueues it, and refuses duplicates and non-Upwork URLs', async () => {
    const id = await asUser(USER_B, () =>
      db.query<{ import_manual_job: string }>(`select public.import_manual_job($1, $2, $3, 'fixed', 300, null, null, array['React'], null, $4, $5)`, [
        'https://www.upwork.com/jobs/~01ffff0000eeee9999',
        'Restaurant website',
        'Menu and reservations',
        '~01ffff0000eeee9999',
        'https://www.upwork.com/jobs/~01ffff0000eeee9999',
      ]),
    );
    expect(id.rows[0]!.import_manual_job).toBeTruthy();
    const task = await one<{ type: string }>(`select type from public.agent_tasks where job_id = $1`, [id.rows[0]!.import_manual_job]);
    expect(task.type).toBe('import_job');
    await expect(
      asUser(USER_B, () => db.query(`select public.import_manual_job($1, 'dup', '', 'unknown', null, null, null, '{}', null, '~01ffff0000eeee9999', null)`, ['https://www.upwork.com/jobs/~01ffff0000eeee9999'])),
    ).rejects.toThrow(/already in your list/);
    await expect(asUser(USER_B, () => db.query(`select public.import_manual_job('https://evil.example.com/x', 't', '')`))).rejects.toThrow(/must be an https:\/\/www.upwork.com link/);
  });

  it('lets users edit preferences/proposal text but not proposal bodies or job fields', async () => {
    await asUser(USER_A, () => db.query(`update public.user_preferences set data = '{"skills":["React"]}' where user_id = $1`, [USER_A]));
    const p = await one<{ data: { skills: string[] } }>(`select data from public.user_preferences where user_id = $1`, [USER_A]);
    expect(p.data.skills).toEqual(['React']);
    await expect(asUser(USER_A, () => db.query(`update public.jobs set title = 'hacked' where user_id = $1`, [USER_A]))).rejects.toThrow(/permission denied/);
  });

  it('dashboard_stats returns counts for the calling user only', async () => {
    const stats = await asUser(USER_A, () => db.query<{ dashboard_stats: Record<string, number> }>(`select public.dashboard_stats()`));
    expect(stats.rows[0]!.dashboard_stats.total_jobs).toBe(1);
    expect(stats.rows[0]!.dashboard_stats.building).toBe(1);
  });
});

describe('Upwork compliance', () => {
  it('purges job content after 30 days but keeps proposals and demos', async () => {
    const [{ id }] = (await asService(() =>
      db.query<{ id: string }>(`select * from public.upsert_jobs($1::uuid, $2::jsonb)`, [
        USER_B,
        JSON.stringify([{ upwork_job_id: '~01old0000000000aa', canonical_url: 'https://www.upwork.com/jobs/~01old0000000000aa', title: 'Old job', description: 'Secret details', client: { country: 'US', rating: 5 }, source: 'upwork_mcp', source_data: { raw: true } }]),
      ]),
    )).rows as [{ id: string }];
    await db.query(`insert into public.job_analyses (job_id, user_id, model, score, analysis) values ($1, $2, 'm', 80, '{"client_wants":"x"}')`, [id, USER_B]);
    const demo = await one<{ id: string }>(`insert into public.demo_projects (user_id, job_id, name, slug) values ($1, $2, 'Old demo', 'old-demo') returning id`, [USER_B, id]);
    await db.query(`insert into public.proposals (user_id, job_id, demo_id, body) values ($1, $2, $3, 'My proposal text')`, [USER_B, id, demo.id]);
    await db.query(`update public.jobs set discovered_at = now() - interval '31 days' where id = $1`, [id]);

    const res = await asUser(USER_B, () => db.query<{ purge_my_expired_data: { jobs_purged: number } }>(`select public.purge_my_expired_data()`));
    expect(res.rows[0]!.purge_my_expired_data.jobs_purged).toBe(1);

    const job = await one<{ title: string; description: string; client: object; source_data: unknown; purged_at: string | null; upwork_job_id: string }>(`select title, description, client, source_data, purged_at, upwork_job_id from public.jobs where id = $1`, [id]);
    expect(job.description).toBe('');
    expect(job.title).not.toContain('Old job');
    expect(job.client).toEqual({});
    expect(job.source_data).toBeNull();
    expect(job.purged_at).not.toBeNull();
    expect(job.upwork_job_id).toBe('~01old0000000000aa'); // kept only to prevent re-importing
    expect((await one<{ n: number }>(`select count(*)::int as n from public.job_analyses where job_id = $1`, [id])).n).toBe(0);
    expect((await one<{ body: string }>(`select body from public.proposals where job_id = $1`, [id])).body).toBe('My proposal text');
    expect((await one<{ n: number }>(`select count(*)::int as n from public.demo_projects where id = $1`, [demo.id])).n).toBe(1);

    // Recent jobs are untouched, and users cannot call the service-level purge for others.
    const recent = await one<{ n: number }>(`select count(*)::int as n from public.jobs where user_id = $1 and purged_at is null`, [USER_B]);
    expect(recent.n).toBeGreaterThan(0);
    await expect(asUser(USER_B, () => db.query(`select public.purge_expired_upwork_data($1, 30)`, [USER_A]))).rejects.toThrow(/permission denied/);
  });

  it('clears client details after 24 hours but keeps the job (API & MCP Terms §8.5)', async () => {
    const [{ id }] = (await asService(() =>
      db.query<{ id: string }>(`select * from public.upsert_jobs($1::uuid, $2::jsonb)`, [
        USER_B,
        JSON.stringify([{ upwork_job_id: '~01day0000000000bb', canonical_url: 'https://www.upwork.com/jobs/~01day0000000000bb', title: 'Yesterday job', description: 'Still needed', client: { country: 'US', rating: 4.5, total_spent: 900 }, source: 'upwork_mcp', source_data: { raw: 1 } }]),
      ]),
    )).rows as [{ id: string }];
    await db.query(`insert into public.job_analyses (job_id, user_id, model, score, analysis, client_analysis) values ($1, $2, 'm', null, '{"client_wants":"x"}', '{"summary":"y"}')`, [id, USER_B]);
    await db.query(`update public.jobs set discovered_at = now() - interval '25 hours' where id = $1`, [id]);
    await db.query(`update public.job_analyses set created_at = now() - interval '25 hours' where job_id = $1`, [id]);
    const res = await asUser(USER_B, () => db.query<{ purge_my_expired_data: { client_details_cleared: number } }>(`select public.purge_my_expired_data()`));
    expect(res.rows[0]!.purge_my_expired_data.client_details_cleared).toBeGreaterThanOrEqual(1);
    const job = await one<{ title: string; description: string; client: object; source_data: unknown; purged_at: string | null }>(`select title, description, client, source_data, purged_at from public.jobs where id = $1`, [id]);
    expect(job).toMatchObject({ title: 'Yesterday job', description: 'Still needed', client: {}, source_data: null, purged_at: null });
    const a = await one<{ client_analysis: unknown; score: number | null }>(`select client_analysis, score from public.job_analyses where job_id = $1`, [id]);
    expect(a).toEqual({ client_analysis: null, score: null });
  });

  it('deletes untouched search results after 24 hours and on "clear now", keeping jobs you worked on', async () => {
    const mk = (n: string) => ({ upwork_job_id: `~01clr00000000000${n}`, canonical_url: `https://www.upwork.com/jobs/~01clr00000000000${n}`, title: `Clear ${n}`, description: 'x', source: 'upwork_mcp' });
    const rows = (await asService(() => db.query<{ id: string }>(`select * from public.upsert_jobs($1::uuid, $2::jsonb)`, [USER_B, JSON.stringify([mk('a1'), mk('a2'), mk('a3'), mk('a4')])]))).rows;
    const [oldId, analysedId, freshId, hiddenId] = rows.map((r) => r.id) as [string, string, string, string];
    await db.query(`insert into public.job_analyses (job_id, user_id, model, score, analysis) values ($1, $2, 'm', null, '{}')`, [analysedId, USER_B]);
    await asService(() => db.query(`select public.transition_job($1, 'ARCHIVED', 'Hidden by your filters')`, [hiddenId])).catch(() => db.query(`update public.jobs set status = 'ARCHIVED' where id = $1`, [hiddenId]));
    await db.query(`update public.jobs set discovered_at = now() - interval '25 hours' where id = any($1::uuid[])`, [[oldId, analysedId, hiddenId]]);

    const res = await asUser(USER_B, () => db.query<{ purge_my_expired_data: { discovered_jobs_cleared: number } }>(`select public.purge_my_expired_data()`));
    expect(res.rows[0]!.purge_my_expired_data.discovered_jobs_cleared).toBeGreaterThanOrEqual(2);
    const left = async () => (await db.query<{ id: string }>(`select id from public.jobs where id = any($1::uuid[])`, [[oldId, analysedId, freshId, hiddenId]])).rows.map((r) => r.id).sort();
    expect(await left()).toEqual([analysedId, freshId].sort());

    const now = await asUser(USER_B, () => db.query<{ clear_my_discovered_jobs: number }>(`select public.clear_my_discovered_jobs()`));
    expect(now.rows[0]!.clear_my_discovered_jobs).toBeGreaterThanOrEqual(1);
    expect(await left()).toEqual([analysedId]);
    await expect(asUser(USER_B, () => db.query(`select public.clear_untouched_jobs($1, interval '0')`, [USER_A]))).rejects.toThrow(/permission denied/);
  });

  it('marks dashboard-started searches as user-directed', async () => {
    const t = await one<{ payload: { trigger: string } }>(`select payload from public.agent_tasks where user_id = $1 and type = 'search_jobs' limit 1`, [USER_A]);
    expect(t.payload.trigger).toBe('manual');
  });
});

describe('agent tokens', () => {
  it('stores only a hash, authenticates by hash, and rate limits', async () => {
    const res = await asUser(USER_A, () => db.query<{ create_agent_token: string }>(`select public.create_agent_token('test')`));
    const token = res.rows[0]!.create_agent_token;
    expect(token).toMatch(/^uba_[0-9a-f]{64}$/);
    const hash = createHash('sha256').update(token).digest('hex');

    await expect(asUser(USER_A, () => db.query(`select token_hash from public.agent_tokens`))).rejects.toThrow(/permission denied/);
    const listed = await asUser(USER_A, () => db.query<{ token_prefix: string }>(`select token_prefix from public.agent_tokens`));
    expect(listed.rows[0]!.token_prefix).toBe(token.slice(0, 10));

    const ok = await asService(() => db.query<{ user_id: string; allowed: boolean }>(`select * from public.agent_authenticate($1, 2)`, [hash]));
    expect(ok.rows[0]).toMatchObject({ user_id: USER_A, allowed: true });
    await asService(() => db.query(`select * from public.agent_authenticate($1, 2)`, [hash]));
    const limited = await asService(() => db.query<{ allowed: boolean }>(`select * from public.agent_authenticate($1, 2)`, [hash]));
    expect(limited.rows[0]!.allowed).toBe(false);

    const bad = await asService(() => db.query(`select * from public.agent_authenticate($1, 2)`, ['0'.repeat(64)]));
    expect(bad.rows).toHaveLength(0);

    await expect(asUser(USER_A, () => db.query(`select * from public.agent_authenticate($1, 2)`, [hash]))).rejects.toThrow(/permission denied/);
  });
});
