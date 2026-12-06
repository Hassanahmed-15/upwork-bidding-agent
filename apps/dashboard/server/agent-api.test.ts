import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAgentApi, sha256Hex, type AgentApiEnv } from './agent-api';

/**
 * Minimal Supabase fake: records every query and lets tests script responses.
 * Enough to verify authentication, rate limiting, validation and user scoping.
 */
type Call = { table?: string; rpc?: string; op: string; filters: [string, unknown][]; values?: unknown; args?: unknown };

function fakeDb(opts: { tokenHash: string; userId: string; allowed?: boolean; rows?: Record<string, Record<string, unknown>[]> }) {
  const calls: Call[] = [];
  const rows = opts.rows ?? {};
  const builder = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    calls.push(call);
    const result = () => {
      const data = (rows[table] ?? []).filter((r) => call.filters.every(([k, v]) => (k in r ? r[k] === v : true)));
      return { data, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (v: unknown) => ((call.op = 'insert'), (call.values = v), b),
      update: (v: unknown) => ((call.op = 'update'), (call.values = v), b),
      upsert: (v: unknown) => ((call.op = 'upsert'), (call.values = v), b),
      eq: (k: string, v: unknown) => (call.filters.push([k, v]), b),
      in: () => b,
      order: () => b,
      limit: () => b,
      maybeSingle: async () => ({ data: result().data[0] ?? null, error: null }),
      single: async () => ({ data: result().data[0] ?? { id: 'new-id' }, error: null }),
      then: (resolve: (v: unknown) => void) => resolve(result()),
    };
    return b;
  };
  const db = {
    from: builder,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ rpc: name, op: 'rpc', filters: [], args });
      if (name === 'agent_authenticate') {
        if (args.p_token_hash !== opts.tokenHash) return { data: [], error: null };
        return { data: [{ user_id: opts.userId, token_id: 'tok', allowed: opts.allowed ?? true }], error: null };
      }
      if (name === 'claim_agent_task') return { data: [], error: null };
      if (name === 'transition_job') return { data: { id: args.p_job_id, status: args.p_to }, error: null };
      return { data: null, error: null };
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

const TOKEN = 'uba_' + 'a'.repeat(64);
const USER = '11111111-1111-4111-8111-111111111111';
const JOB = '33333333-3333-4333-8333-333333333333';
const OTHER_JOB = '44444444-4444-4444-8444-444444444444';
const env: AgentApiEnv = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service' };

async function setup(extra: Partial<Parameters<typeof fakeDb>[0]> = {}) {
  const f = fakeDb({ tokenHash: await sha256Hex(TOKEN), userId: USER, rows: { jobs: [{ id: JOB, user_id: USER }] }, ...extra });
  const app = createAgentApi(() => f.db);
  const req = (path: string, init: RequestInit = {}, token: string | null = TOKEN) =>
    app.request(
      `/api${path}`,
      { ...init, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } },
      env,
    );
  return { ...f, req };
}

describe('agent API', () => {
  it('serves an unauthenticated health check', async () => {
    const { req } = await setup();
    const res = await req('/health', {}, null);
    expect(res.status).toBe(200);
  });

  it('rejects missing, malformed and unknown tokens', async () => {
    const { req } = await setup();
    expect((await req('/agent/config', {}, null)).status).toBe(401);
    expect((await req('/agent/config', {}, 'not-a-token')).status).toBe(401);
    expect((await req('/agent/config', {}, 'uba_' + 'b'.repeat(64))).status).toBe(401);
  });

  it('returns 429 when the rate limit is exceeded', async () => {
    const { req } = await setup({ allowed: false });
    const res = await req('/agent/config');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
  });

  it('returns config with default preferences when none are saved', async () => {
    const { req } = await setup();
    const res = await req('/agent/config');
    expect(res.status).toBe(200);
    const json = (await res.json()) as { preferences: Record<string, unknown> & { timezone: string; ai_models: { default_model: string } } };
    expect(json.preferences.timezone).toBe('Asia/Karachi');
    expect(json.preferences.ai_models.default_model).toBe('qwen3.5:9b');
    expect(json.preferences).not.toHaveProperty('scoring_weights'); // no AI scoring (API & MCP Terms §5.9)
  });

  it('validates payloads', async () => {
    const { req } = await setup();
    const res = await req('/agent/heartbeat', { method: 'POST', body: JSON.stringify({ status: 'sleeping' }) });
    expect(res.status).toBe(400);
    const bad = await req('/agent/heartbeat', { method: 'POST', body: '{not json' });
    expect(bad.status).toBe(400);
  });

  it('scopes job access to the token owner', async () => {
    const { req } = await setup();
    const res = await req(`/agent/jobs/${OTHER_JOB}/transition`, { method: 'POST', body: JSON.stringify({ to: 'ANALYSING' }) });
    expect(res.status).toBe(404);
  });

  it('never lets the agent approve demos or mark proposals submitted', async () => {
    const { req } = await setup();
    const t = await req(`/agent/jobs/${JOB}/transition`, { method: 'POST', body: JSON.stringify({ to: 'DEMO_QUEUED' }) });
    expect(t.status).toBe(403);
    const s = await req(`/agent/jobs/${JOB}/transition`, { method: 'POST', body: JSON.stringify({ to: 'SUBMITTED' }) });
    expect(s.status).toBe(403);
    const q = await req('/agent/tasks', { method: 'POST', body: JSON.stringify({ type: 'build_demo', job_id: JOB }) });
    expect(q.status).toBe(403);
  });

  it('refuses searches that were not started by the user (Upwork API & MCP Terms)', async () => {
    const { req } = await setup();
    const timer = await req('/agent/tasks', { method: 'POST', body: JSON.stringify({ type: 'search_jobs', payload: { trigger: 'schedule' } }) });
    expect(timer.status).toBe(403);
    const none = await req('/agent/tasks', { method: 'POST', body: JSON.stringify({ type: 'search_jobs' }) });
    expect(none.status).toBe(403);
    const cli = await req('/agent/tasks', { method: 'POST', body: JSON.stringify({ type: 'search_jobs', payload: { trigger: 'cli' } }) });
    expect(cli.status).toBe(200);
  });

  it('passes valid transitions through the transition_job RPC as the agent actor', async () => {
    const { req, calls } = await setup();
    const res = await req(`/agent/jobs/${JOB}/transition`, { method: 'POST', body: JSON.stringify({ to: 'ANALYSING', reason: 'start' }) });
    expect(res.status).toBe(200);
    const rpc = calls.find((c) => c.rpc === 'transition_job');
    expect(rpc?.args).toMatchObject({ p_job_id: JOB, p_to: 'ANALYSING', p_actor: 'agent', p_reason: 'start' });
  });

  it('forces user_id on inserted rows regardless of payload', async () => {
    const { req, calls } = await setup();
    const res = await req('/agent/activity', {
      method: 'POST',
      body: JSON.stringify({ events: [{ event: 'x', message: 'hello', user_id: 'someone-else' }] }),
    });
    expect(res.status).toBe(200);
    const insert = calls.find((c) => c.table === 'activity_log' && c.op === 'insert');
    expect((insert?.values as { user_id: string }[])[0]!.user_id).toBe(USER);
  });

  it('rejects oversized bodies', async () => {
    const { req } = await setup();
    const res = await req('/agent/activity', { method: 'POST', body: 'x'.repeat(1_100_000) });
    expect(res.status).toBe(413);
  });
});
