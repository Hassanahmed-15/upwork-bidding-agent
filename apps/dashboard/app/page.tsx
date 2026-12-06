'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  BriefcaseBusiness,
  CheckSquare,
  Cloud,
  FileText,
  Hammer,
  ListFilter,
  Search,
  Send,
} from 'lucide-react';
import { formatBudget, type JobStatus } from '@uba/shared';
import { Button, Card, CardBody, CardHeader, EmptyState, ErrorBox, PageHeader, Skeleton } from '@/components/ui';
import { useToast } from '@/components/toast';
import { JobStatusBadge } from '@/components/status';
import { ActivityFeed } from '@/components/activity-feed';
import { cn, timeAgo } from '@/lib/format';
import { rpc, supabase } from '@/lib/supabase';
import { unwrap, useAgentStatus, useQuery } from '@/lib/hooks';
import { useUpworkSafety } from '@/lib/safety';
import type { ActivityRow, DashboardStats, JobRow } from '@/lib/types';

const PAGES_FREE_DEPLOYS = 500;

function Stat({ label, value, icon, href, tone = 'neutral', hint }: { label: string; value: number | undefined; icon: React.ReactNode; href: string; tone?: 'neutral' | 'warning' | 'danger' | 'success' | 'brand'; hint?: string }) {
  const toneCls = {
    neutral: 'bg-surface-2 text-muted',
    brand: 'bg-brand-soft text-brand',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-danger-soft text-danger',
    success: 'bg-success-soft text-success',
  }[tone];
  return (
    <a href={href} className="group rounded-xl border border-border bg-surface p-4 shadow-card transition hover:border-border-strong">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted">{label}</span>
        <span className={cn('flex size-7 items-center justify-center rounded-lg', toneCls)}>{icon}</span>
      </div>
      <div className="mt-3 text-2xl font-semibold tracking-tight text-fg tabular-nums">{value ?? <Skeleton className="h-7 w-10" />}</div>
      {hint && <div className="mt-1 text-xs text-subtle">{hint}</div>}
    </a>
  );
}

export default function OverviewPage() {
  const toast = useToast();
  const [searching, setSearching] = useState(false);
  const stats = useQuery<DashboardStats>(async () => (await rpc<DashboardStats>('dashboard_stats')) as DashboardStats, [], {
    realtime: ['jobs', 'agent_tasks', 'demo_projects'],
  });
  const activity = useQuery<ActivityRow[]>(
    async () => unwrap(await supabase().from('activity_log').select('*').order('created_at', { ascending: false }).limit(15)) as ActivityRow[],
    [],
    { realtime: ['activity_log'] },
  );
  const awaiting = useQuery<JobRow[]>(
    async () =>
      unwrap(
        await supabase().from('jobs').select('*').eq('status', 'AWAITING_DEMO_APPROVAL').order('status_changed_at', { ascending: false }).limit(5),
      ) as JobRow[],
    [],
    { realtime: ['jobs'] },
  );
  const inFlight = useQuery<JobRow[]>(
    async () =>
      unwrap(
        await supabase()
          .from('jobs')
          .select('*')
          .in('status', ['ANALYSING', 'DEMO_QUEUED', 'BUILDING', 'DEPLOYING', 'TESTING', 'FIXING', 'WRITING_PROPOSAL'] satisfies JobStatus[])
          .order('status_changed_at', { ascending: false })
          .limit(6),
      ) as JobRow[],
    [],
    { realtime: ['jobs'] },
  );
  const agent = useAgentStatus();
  const safety = useUpworkSafety();
  const s = stats.data;

  async function runSearch() {
    setSearching(true);
    try {
      await rpc('run_search_now');
      toast.success('Search queued', agent.online ? 'The local agent will pick it up shortly.' : 'The agent is offline; it will run when your MacBook reconnects.');
    } catch (e) {
      toast.error('Could not queue search', e);
    } finally {
      setSearching(false);
    }
  }

  const deploys = s?.deployments_this_month ?? 0;

  return (
    <>
      <PageHeader
        title="Overview"
        description="What the agent has found, what needs your decision, and what it's working on."
        actions={
          <>
            <div className="flex flex-col items-end gap-1">
              <Button variant="primary" icon={<Search className="size-4" />} loading={searching} onClick={runSearch} disabled={!!safety.searchBlocked} title={safety.searchBlocked ?? undefined}>
                Run search now
              </Button>
              <span className="text-xs text-muted" data-testid="upwork-safety-meter">
                {safety.searchBlocked
                  ? safety.searchBlocked
                  : safety.usage
                    ? `Upwork safety: ${safety.usage.searches_today}/${safety.usage.limits.max_upwork_searches_per_day} searches today`
                    : 'Upwork safety limits are enforced by the agent'}
              </span>
            </div>
          </>
        }
      />
      <ErrorBox error={stats.error} className="mb-4" />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Jobs discovered" value={s?.total_jobs} icon={<BriefcaseBusiness className="size-4" />} href="/jobs/" hint={s ? `${s.discovered_today} in the last 24h` : undefined} />
        <Stat label="Shortlisted" value={s?.shortlisted} icon={<ListFilter className="size-4" />} href="/jobs/?status=SHORTLISTED" tone="brand" />
        <Stat label="Awaiting approval" value={s?.awaiting_approval} icon={<CheckSquare className="size-4" />} href="/approvals/" tone="warning" />
        <Stat label="Demos in progress" value={s?.building} icon={<Hammer className="size-4" />} href="/demos/" tone="brand" />
        <Stat label="Demos deployed" value={s?.deployed} icon={<Cloud className="size-4" />} href="/demos/" tone="success" />
        <Stat label="Proposals ready" value={s?.proposals_ready} icon={<FileText className="size-4" />} href="/proposals/" tone="success" hint={s ? `${s.submitted} submitted` : undefined} />
        <Stat label="Failed" value={s?.failed} icon={<AlertTriangle className="size-4" />} href="/jobs/?status=FAILED" tone={s && s.failed > 0 ? 'danger' : 'neutral'} />
        <Stat label="Queued tasks" value={s?.queued_tasks} icon={<Send className="size-4" />} href="/activity/?tab=queue" hint={agent.online ? 'Agent online' : 'Waiting for agent'} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title="Waiting for your approval"
              description="No demo is built until you approve it."
              icon={<CheckSquare className="size-4" />}
              action={
                <a href="/approvals/" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                  Review all <ArrowRight className="size-3" />
                </a>
              }
            />
            {awaiting.loading ? (
              <CardBody className="space-y-3">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </CardBody>
            ) : !awaiting.data?.length ? (
              <EmptyState icon={<CheckSquare className="size-5" />} title="Nothing to approve" description="Pick a job on the Jobs page and click Analyse this job. It appears here for your decision." />
            ) : (
              <ul className="divide-y divide-border">
                {awaiting.data.map((j) => (
                  <li key={j.id}>
                    <a href={`/jobs/view/?id=${j.id}`} className="flex items-center gap-4 px-5 py-3 transition hover:bg-surface-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-fg">{j.title}</div>
                        <div className="mt-0.5 text-xs text-muted">
                          {formatBudget(j)} · {j.client?.country ?? 'Country not available'} · found {timeAgo(j.discovered_at)}
                        </div>
                      </div>
                      <ArrowRight className="size-4 text-subtle" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="In progress" description="Jobs the local agent is currently working on." icon={<Hammer className="size-4" />} />
            {inFlight.loading ? (
              <CardBody>
                <Skeleton className="h-10" />
              </CardBody>
            ) : !inFlight.data?.length ? (
              <EmptyState title="Idle" description="Analysis, demo builds, QA and proposal writing show up here while they run." />
            ) : (
              <ul className="divide-y divide-border">
                {inFlight.data.map((j) => (
                  <li key={j.id}>
                    <a href={`/jobs/view/?id=${j.id}`} className="flex items-center gap-3 px-5 py-3 transition hover:bg-surface-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-fg">{j.title}</div>
                        <div className="mt-0.5 text-xs text-muted">since {timeAgo(j.status_changed_at)}</div>
                      </div>
                      <JobStatusBadge status={j.status} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Local agent" icon={<Bot className="size-4" />} />
            <CardBody>
              {agent.loading ? (
                <Skeleton className="h-16" />
              ) : !agent.heartbeat ? (
                <div className="text-sm text-muted">
                  The agent has never connected. Create a token in <a className="text-brand hover:underline" href="/settings/?tab=tokens">Settings → Agent tokens</a> and start it on your MacBook.
                </div>
              ) : (
                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className={cn('size-2.5 rounded-full', agent.online ? 'bg-success' : 'bg-subtle')} />
                    <span className="font-medium text-fg">{agent.online ? (agent.heartbeat.status === 'busy' ? 'Online, working' : 'Online') : 'Offline'}</span>
                  </div>
                  <div className="text-xs text-muted">
                    {agent.heartbeat.hostname || agent.heartbeat.agent_id} · v{agent.heartbeat.version || '?'} · last seen {timeAgo(agent.heartbeat.last_seen_at)}
                  </div>
                  {!agent.online && <div className="text-xs text-muted">Tasks stay queued until the MacBook reconnects.</div>}
                  <a href="/settings/?tab=integrations" className="inline-flex items-center gap-1 pt-1 text-xs font-medium text-brand hover:underline">
                    Integration status <ArrowRight className="size-3" />
                  </a>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Cloudflare Pages usage" description="Free plan: 500 deployments per month" icon={<Cloud className="size-4" />} />
            <CardBody>
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-2xl font-semibold text-fg tabular-nums">{deploys}</span>
                <span className="text-muted">/ {PAGES_FREE_DEPLOYS}</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3">
                <div className={cn('h-full rounded-full', deploys / PAGES_FREE_DEPLOYS > 0.8 ? 'bg-warning' : 'bg-brand')} style={{ width: `${Math.min(100, (deploys / PAGES_FREE_DEPLOYS) * 100)}%` }} />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Recent activity"
              action={
                <a href="/activity/" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                  All <ArrowRight className="size-3" />
                </a>
              }
            />
            <CardBody className="py-2">
              <ActivityFeed rows={activity.data} loading={activity.loading} compact />
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
