'use client';

import { useState } from 'react';
import { CheckSquare, ChevronDown, ExternalLink, ShieldCheck } from 'lucide-react';
import { formatBudget } from '@uba/shared';
import { Card, CardBody, EmptyState, ErrorBox, Notice, PageHeader, ScoreRing, SectionTitle, Skeleton, Tabs } from '@/components/ui';
import { DemoPlanView, EstimateChips, planToRequirements, ScoreBreakdown } from '@/components/analysis-view';
import { ApprovalPanel } from '@/components/job-actions';
import { cn, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { JobAnalysisRow, JobRow } from '@/lib/types';

interface Item {
  job: JobRow;
  analysis: JobAnalysisRow | null;
}

async function load(): Promise<Item[]> {
  const sb = supabase();
  const jobs = unwrap(await sb.from('jobs').select('*').eq('status', 'AWAITING_DEMO_APPROVAL').order('match_score', { ascending: false, nullsFirst: false })) as JobRow[];
  if (!jobs.length) return [];
  const analyses = unwrap(
    await sb
      .from('job_analyses')
      .select('*')
      .in(
        'job_id',
        jobs.map((j) => j.id),
      )
      .order('created_at', { ascending: false }),
  ) as JobAnalysisRow[];
  const latest = new Map<string, JobAnalysisRow>();
  for (const a of analyses) if (!latest.has(a.job_id)) latest.set(a.job_id, a);
  return jobs.map((job) => ({ job, analysis: latest.get(job.id) ?? null }));
}

export default function ApprovalsPage() {
  const q = useQuery(load, [], { realtime: ['jobs'] });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const items = (q.data ?? []).filter((i) => !hidden.has(i.job.id));

  return (
    <>
      <PageHeader title="Demo approvals" description="Jobs that cleared your approval threshold. Approve to build a demo, or reject or save them for later." />
      <Notice tone="info" icon={<ShieldCheck className="size-4" />} className="mb-6" title="You stay in control">
        The agent never builds a demo, creates a repository or deploys anything for a job you haven&apos;t approved here. Every job you approve gets its own demo.
      </Notice>
      <ErrorBox error={q.error} className="mb-4" />
      {q.loading && !q.data ? (
        <div className="space-y-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : !items.length ? (
        <Card>
          <EmptyState
            icon={<CheckSquare className="size-5" />}
            title="You're all caught up"
            description="When the Job Analyst scores a job at or above your approval threshold, it appears here for review. Shortlisted jobs can also be moved here from the Jobs page."
          />
        </Card>
      ) : (
        <div className="space-y-5">
          {items.map((item) => (
            <ApprovalCard key={item.job.id} item={item} onDone={() => setHidden((s) => new Set(s).add(item.job.id))} />
          ))}
        </div>
      )}
    </>
  );
}

function ApprovalCard({ item, onDone }: { item: Item; onDone: () => void }) {
  const { job, analysis } = item;
  const a = analysis?.analysis ?? null;
  const plan = analysis?.demo_plan ?? null;
  const [tab, setTab] = useState<'analysis' | 'plan' | 'description' | 'score'>('analysis');
  const [expanded, setExpanded] = useState(true);

  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-4 border-b border-border px-5 py-4">
        <ScoreRing score={analysis?.score ?? job.match_score} size={52} />
        <div className="min-w-0 flex-1">
          <a href={`/jobs/view/?id=${job.id}`} className="text-base font-semibold text-fg hover:text-brand">
            {job.title}
          </a>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            <span>{formatBudget(job)}</span>
            <span>{job.client?.country ?? 'Country not available'}</span>
            {job.client?.rating != null && <span>Client {job.client.rating.toFixed(1)}★</span>}
            {job.proposals_text && <span>{job.proposals_text} proposals</span>}
            <span>found {timeAgo(job.discovered_at)}</span>
            {job.url && (
              <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:underline">
                Upwork <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          {a && (
            <div className="mt-3">
              <EstimateChips a={a} />
            </div>
          )}
        </div>
        <button onClick={() => setExpanded(!expanded)} className="rounded-md p-1.5 text-muted hover:bg-surface-2" aria-label={expanded ? 'Collapse' : 'Expand'}>
          <ChevronDown className={cn('size-4 transition', !expanded && '-rotate-90')} />
        </button>
      </div>
      {expanded && (
        <div className="grid grid-cols-1 lg:grid-cols-5">
          <div className="border-b border-border lg:col-span-3 lg:border-r lg:border-b-0">
            <div className="px-5 pt-2">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { id: 'analysis', label: 'Analysis' },
                  { id: 'plan', label: 'Demo plan' },
                  { id: 'description', label: 'Description' },
                  { id: 'score', label: 'Score' },
                ]}
              />
            </div>
            <CardBody className="max-h-[560px] overflow-y-auto">
              {tab === 'analysis' &&
                (a ? (
                  <div className="space-y-4 text-sm">
                    <div>
                      <SectionTitle>What they want</SectionTitle>
                      <p className="text-fg">{a.client_wants}</p>
                    </div>
                    <div>
                      <SectionTitle>Fit</SectionTitle>
                      <p className="text-fg">{a.fit_summary || '—'}</p>
                    </div>
                    {!!a.risks.length && (
                      <div>
                        <SectionTitle>Risks</SectionTitle>
                        <ul className="list-disc space-y-1 pl-5 text-fg">
                          {a.risks.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!!a.missing_information.length && (
                      <div>
                        <SectionTitle>Missing information</SectionTitle>
                        <ul className="list-disc space-y-1 pl-5 text-fg">
                          {a.missing_information.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {a.demo_reason && <p className="text-xs text-muted">Demo: {a.demo_reason}</p>}
                  </div>
                ) : (
                  <p className="text-sm text-subtle italic">No analysis stored for this job.</p>
                ))}
              {tab === 'plan' && (plan ? <DemoPlanView plan={plan} /> : <p className="text-sm text-subtle italic">No demo plan yet. The builder will plan from your requirements text.</p>)}
              {tab === 'description' && <p className="prose-pre text-sm leading-relaxed text-fg">{job.description || '—'}</p>}
              {tab === 'score' && (analysis ? <ScoreBreakdown breakdown={analysis.score_breakdown} /> : <p className="text-sm text-subtle italic">Not scored.</p>)}
            </CardBody>
          </div>
          <div className="bg-surface-2/40 lg:col-span-2">
            <CardBody>
              <ApprovalPanel jobId={job.id} plan={plan} initialRequirements={planToRequirements(plan, a)} onDone={onDone} compact />
            </CardBody>
          </div>
        </div>
      )}
    </Card>
  );
}
