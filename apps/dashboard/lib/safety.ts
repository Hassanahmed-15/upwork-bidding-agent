'use client';

// Upwork safety governor, dashboard side. The agent enforces the limits (it is the only
// component that talks to Upwork); the dashboard shows live usage and explains blocks.
import { DEFAULT_PREFERENCES, PreferencesSchema } from '@uba/shared';
import { supabase } from './supabase';
import { unwrap, useAgentStatus, useQuery } from './hooks';

export interface UpworkUsage {
  searches_today: number;
  calls_today: number;
  fetches_today: number;
  proposals_today: number;
  last_search_at: string | null;
  next_search_allowed_at: string | null;
  limits: {
    max_upwork_searches_per_day: number;
    min_minutes_between_searches: number;
    max_upwork_calls_per_day: number;
    max_job_fetches_per_day: number;
    max_proposals_per_day: number;
  };
}

const timeFmt = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function useUpworkSafety() {
  const agent = useAgentStatus();
  const usage = (agent.heartbeat?.system?.upwork_usage as UpworkUsage | null | undefined) ?? null;

  const queued = useQuery<number>(
    async () => {
      const res = await supabase().from('agent_tasks').select('id', { count: 'exact', head: true }).eq('type', 'search_jobs').in('status', ['queued', 'running']);
      if (res.error) throw res.error;
      return res.count ?? 0;
    },
    [],
    { realtime: ['agent_tasks'] },
  );

  const submissions = useQuery<{ today: number; warnAt: number }>(
    async () => {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      const [jobs, prefs] = await Promise.all([
        supabase().from('jobs').select('id', { count: 'exact', head: true }).eq('status', 'SUBMITTED').gte('status_changed_at', since),
        supabase().from('user_preferences').select('data').maybeSingle(),
      ]);
      if (jobs.error) throw jobs.error;
      const data = (unwrap(prefs) as { data?: Record<string, unknown> } | null)?.data ?? {};
      const parsed = PreferencesSchema.safeParse(Object.keys(data).length ? data : DEFAULT_PREFERENCES);
      return { today: jobs.count ?? 0, warnAt: parsed.success ? parsed.data.usage_limits.submissions_warning_per_day : 15 };
    },
    [],
    { realtime: ['jobs'] },
  );

  let searchBlocked: string | null = null;
  if ((queued.data ?? 0) > 0) searchBlocked = 'A search is already queued or running.';
  else if (usage) {
    const l = usage.limits;
    if (usage.searches_today >= l.max_upwork_searches_per_day) {
      searchBlocked = `Daily limit reached (${usage.searches_today}/${l.max_upwork_searches_per_day} searches).${usage.next_search_allowed_at ? ` Next search at ${timeFmt(usage.next_search_allowed_at)}.` : ''}`;
    } else if (usage.next_search_allowed_at && Date.parse(usage.next_search_allowed_at) > Date.now()) {
      searchBlocked = `Searches are spaced ${l.min_minutes_between_searches} min apart. Next search at ${timeFmt(usage.next_search_allowed_at)}.`;
    } else if (usage.calls_today >= l.max_upwork_calls_per_day) {
      searchBlocked = `Daily Upwork call limit reached (${usage.calls_today}/${l.max_upwork_calls_per_day}).`;
    }
  }

  const sub = submissions.data;
  const submissionWarning =
    sub && sub.today >= sub.warnAt
      ? `You've marked ${sub.today} proposals as submitted in the last 24 hours. High-volume bidding can look like spam to Upwork: consider pausing and focusing on your best-fit jobs.`
      : null;

  return { usage, searchBlocked, submissionWarning, agentOnline: agent.online };
}
