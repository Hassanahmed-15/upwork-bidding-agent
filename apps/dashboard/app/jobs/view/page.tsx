'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Ban, CircleHelp, FileText, History, MonitorPlay, Sparkles } from 'lucide-react';
import { formatBudget, JOB_STATUS_LABELS, type JobStatus } from '@uba/shared';
import { Card, CardBody, CardHeader, Dialog, EmptyState, ErrorBox, List, Notice, ScoreRing, SectionTitle, Skeleton } from '@/components/ui';
import { JobStatusBadge, DemoStatusBadge, QaBadge } from '@/components/status';
import { AnalysisSummary, ClientCard, DemoPlanView, EstimateChips, JobFacts, planToRequirements, ScoreBreakdown } from '@/components/analysis-view';
import { ApprovalPanel, JobActions } from '@/components/job-actions';
import { formatDate, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/hooks';
import type { ApprovalRow, DemoProjectRow, JobAnalysisRow, JobRow, JobStatusHistoryRow, ProposalRow } from '@/lib/types';

interface Detail {
  job: JobRow | null;
  analysis: JobAnalysisRow | null;
  history: JobStatusHistoryRow[];
  demo: DemoProjectRow | null;
  proposal: ProposalRow | null;
  approval: ApprovalRow | null;
}

async function loadDetail(id: string): Promise<Detail> {
  const sb = supabase();
  const [job, analysis, history, demo, proposal, approval] = await Promise.all([
    sb.from('jobs').select('*').eq('id', id).maybeSingle(),
    sb.from('job_analyses').select('*').eq('job_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('job_status_history').select('*').eq('job_id', id).order('created_at', { ascending: true }),
    sb.from('demo_projects').select('*').eq('job_id', id).maybeSingle(),
    sb.from('proposals').select('*').eq('job_id', id).neq('status', 'superseded').order('version', { ascending: false }).limit(1).maybeSingle(),
    sb.from('approvals').select('*').eq('job_id', id).order('decided_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  return {
    job: unwrap(job) as JobRow | null,
    analysis: unwrap(analysis) as JobAnalysisRow | null,
    history: (unwrap(history) as JobStatusHistoryRow[]) ?? [],
    demo: unwrap(demo) as DemoProjectRow | null,
    proposal: unwrap(proposal) as ProposalRow | null,
    approval: unwrap(approval) as ApprovalRow | null,
  };
}

function JobDetailInner() {
  const id = useSearchParams().get('id') ?? '';
  const [approveOpen, setApproveOpen] = useState(false);
  const [showFull, setShowFull] = useState(false);
  const q = useQuery<Detail>(() => loadDetail(id), [id], { realtime: ['jobs', 'demo_projects', 'proposals'], enabled: !!id });

  if (!id) return <EmptyState title="No job selected" description="Open a job from the Jobs page." />;
  if (q.loading && !q.data)
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64" />
      </div>
    );
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  if (!d.job) return <EmptyState icon={<CircleHelp className="size-5" />} title="Job not found" description="It may have been deleted, or it belongs to another account." />;

  const job = d.job;
  const a = d.analysis?.analysis ?? null;
  const plan = d.analysis?.demo_plan ?? null;
  const longDesc = job.description.length > 1200;

  return (
    <>
      <a href="/jobs/" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Jobs
      </a>

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <ScoreRing score={job.match_score} size={56} />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-fg">{job.title}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
              <JobStatusBadge status={job.status} />
              <span>{formatBudget(job)}</span>
              <span>·</span>
              <span>{job.posted_at ? `posted ${timeAgo(job.posted_at)}` : 'posting date not available'}</span>
              <span>·</span>
              <span>status since {timeAgo(job.status_changed_at)}</span>
            </div>
          </div>
        </div>
        <JobActions jobId={job.id} status={job.status} url={job.url} onChanged={() => void q.reload()} onApprove={() => setApproveOpen(true)} />
      </div>

      {job.status === 'FAILED' && (
        <Notice tone="danger" title="This job failed" icon={<AlertTriangle className="size-4" />} className="mb-4">
          {job.failure_reason ?? 'No failure reason recorded.'} Use Retry to resume from the right stage.
        </Notice>
      )}
      {job.status === 'AWAITING_DEMO_APPROVAL' && (
        <Notice tone="warning" title="Waiting for your approval" icon={<Sparkles className="size-4" />} className="mb-4">
          Review the analysis and demo plan below. No demo is built until you approve.
        </Notice>
      )}
      {!!job.filter_violations?.length && (
        <Notice tone="neutral" title="Excluded by your preference filters" icon={<Ban className="size-4" />} className="mb-4">
          <List items={job.filter_violations} />
        </Notice>
      )}

      {job.purged_at && (
        <Notice tone="info" title="Job details removed after 30 days">
          Upwork&apos;s API terms limit how long job data may be kept, so this job&apos;s description, client details and analysis were removed on {formatDate(job.purged_at)}. Your proposal and demo are kept. Open the job on Upwork to see it again.
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title="Job description" />
            <CardBody>
              <div className={showFull || !longDesc ? '' : 'relative max-h-80 overflow-hidden'}>
                <p className="prose-pre text-sm leading-relaxed text-fg">{job.description || <span className="text-subtle italic">No description</span>}</p>
                {!showFull && longDesc && <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-surface to-transparent" />}
              </div>
              {longDesc && (
                <button onClick={() => setShowFull(!showFull)} className="mt-2 text-sm font-medium text-brand hover:underline">
                  {showFull ? 'Show less' : 'Show full description'}
                </button>
              )}
              {!!job.skills.length && (
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {job.skills.map((s) => (
                    <span key={s} className="rounded-md bg-surface-2 px-2 py-0.5 text-xs text-muted">
                      {s}
                    </span>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Job analysis"
              description={d.analysis ? `By ${d.analysis.model} · ${formatDate(d.analysis.created_at, true)}` : undefined}
              icon={<Sparkles className="size-4" />}
            />
            <CardBody>
              {a ? (
                <div className="space-y-5">
                  <EstimateChips a={a} />
                  <AnalysisSummary a={a} />
                </div>
              ) : (
                <EmptyState
                  title={job.status === 'ANALYSING' ? 'Analysis in progress' : 'Not analysed yet'}
                  description={job.status === 'ANALYSING' ? 'The Job Analyst agent is working on it.' : 'The local agent analyses new jobs automatically. Jobs excluded by your filters are not analysed.'}
                />
              )}
            </CardBody>
          </Card>

          {plan && (
            <Card>
              <CardHeader title="Proposed demo plan" description="Draft from the Website Planner agent. You can edit the requirements when approving." icon={<MonitorPlay className="size-4" />} />
              <CardBody>
                <DemoPlanView plan={plan} />
              </CardBody>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {d.analysis && (
            <Card>
              <CardHeader title={`Match score: ${d.analysis.score}/100`} description="Weighted across six dimensions" />
              <CardBody>
                <ScoreBreakdown breakdown={d.analysis.score_breakdown} />
                {(!!d.analysis.notes?.length || !!d.analysis.filter_unknowns?.length) && (
                  <div className="mt-5 space-y-3 border-t border-border pt-4">
                    {!!d.analysis.notes?.length && (
                      <div>
                        <SectionTitle>Scoring notes</SectionTitle>
                        <List items={d.analysis.notes} />
                      </div>
                    )}
                    {!!d.analysis.filter_unknowns?.length && (
                      <div>
                        <SectionTitle>Couldn&apos;t check (data missing)</SectionTitle>
                        <List items={d.analysis.filter_unknowns} />
                        <p className="mt-2 text-xs text-subtle">Missing information never excludes a job on its own.</p>
                      </div>
                    )}
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {(d.demo || d.proposal) && (
            <Card>
              <CardHeader title="Pipeline" />
              <CardBody className="space-y-3">
                {d.demo && (
                  <a href={`/demos/view/?id=${d.demo.id}`} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 hover:bg-surface-2">
                    <span className="flex items-center gap-2 text-sm font-medium text-fg">
                      <MonitorPlay className="size-4 text-muted" /> Demo
                    </span>
                    <span className="flex gap-1.5">
                      <DemoStatusBadge status={d.demo.status} />
                      <QaBadge status={d.demo.qa_status} />
                    </span>
                  </a>
                )}
                {d.proposal && (
                  <a href={`/proposals/view/?id=${d.proposal.id}`} className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 hover:bg-surface-2">
                    <span className="flex items-center gap-2 text-sm font-medium text-fg">
                      <FileText className="size-4 text-muted" /> Proposal v{d.proposal.version}
                    </span>
                    <span className="text-xs text-muted">{d.proposal.status}</span>
                  </a>
                )}
                {d.approval?.decision === 'approved' && d.approval.demo_requirements && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted">Approved requirements</summary>
                    <pre className="prose-pre mt-2 rounded-lg bg-surface-2 p-3 font-mono text-[11px] text-muted">{d.approval.demo_requirements}</pre>
                  </details>
                )}
              </CardBody>
            </Card>
          )}

          <ClientCard job={job} analysis={d.analysis} />

          <Card>
            <CardHeader title="Job details" />
            <CardBody>
              <JobFacts job={job} />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Status history" icon={<History className="size-4" />} />
            <CardBody>
              <ol className="space-y-3">
                {d.history.map((h) => (
                  <li key={h.id} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-fg">{JOB_STATUS_LABELS[h.to_status as JobStatus] ?? h.to_status}</span>
                      <span className="text-xs text-subtle" title={formatDate(h.created_at, true)}>
                        {timeAgo(h.created_at)}
                      </span>
                    </div>
                    <div className="text-xs text-muted">
                      by {h.actor}
                      {h.reason ? ` · ${h.reason}` : ''}
                    </div>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>
      </div>

      <Dialog open={approveOpen} onClose={() => setApproveOpen(false)} wide title="Approve demo creation" description={job.title}>
        <ApprovalPanel
          jobId={job.id}
          plan={plan}
          initialRequirements={planToRequirements(plan, a)}
          onDone={() => {
            setApproveOpen(false);
            void q.reload();
          }}
        />
      </Dialog>
    </>
  );
}

export default function JobDetailPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <JobDetailInner />
    </Suspense>
  );
}
