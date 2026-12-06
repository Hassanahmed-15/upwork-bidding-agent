'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { DEFAULT_PREFERENCES, PreferencesSchema, type Preferences } from '@uba/shared';
import { errorMessage, supabase } from './supabase';
import type { HeartbeatRow } from './types';
import { isAgentOnline } from './format';

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const sb = supabase();
    let active = true;
    sb.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = sb.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      setLoading(false);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return { session, user: session?.user ?? null, loading };
}

export type RealtimeTable = 'jobs' | 'agent_tasks' | 'activity_log' | 'agent_heartbeats' | 'demo_projects' | 'proposals';

interface QueryState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * Fetch data on mount/deps change and refresh (debounced) whenever a row in one of
 * the given realtime tables changes. Realtime respects RLS, so only own rows arrive.
 */
export function useQuery<T>(
  fetcher: () => Promise<T>,
  deps: unknown[],
  opts: { realtime?: RealtimeTable[]; pollMs?: number; enabled?: boolean } = {},
): QueryState<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const channelId = useId();
  const enabled = opts.enabled ?? true;

  const reload = useCallback(async () => {
    try {
      const result = await fetcherRef.current();
      setData(result);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    setLoading(true);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);

  const tablesKey = (opts.realtime ?? []).join(',');
  useEffect(() => {
    if (!enabled || !tablesKey) return;
    const sb = supabase();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void reload(), 400);
    };
    let channel = sb.channel(`rt-${channelId}-${tablesKey}`);
    for (const table of tablesKey.split(',')) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, schedule);
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void sb.removeChannel(channel);
    };
  }, [tablesKey, enabled, channelId, reload]);

  useEffect(() => {
    if (!enabled || !opts.pollMs) return;
    const t = setInterval(() => void reload(), opts.pollMs);
    return () => clearInterval(t);
  }, [opts.pollMs, enabled, reload]);

  return { data, error, loading, reload };
}

/** Throw on Supabase error, otherwise return data. */
export function unwrap<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw new Error(errorMessage(res.error));
  return res.data as T;
}

/** Latest heartbeat from any agent, with a live online/offline flag. */
export function useAgentStatus() {
  const q = useQuery<HeartbeatRow | null>(
    async () => {
      const res = await supabase().from('agent_heartbeats').select('*').order('last_seen_at', { ascending: false }).limit(1).maybeSingle();
      return unwrap(res) as HeartbeatRow | null;
    },
    [],
    { realtime: ['agent_heartbeats'], pollMs: 60_000 },
  );
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  return { ...q, heartbeat: q.data ?? null, online: isAgentOnline(q.data?.last_seen_at) };
}

export function parsePreferences(raw: unknown): { prefs: Preferences; valid: boolean; issues: string[] } {
  const obj = raw && typeof raw === 'object' && Object.keys(raw as object).length ? raw : DEFAULT_PREFERENCES;
  const parsed = PreferencesSchema.safeParse(obj);
  if (parsed.success) return { prefs: parsed.data, valid: true, issues: [] };
  return {
    prefs: DEFAULT_PREFERENCES,
    valid: false,
    issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
  };
}

export function usePreferences(userId: string | undefined) {
  return useQuery(
    async () => {
      const res = await supabase().from('user_preferences').select('data, portfolio_seeded').eq('user_id', userId!).maybeSingle();
      const row = unwrap(res) as { data: unknown; portfolio_seeded: boolean } | null;
      return { ...parsePreferences(row?.data), portfolio_seeded: row?.portfolio_seeded ?? false, exists: !!row };
    },
    [userId],
    { enabled: !!userId },
  );
}
