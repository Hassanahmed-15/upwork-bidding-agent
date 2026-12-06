'use client';

import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Ban, Search } from 'lucide-react';
import { Button, Card, CardBody, EmptyState, ErrorBox, Input, PageHeader, Select, Skeleton, Table, Tabs, Td, Th } from '@/components/ui';
import { ActivityFeed } from '@/components/activity-feed';
import { TaskStatusBadge } from '@/components/status';
import { useToast } from '@/components/toast';
import { formatDate, formatDuration, timeAgo, titleCase } from '@/lib/format';
import { rpc, supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { ActivityRow, AgentRunRow, AgentTaskRow, LogLevel } from '@/lib/types';
import { Badge } from '@/components/ui';

type TabId = 'log' | 'runs' | 'queue';

function ActivityInner() {
  const params = useSearchParams();
  const initial = (params.get('tab') as TabId) ?? 'log';
  const [tab, setTab] = useState<TabId>(['log', 'runs', 'queue'].includes(initial) ? initial : 'log');
  const [level, setLevel] = useState<'' | LogLevel>('');
  const [event, setEvent] = useState('');
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(200);
  const toast = useToast();

  const log = useQuery<ActivityRow[]>(
    async () => {
      let qb = supabase().from('activity_log').select('*').order('created_at', { ascending: false }).limit(limit);
      if (level) qb = qb.eq('level', level);
      if (event) qb = qb.eq('event', event);
      return unwrap(await qb) as ActivityRow[];
    },
    [level, event, limit],
    { realtime: ['activity_log'] },
  );
  const runs = useQuery<AgentRunRow[]>(async () => unwrap(await supabase().from('agent_runs').select('*').order('started_at', { ascending: false }).limit(200)) as AgentRunRow[], [], {
    realtime: ['agent_tasks'],
    pollMs: 30_000,
  });
  const tasks = useQuery<AgentTaskRow[]>(async () => unwrap(await supabase().from('agent_tasks').select('*').order('created_at', { ascending: false }).limit(200)) as AgentTaskRow[], [], {
    realtime: ['agent_tasks'],
  });

  const events = useMemo(() => [...new Set((log.data ?? []).map((r) => r.event))].sort(), [log.data]);
  const filteredLog = useMemo(() => {
    const t = text.trim().toLowerCase();
    return t ? (log.data ?? []).filter((r) => r.message.toLowerCase().includes(t)) : log.data;
  }, [log.data, text]);

  const queued = (tasks.data ?? []).filter((t) => t.status === 'queued' || t.status === 'running').length;

  async function cancel(id: string) {
    try {
      await rpc('cancel_task', { p_task_id: id });
      toast.info('Task cancelled');
      void tasks.reload();
    } catch (e) {
      toast.error('Could not cancel', e);
    }
  }

  return (
    <>
      <PageHeader title="Activity & logs" description="A chronological record of every agent action and dashboard decision, so you can see what the system did and why." />
      <Card>
        <div className="px-5 pt-2">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'log', label: 'Activity log' },
              { id: 'runs', label: 'Agent runs' },
              { id: 'queue', label: 'Task queue', count: queued },
            ]}
          />
        </div>

        {tab === 'log' && (
          <CardBody>
            <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
                <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter messages…" className="pl-9" />
              </div>
              <Select value={level} onChange={(e) => setLevel(e.target.value as LogLevel | '')} className="sm:w-36">
                <option value="">All levels</option>
                {(['debug', 'info', 'success', 'warn', 'error'] as LogLevel[]).map((l) => (
                  <option key={l} value={l}>
                    {titleCase(l)}
                  </option>
                ))}
              </Select>
              <Select value={event} onChange={(e) => setEvent(e.target.value)} className="sm:w-52">
                <option value="">All events</option>
                {events.map((ev) => (
                  <option key={ev} value={ev}>
                    {titleCase(ev)}
                  </option>
                ))}
              </Select>
            </div>
            <ErrorBox error={log.error} className="mb-4" />
            <ActivityFeed rows={filteredLog} loading={log.loading} />
            {(log.data?.length ?? 0) >= limit && (
              <div className="mt-4 text-center">
                <Button size="sm" onClick={() => setLimit(limit + 200)}>
                  Load more
                </Button>
              </div>
            )}
          </CardBody>
        )}

        {tab === 'runs' && (
          <>
            <ErrorBox error={runs.error} className="m-4" />
            {runs.loading && !runs.data ? (
              <CardBody>
                <Skeleton className="h-40" />
              </CardBody>
            ) : !runs.data?.length ? (
              <EmptyState title="No agent runs yet" description="Each agent role (analyst, planner, coder, QA, proposal writer…) records a run here with its model and timing." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Started</Th>
                    <Th>Role</Th>
                    <Th>Model</Th>
                    <Th>Status</Th>
                    <Th>Duration</Th>
                    <Th>Summary</Th>
                  </tr>
                </thead>
                <tbody>
                  {runs.data.map((r) => (
                    <tr key={r.id}>
                      <Td className="whitespace-nowrap text-muted">
                        <span title={formatDate(r.started_at, true)}>{timeAgo(r.started_at)}</span>
                      </Td>
                      <Td className="whitespace-nowrap font-medium">{titleCase(r.role)}</Td>
                      <Td className="font-mono text-xs text-muted">{r.model ?? '—'}</Td>
                      <Td>
                        <Badge tone={r.status === 'succeeded' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'running' ? 'info' : 'neutral'}>{r.status}</Badge>
                      </Td>
                      <Td className="whitespace-nowrap text-muted tabular-nums">{formatDuration(r.duration_ms)}</Td>
                      <Td className="max-w-md text-xs">
                        {r.error ? <span className="text-danger">{r.error}</span> : <span className="text-muted">{r.output_summary || r.input_summary || '—'}</span>}
                        {r.job_id && (
                          <a href={`/jobs/view/?id=${r.job_id}`} className="ml-1 text-brand hover:underline">
                            job
                          </a>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </>
        )}

        {tab === 'queue' && (
          <>
            <ErrorBox error={tasks.error} className="m-4" />
            {tasks.loading && !tasks.data ? (
              <CardBody>
                <Skeleton className="h-40" />
              </CardBody>
            ) : !tasks.data?.length ? (
              <EmptyState title="Queue is empty" description="Searches, analyses, demo builds and proposals are queued here. If your MacBook is offline they wait until the agent reconnects." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Created</Th>
                    <Th>Type</Th>
                    <Th>Status</Th>
                    <Th>Attempts</Th>
                    <Th>Details</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {tasks.data.map((t) => (
                    <tr key={t.id}>
                      <Td className="whitespace-nowrap text-muted">
                        <span title={formatDate(t.created_at, true)}>{timeAgo(t.created_at)}</span>
                      </Td>
                      <Td className="whitespace-nowrap font-medium">
                        {titleCase(t.type)}
                        <div className="text-[11px] font-normal text-subtle">by {t.created_by}</div>
                      </Td>
                      <Td>
                        <TaskStatusBadge status={t.status} />
                      </Td>
                      <Td className="text-muted tabular-nums">
                        {t.attempts}/{t.max_attempts}
                      </Td>
                      <Td className="max-w-md text-xs">
                        {t.error && <div className="text-danger">{t.error}</div>}
                        {t.status === 'queued' && new Date(t.run_after).getTime() > Date.now() && <div className="text-muted">Deferred until {formatDate(t.run_after, true)}</div>}
                        {t.status === 'running' && t.claimed_by && <div className="text-muted">Running on {t.claimed_by}</div>}
                        {t.job_id && (
                          <a href={`/jobs/view/?id=${t.job_id}`} className="text-brand hover:underline">
                            View job
                          </a>
                        )}
                      </Td>
                      <Td className="text-right">
                        {t.status === 'queued' && (
                          <Button size="sm" variant="ghost" icon={<Ban className="size-3.5" />} onClick={() => cancel(t.id)}>
                            Cancel
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </>
        )}
      </Card>
    </>
  );
}

export default function ActivityPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <ActivityInner />
    </Suspense>
  );
}
