'use client';

import { AlertTriangle, CheckCircle2, CircleHelp, Clock, Gauge, Lightbulb, Palette, Target, XCircle } from 'lucide-react';
import { DIFFICULTY_LABELS, SCORE_DIMENSIONS, type DemoPlan, type JobAnalysisOutput } from '@uba/shared';
import { Badge, Card, CardBody, CardHeader, KeyValue, List, ScoreBar, SectionTitle } from './ui';
import { cn, formatDate, formatMoney, titleCase } from '@/lib/format';
import type { JobAnalysisRow, JobRow, ScoreBreakdownEntry } from '@/lib/types';

const DIMENSION_LABELS: Record<string, string> = {
  skills_match: 'Skills match',
  budget_suitability: 'Budget suitability',
  demo_feasibility: 'Demo feasibility',
  client_quality: 'Client quality',
  requirements_clarity: 'Requirements clarity',
  competition: 'Competition',
};

const SOURCE_LABEL: Record<string, string> = { data: 'from job data', ai: 'AI assessment', blended: 'data + AI', neutral: 'no data (neutral)' };

export function ScoreBreakdown({ breakdown }: { breakdown: Record<string, ScoreBreakdownEntry> }) {
  const keys = SCORE_DIMENSIONS.filter((k) => breakdown[k]);
  return (
    <div className="space-y-4">
      {keys.map((k) => {
        const d = breakdown[k]!;
        return (
          <div key={k}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium text-fg">{DIMENSION_LABELS[k] ?? titleCase(k)}</span>
              <span className="text-xs text-muted tabular-nums">
                {d.score}/100 × {d.weight}% = <span className="font-semibold text-fg">{d.weighted}</span>
              </span>
            </div>
            <ScoreBar score={d.score} />
            <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted">
              <span className={cn(d.source === 'neutral' && 'italic')}>{SOURCE_LABEL[d.source] ?? d.source}</span>
              {d.reason && <span className="text-subtle">· {d.reason}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AnalysisSummary({ a }: { a: JobAnalysisOutput }) {
  return (
    <div className="space-y-5">
      <div>
        <SectionTitle>What the client actually wants</SectionTitle>
        <p className="text-sm leading-relaxed text-fg">{a.client_wants || <span className="text-subtle italic">Not summarised</span>}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <SectionTitle>Required pages</SectionTitle>
          <List items={a.required_pages} empty="None identified" />
        </div>
        <div>
          <SectionTitle>Features</SectionTitle>
          <List items={a.features} empty="None identified" />
        </div>
        <div>
          <SectionTitle>Technical requirements</SectionTitle>
          <List items={a.technical_requirements} empty="None stated" />
        </div>
        <div>
          <SectionTitle>Estimates</SectionTitle>
          <dl className="divide-y divide-border">
            <KeyValue label="Difficulty" value={DIFFICULTY_LABELS[a.difficulty] ?? a.difficulty} />
            <KeyValue label="Effort" value={a.estimated_hours != null ? `~${a.estimated_hours}h${a.estimated_time ? ` (${a.estimated_time})` : ''}` : a.estimated_time} />
            <KeyValue label="Suggested bid" value={a.suggested_bid_amount != null ? `${formatMoney(a.suggested_bid_amount)}${a.suggested_bid_type === 'hourly' ? '/hr' : ' fixed'}` : null} />
            <KeyValue label="Suggested timeline" value={a.suggested_timeline} />
          </dl>
          {a.suggested_bid_rationale && <p className="mt-2 text-xs text-muted">{a.suggested_bid_rationale}</p>}
        </div>
      </div>

      <div className={cn('flex gap-3 rounded-lg border px-4 py-3 text-sm', a.demo_recommended ? 'border-transparent bg-success-soft' : 'border-border bg-surface-2')}>
        {a.demo_recommended ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleHelp className="mt-0.5 size-4 shrink-0 text-muted" />}
        <div>
          <div className="font-medium text-fg">{a.demo_recommended ? 'A demo would likely improve your chances' : 'A demo is optional for this job'}</div>
          {a.demo_reason && <div className="mt-0.5 text-muted">{a.demo_reason}</div>}
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <SectionTitle>
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="size-3.5" /> Risks
            </span>
          </SectionTitle>
          <List items={a.risks} empty="No risks identified" />
        </div>
        <div>
          <SectionTitle>
            <span className="inline-flex items-center gap-1.5">
              <CircleHelp className="size-3.5" /> Missing information
            </span>
          </SectionTitle>
          <List items={a.missing_information} empty="Nothing obviously missing" />
        </div>
      </div>

      <div>
        <SectionTitle>
          <span className="inline-flex items-center gap-1.5">
            <Target className="size-3.5" /> Fit
          </span>
        </SectionTitle>
        <p className="text-sm leading-relaxed text-fg">{a.fit_summary || <span className="text-subtle italic">Not provided</span>}</p>
      </div>
    </div>
  );
}

export function ClientCard({ job, analysis }: { job: JobRow; analysis: JobAnalysisRow | null }) {
  const c = job.client ?? {};
  const ca = analysis?.client_analysis;
  return (
    <Card>
      <CardHeader title="Client" description="Only data provided by the source is shown." />
      <CardBody>
        <dl className="divide-y divide-border">
          <KeyValue label="Country" value={[c.city, c.country].filter(Boolean).join(', ') || null} />
          <KeyValue label="Rating" value={c.rating != null ? `${c.rating.toFixed(2)} / 5${c.reviews_count != null ? ` (${c.reviews_count} reviews)` : ''}` : null} />
          <KeyValue label="Total spent" value={c.total_spent != null ? formatMoney(c.total_spent) : null} />
          <KeyValue label="Hires" value={c.total_hires} />
          <KeyValue label="Jobs posted" value={c.jobs_posted} />
          <KeyValue label="Hire rate" value={c.hire_rate != null ? `${c.hire_rate}%` : null} />
          <KeyValue label="Open jobs" value={c.open_jobs} />
          <KeyValue label="Avg rate paid" value={c.avg_hourly_rate_paid != null ? `${formatMoney(c.avg_hourly_rate_paid)}/hr` : null} />
          <KeyValue label="Payment verified" value={c.payment_verified == null ? null : c.payment_verified ? 'Yes' : 'No'} />
          <KeyValue label="Member since" value={c.member_since} />
          <KeyValue label="Company size" value={c.company_size} />
          <KeyValue label="Industry" value={c.industry} />
        </dl>
        {ca && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {ca.summary && <p className="text-sm text-fg">{ca.summary}</p>}
            {!!ca.positive_signals?.length && (
              <div>
                <SectionTitle>Positive signals</SectionTitle>
                <List items={ca.positive_signals} />
              </div>
            )}
            {!!ca.red_flags?.length && (
              <div>
                <SectionTitle>Red flags</SectionTitle>
                <List items={ca.red_flags} />
              </div>
            )}
            {ca.communication_style && <p className="text-xs text-muted">Communication: {ca.communication_style}</p>}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

export function JobFacts({ job }: { job: JobRow }) {
  return (
    <dl className="divide-y divide-border">
      <KeyValue label="Type" value={job.job_type === 'unknown' ? null : titleCase(job.job_type)} />
      <KeyValue label="Experience level" value={job.experience_level ? titleCase(job.experience_level) : null} />
      <KeyValue label="Category" value={job.category} />
      <KeyValue label="Duration" value={job.duration} />
      <KeyValue label="Workload" value={job.workload} />
      <KeyValue label="Proposals" value={job.proposals_text ?? (job.proposals_min != null ? `${job.proposals_min}${job.proposals_max != null ? `–${job.proposals_max}` : '+'}` : null)} />
      <KeyValue label="Interviewing" value={job.interviewing_count} />
      <KeyValue label="Invites sent" value={job.invites_sent} />
      <KeyValue label="Posted" value={job.posted_at ? formatDate(job.posted_at, true) : null} />
      <KeyValue label="Discovered" value={formatDate(job.discovered_at, true)} />
      <KeyValue label="Source" value={job.source === 'manual' ? 'Manual import' : 'Upwork MCP'} />
      <KeyValue label="Upwork ID" value={job.upwork_job_id} mono />
    </dl>
  );
}

export function DemoPlanView({ plan }: { plan: DemoPlan }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold text-fg">{plan.brand_name || plan.project_name}</span>
        <Badge tone="brand">{plan.stack === 'nextjs' ? 'Next.js + Tailwind' : 'Static HTML'}</Badge>
        <Badge>{plan.site_type}</Badge>
        <Badge>{plan.theme} theme</Badge>
      </div>
      {plan.tagline && <p className="-mt-3 text-sm text-muted">{plan.tagline}</p>}
      {plan.stack_reason && <p className="text-xs text-muted">Stack: {plan.stack_reason}</p>}

      <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Palette className="size-3.5" /> Palette
        </span>
        {[plan.primary_color, plan.accent_color].map((c) => (
          <span key={c} className="inline-flex items-center gap-1.5 font-mono">
            <span className="size-4 rounded border border-border" style={{ background: c }} /> {c}
          </span>
        ))}
        <span>Font: {titleCase(plan.font_style)}</span>
        <span>Tone: {plan.tone}</span>
      </div>

      <div>
        <SectionTitle>Pages ({plan.pages.length})</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2">
          {plan.pages.map((p) => (
            <div key={p.path} className="rounded-lg border border-border bg-surface-2/50 p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-fg">{p.title}</span>
                <code className="text-[11px] text-muted">{p.path}</code>
              </div>
              {p.purpose && <p className="mt-1 text-xs text-muted">{p.purpose}</p>}
              {!!p.sections.length && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {p.sections.map((s, i) => (
                    <span key={`${s.id}-${i}`} className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-muted" title={s.description}>
                      {s.heading || titleCase(s.kind)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {!!plan.interactions.length && (
        <div>
          <SectionTitle>Interactions</SectionTitle>
          <ul className="space-y-1.5 text-sm">
            {plan.interactions.map((it, i) => (
              <li key={i} className="flex gap-2">
                <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-warning" />
                <span>
                  <span className="font-medium text-fg">{it.name}</span>
                  {it.description && <span className="text-muted">: {it.description}</span>}
                  {it.page && <code className="ml-1 text-[11px] text-subtle">{it.page}</code>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!plan.acceptance_checks.length && (
        <div>
          <SectionTitle>QA acceptance checks</SectionTitle>
          <List items={plan.acceptance_checks} />
        </div>
      )}
      {plan.content_notes && <p className="text-xs text-muted">Content notes: {plan.content_notes}</p>}
    </div>
  );
}

/** Human-editable requirements text derived from the plan, used to prefill approval. */
export function planToRequirements(plan: DemoPlan | null | undefined, analysis: JobAnalysisOutput | null | undefined): string {
  const lines: string[] = [];
  if (analysis?.client_wants) lines.push(`Goal: ${analysis.client_wants}`, '');
  if (plan) {
    lines.push(`Brand: ${plan.brand_name}${plan.tagline ? `, "${plan.tagline}"` : ''}`);
    lines.push(`Style: ${plan.theme} theme, primary ${plan.primary_color}, accent ${plan.accent_color}, ${plan.font_style.replace('-', ' ')} type, ${plan.tone} tone`);
    lines.push('', 'Pages:');
    for (const p of plan.pages) {
      lines.push(`- ${p.title} (${p.path})${p.purpose ? `: ${p.purpose}` : ''}`);
      if (p.sections.length) lines.push(`  Sections: ${p.sections.map((s) => s.heading || s.kind).join(', ')}`);
    }
    if (plan.interactions.length) {
      lines.push('', 'Interactions:');
      for (const i of plan.interactions) lines.push(`- ${i.name}${i.description ? `: ${i.description}` : ''}`);
    }
  } else if (analysis) {
    if (analysis.required_pages.length) lines.push('Pages:', ...analysis.required_pages.map((p) => `- ${p}`), '');
    if (analysis.features.length) lines.push('Features:', ...analysis.features.map((f) => `- ${f}`));
  }
  return lines.join('\n').trim();
}

export function EstimateChips({ a }: { a: JobAnalysisOutput }) {
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-muted">
        <Gauge className="size-3.5" /> {DIFFICULTY_LABELS[a.difficulty] ?? a.difficulty} difficulty
      </span>
      {(a.estimated_hours != null || a.estimated_time) && (
        <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-muted">
          <Clock className="size-3.5" /> {a.estimated_hours != null ? `~${a.estimated_hours}h` : a.estimated_time}
        </span>
      )}
      {a.suggested_bid_amount != null && (
        <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-muted">
          Bid {formatMoney(a.suggested_bid_amount)}
          {a.suggested_bid_type === 'hourly' ? '/hr' : ''}
        </span>
      )}
      <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-1', a.demo_recommended ? 'bg-success-soft text-success' : 'bg-surface-2 text-muted')}>
        {a.demo_recommended ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />} Demo {a.demo_recommended ? 'recommended' : 'optional'}
      </span>
    </div>
  );
}
