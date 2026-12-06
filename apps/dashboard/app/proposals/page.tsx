'use client';

import { FileText, Globe, ShieldCheck } from 'lucide-react';
import type { JobStatus } from '@uba/shared';
import { Badge, Card, EmptyState, ErrorBox, Notice, PageHeader, Skeleton } from '@/components/ui';
import { JobStatusBadge } from '@/components/status';
import { formatMoney, hostOf, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import { one } from '@/lib/demos';
import type { JobRow, ProposalRow } from '@/lib/types';

type Row = ProposalRow & { jobs: Pick<JobRow, 'id' | 'title' | 'url' | 'status'> | Pick<JobRow, 'id' | 'title' | 'url' | 'status'>[] | null };

export default function ProposalsPage() {
  const q = useQuery<Row[]>(
    async () => unwrap(await supabase().from('proposals').select('*, jobs(id, title, url, status)').neq('status', 'superseded').order('created_at', { ascending: false })) as Row[],
    [],
    { realtime: ['proposals'] },
  );
  const rows = q.data ?? [];

  return (
    <>
      <PageHeader title="Proposals" description="Tailored drafts written after a demo passes QA. Edit, copy and submit them yourself on Upwork." />
      <Notice tone="info" icon={<ShieldCheck className="size-4" />} className="mb-6">
        Proposals are never submitted automatically and no Connects are spent by the agent. You submit every proposal yourself.
      </Notice>
      <ErrorBox error={q.error} className="mb-4" />
      {q.loading && !q.data ? (
        <div className="space-y-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={<FileText className="size-5" />} title="No proposals yet" description="After an approved demo is deployed and passes QA, the Proposal Writer drafts a proposal here." />
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map((p) => {
            const job = one(p.jobs);
            const text = p.edited_body ?? p.body;
            return (
              <a key={p.id} href={`/proposals/view/?id=${p.id}`} className="block rounded-xl border border-border bg-surface p-4 shadow-card transition hover:border-border-strong">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-fg">{job?.title ?? 'Job'}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      {job && <JobStatusBadge status={job.status as JobStatus} />}
                      <Badge tone={p.status === 'submitted' ? 'success' : p.status === 'copied' ? 'info' : 'neutral'}>{p.status}</Badge>
                      <span>v{p.version}</span>
                      {p.edited_body && <span>edited</span>}
                      <span>{timeAgo(p.created_at)}</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <div className="font-semibold text-fg">
                      {p.suggested_bid_amount != null ? `${formatMoney(p.suggested_bid_amount)}${p.suggested_bid_type === 'hourly' ? '/hr' : ''}` : 'No bid suggested'}
                    </div>
                    <div className="text-xs text-muted">{p.suggested_timeline || '—'}</div>
                  </div>
                </div>
                <p className="mt-3 line-clamp-3 text-sm text-muted">{text}</p>
                {p.demo_url && (
                  <div className="mt-2 flex items-center gap-1.5 text-xs text-brand">
                    <Globe className="size-3.5" /> {hostOf(p.demo_url)}
                  </div>
                )}
              </a>
            );
          })}
        </div>
      )}
    </>
  );
}
