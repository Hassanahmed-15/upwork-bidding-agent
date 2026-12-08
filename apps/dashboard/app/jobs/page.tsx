'use client';

import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { BriefcaseBusiness, ExternalLink, Info, LayoutGrid, Plus, Rows3, Search, Star, Trash2 } from 'lucide-react';
import { formatBudget, JOB_STATUSES, JOB_STATUS_LABELS, type JobStatus } from '@uba/shared';
import { Button, Card, EmptyState, ErrorBox, Input, Notice, PageHeader, Select, Skeleton, Table, Td, Th } from '@/components/ui';
import { JobStatusBadge } from '@/components/status';
import { ImportJobDialog } from '@/components/import-job-dialog';
import { useToast } from '@/components/toast';
import { cn, formatDate, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { JobRow } from '@/lib/types';

const LIST_COLUMNS =
  'id, title, url, skills, job_type, fixed_budget, hourly_min, hourly_max, currency, client, posted_at, discovered_at, status, status_changed_at, source, saved_for_later, proposals_text';

type JobListRow = Pick<
  JobRow,
  | 'id'
  | 'title'
  | 'url'
  | 'skills'
  | 'job_type'
  | 'fixed_budget'
  | 'hourly_min'
  | 'hourly_max'
  | 'currency'
  | 'client'
  | 'posted_at'
  | 'discovered_at'
  | 'status'
  | 'status_changed_at'
  | 'source'
  | 'saved_for_later'
  | 'proposals_text'
>;

function JobsInner() {
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>(params.get('status') ?? 'active');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState<'discovered' | 'posted'>('discovered');
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [importOpen, setImportOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const toast = useToast();

  const jobs = useQuery<JobListRow[]>(
    async () => unwrap(await supabase().from('jobs').select(LIST_COLUMNS).order('discovered_at', { ascending: false }).limit(1000)) as JobListRow[],
    [],
    { realtime: ['jobs'] },
  );

  const filtered = useMemo(() => {
    const rows = jobs.data ?? [];
    const text = q.trim().toLowerCase();
    const out = rows.filter((j) => {
      if (status === 'active' && (j.status === 'ARCHIVED' || j.status === 'REJECTED')) return false;
      if (status === 'saved' && !j.saved_for_later) return false;
      if (status !== 'all' && status !== 'active' && status !== 'saved' && j.status !== status) return false;
      if (source && j.source !== source) return false;
      if (text) {
        const hay = `${j.title} ${j.skills.join(' ')} ${j.client?.country ?? ''}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
    if (sort === 'posted') out.sort((a, b) => new Date(b.posted_at ?? 0).getTime() - new Date(a.posted_at ?? 0).getTime());
    return out;
  }, [jobs.data, q, status, source, sort]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const j of jobs.data ?? []) m.set(j.status, (m.get(j.status) ?? 0) + 1);
    return m;
  }, [jobs.data]);

  async function clearSearchResults() {
    if (!window.confirm('Delete all discovered and archived jobs you have not analysed, built a demo for or written a proposal for?')) return;
    setClearing(true);
    try {
      const n = unwrap(await supabase().rpc('clear_my_discovered_jobs')) as number;
      toast.success(`Cleared ${n} job${n === 1 ? '' : 's'}`);
      void jobs.reload();
    } catch (e) {
      toast.error('Could not clear jobs', e);
    } finally {
      setClearing(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Jobs"
        description="Every job found by a search you ran or imported manually. Search results you didn't act on are cleared automatically after 24 hours."
        actions={
          <div className="flex gap-2">
            <Button icon={<Trash2 className="size-4" />} loading={clearing} onClick={() => void clearSearchResults()}>
              Clear search results
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setImportOpen(true)}>
              Import job
            </Button>
          </div>
        }
      />

      <Notice tone="info" icon={<Info className="size-4" />} className="mb-4">
        Jobs are shown as Upwork returns them, filtered only by your preferences. Pick a job and click Analyse — the agent never ranks or scores jobs.
      </Notice>

      <Card className="mb-4 p-3">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, skills, country…" className="pl-9" />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-52">
              <option value="active">Active jobs</option>
              <option value="all">All statuses</option>
              <option value="saved">Saved for later</option>
              {JOB_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {JOB_STATUS_LABELS[s]} ({counts.get(s) ?? 0})
                </option>
              ))}
            </Select>
            <Select value={source} onChange={(e) => setSource(e.target.value)} className="sm:w-36">
              <option value="">Any source</option>
              <option value="upwork_mcp">Upwork MCP</option>
              <option value="manual">Manual import</option>
            </Select>
            <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="sm:w-40">
              <option value="discovered">Newest found</option>
              <option value="posted">Newest posted</option>
            </Select>
            <div className="hidden overflow-hidden rounded-lg border border-border sm:flex">
              {(['table', 'cards'] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={cn('px-2.5', view === v ? 'bg-surface-2 text-fg' : 'text-subtle hover:text-fg')}
                  aria-label={v === 'table' ? 'Table view' : 'Card view'}
                >
                  {v === 'table' ? <Rows3 className="size-4" /> : <LayoutGrid className="size-4" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      <ErrorBox error={jobs.error} className="mb-4" />

      {jobs.loading && !jobs.data ? (
        <Card className="space-y-3 p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </Card>
      ) : !filtered.length ? (
        <Card>
          <EmptyState
            icon={<BriefcaseBusiness className="size-5" />}
            title={jobs.data?.length ? 'No jobs match these filters' : 'No jobs yet'}
            description={
              jobs.data?.length
                ? 'Try clearing the search or switching the status filter to "All statuses".'
                : 'Run a search from the Overview page (you get reminders at your scheduled times) or import a job manually.'
            }
            action={
              !jobs.data?.length && (
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setImportOpen(true)}>
                  Import a job
                </Button>
              )
            }
          />
        </Card>
      ) : view === 'cards' ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((j) => (
            <JobCard key={j.id} job={j} />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:hidden">
            {filtered.map((j) => (
              <JobCard key={j.id} job={j} />
            ))}
          </div>
          <Card className="hidden overflow-hidden sm:block">
            <Table>
              <thead>
                <tr>
                  <Th>Job</Th>
                  <Th>Budget</Th>
                  <Th>Client</Th>
                  <Th>Posted</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((j) => (
                  <tr key={j.id} className="transition hover:bg-surface-2/60">
                    <Td className="max-w-md">
                      <a href={`/jobs/view/?id=${j.id}`} className="font-medium text-fg hover:text-brand">
                        {j.title}
                      </a>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {j.skills.slice(0, 4).map((s) => (
                          <span key={s} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
                            {s}
                          </span>
                        ))}
                        {j.source === 'manual' && <span className="rounded bg-info-soft px-1.5 py-0.5 text-[11px] text-info">manual</span>}
                        {j.saved_for_later && <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] text-brand">saved</span>}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap text-muted">{formatBudget(j)}</Td>
                    <Td className="whitespace-nowrap">
                      <div className="text-fg">{j.client?.country ?? <span className="text-subtle italic">Not available</span>}</div>
                      {j.client?.rating != null && (
                        <div className="flex items-center gap-1 text-xs text-muted">
                          <Star className="size-3 fill-current text-warning" /> {j.client.rating.toFixed(1)}
                        </div>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap text-muted" >
                      <span title={j.posted_at ? formatDate(j.posted_at, true) : 'Posting date not available'}>{j.posted_at ? timeAgo(j.posted_at) : '—'}</span>
                    </Td>
                    <Td>
                      <JobStatusBadge status={j.status as JobStatus} />
                    </Td>
                    <Td className="text-right">
                      {j.url && (
                        <a href={j.url} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-md p-1.5 text-subtle hover:bg-surface-3 hover:text-fg" title="Open on Upwork">
                          <ExternalLink className="size-4" />
                        </a>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </>
      )}
      {!!filtered.length && <p className="mt-3 text-xs text-subtle">{filtered.length} of {jobs.data?.length ?? 0} jobs</p>}

      <ImportJobDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={() => void jobs.reload()} />
    </>
  );
}

function JobCard({ job: j }: { job: JobListRow }) {
  return (
    <a href={`/jobs/view/?id=${j.id}`} className="flex flex-col rounded-xl border border-border bg-surface p-4 shadow-card transition hover:border-border-strong">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm font-medium text-fg">{j.title}</div>
          <div className="mt-1 text-xs text-muted">{formatBudget(j)}</div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1">
        {j.skills.slice(0, 4).map((s) => (
          <span key={s} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
            {s}
          </span>
        ))}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-muted">
        <span className="truncate">
          {j.client?.country ?? 'Country n/a'} · {j.posted_at ? timeAgo(j.posted_at) : `found ${timeAgo(j.discovered_at)}`}
        </span>
        <JobStatusBadge status={j.status as JobStatus} />
      </div>
    </a>
  );
}

export default function JobsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40" />}>
      <JobsInner />
    </Suspense>
  );
}
