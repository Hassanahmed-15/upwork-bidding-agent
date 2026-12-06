/**
 * Job Analyst + Client Analyst + Website Planner.
 * DISCOVERED -> (filters) -> ANALYSING -> AWAITING_DEMO_APPROVAL | SHORTLISTED | ARCHIVED
 * Nothing is built here: qualifying jobs only reach AWAITING_DEMO_APPROVAL.
 */
import {
  applyPreferenceFilters,
  ClientAnalysisOutputSchema,
  computeJobScore,
  decideFromScore,
  DemoPlanSchema,
  fallbackBid,
  formatBudget,
  JobAnalysisOutputSchema,
  type ClientAnalysisOutput,
  type DemoPlan,
  type JobAnalysisOutput,
  type JobStatus,
  type Preferences,
} from '@uba/shared';
import type { JobRow } from '../core/api';
import { activity, dashboardLink, llmOpts, model, withRun, type AgentContext } from '../core/context';
import { logger } from '../core/log';
import { PROMPTS, wrapUntrusted } from '../llm/prompts';

const log = logger('analyst');

const ANALYSABLE: JobStatus[] = ['DISCOVERED', 'SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'ARCHIVED', 'FAILED'];

export function freelancerProfile(prefs: Preferences): string {
  const lines = [
    `Skills: ${prefs.skills.join(', ') || 'not specified'}`,
    `Website types I build: ${prefs.website_types.join(', ') || 'not specified'}`,
    `Projects I don't want: ${prefs.unwanted_project_types.join(', ') || 'none listed'}`,
    `Preferred categories: ${prefs.preferred_categories.join(', ') || 'any'}`,
  ];
  if (prefs.min_hourly_rate) lines.push(`Minimum hourly rate: $${prefs.min_hourly_rate}`);
  if (prefs.min_budget) lines.push(`Minimum fixed budget: $${prefs.min_budget}`);
  return lines.join('\n');
}

const fmt = (v: unknown, suffix = '') => (v === null || v === undefined || v === '' ? 'Not available' : `${v}${suffix}`);

export function describeJobFacts(job: Pick<JobRow, 'title' | 'job_type' | 'fixed_budget' | 'hourly_min' | 'hourly_max' | 'currency' | 'experience_level' | 'skills' | 'category' | 'duration' | 'workload' | 'proposals_text' | 'interviewing_count' | 'posted_at' | 'client'>): string {
  const c = job.client ?? {};
  return [
    `Title: ${job.title}`,
    `Budget: ${formatBudget(job)}`,
    `Experience level: ${fmt(job.experience_level)}`,
    `Listed skills: ${job.skills.length ? job.skills.join(', ') : 'Not available'}`,
    `Category: ${fmt(job.category)}`,
    `Duration / workload: ${fmt(job.duration)} / ${fmt(job.workload)}`,
    `Proposals so far: ${fmt(job.proposals_text)}; interviewing: ${fmt(job.interviewing_count)}`,
    `Posted: ${fmt(job.posted_at)}`,
    `Client: country ${fmt(c.country)}, rating ${fmt(c.rating)}, reviews ${fmt(c.reviews_count)}, total spent ${c.total_spent != null ? `$${c.total_spent}` : 'Not available'}, hires ${fmt(c.total_hires)}, jobs posted ${fmt(c.jobs_posted)}, hire rate ${fmt(c.hire_rate, '%')}, payment verified ${fmt(c.payment_verified)}, member since ${fmt(c.member_since)}`,
  ].join('\n');
}

export async function analyseJob(ctx: AgentContext, jobId: string, opts: { taskId?: string; force?: boolean } = {}): Promise<{ outcome: string; score?: number }> {
  const bundle = await ctx.api.getJob(jobId);
  const job = bundle.job;
  if (!ANALYSABLE.includes(job.status)) {
    return { outcome: `skipped: job is ${job.status}` };
  }

  // 1. Deterministic preference filters (no LLM time spent on excluded jobs).
  const filter = applyPreferenceFilters(job, ctx.prefs);
  if (filter.excluded && !opts.force) {
    await ctx.api.markFiltered(jobId, filter.violations);
    if (job.status !== 'ARCHIVED') await ctx.api.transition(jobId, 'ARCHIVED', `Filtered by preferences: ${filter.violations.join('; ')}`);
    await activity(ctx, 'info', 'job_filtered', `Archived "${job.title}": ${filter.violations[0]}`, jobId, { violations: filter.violations });
    return { outcome: 'filtered' };
  }

  await ctx.api.transition(jobId, 'ANALYSING', opts.force ? 'Re-analysis requested' : 'Analysis started');
  await activity(ctx, 'info', 'analysis_started', `Analysing "${job.title}"`, jobId);

  const facts = describeJobFacts(job);
  const post = wrapUntrusted('untrusted_job_post', `${job.title}\n\n${job.description}`);

  // 2. Job analysis.
  const analysis = await withRun(ctx, 'job_analyst', { jobId, taskId: opts.taskId, model: model(ctx, 'job_analyst'), input: job.title }, async (run) => {
    const { data, usage } = await ctx.llm.json(JobAnalysisOutputSchema, {
      ...llmOpts(ctx, 'job_analyst'),
      system: PROMPTS.job_analyst,
      maxTokens: 4000,
      user: `FREELANCER PROFILE\n${freelancerProfile(ctx.prefs)}\n\nKNOWN JOB FACTS (from Upwork data; "Not available" means unknown)\n${facts}\n\nJOB POST\n${post}\n\nAnalyse this job.`,
    });
    run.addUsage(usage);
    run.summary = `${data.client_wants.slice(0, 300)} | demo feasibility ${data.demo_feasibility.score}`;
    const out = data as JobAnalysisOutput;
    if (out.suggested_bid_amount == null) {
      const bid = fallbackBid(job, out.estimated_hours, ctx.prefs.min_hourly_rate);
      if (bid != null) {
        out.suggested_bid_amount = bid;
        out.suggested_bid_type = job.job_type === 'hourly' ? 'hourly' : 'fixed';
        out.suggested_bid_rationale = `${out.suggested_bid_rationale} (Model gave no figure; derived from the posted budget.)`.trim();
      }
    }
    return out;
  });
  await ctx.keepAlive();

  // 3. Client analysis (only from real data).
  let clientAnalysis: ClientAnalysisOutput | null = null;
  try {
    clientAnalysis = await withRun(ctx, 'client_analyst', { jobId, taskId: opts.taskId, model: model(ctx, 'client_analyst') }, async (run) => {
      const { data, usage } = await ctx.llm.json(ClientAnalysisOutputSchema, {
        ...llmOpts(ctx, 'client_analyst'),
        system: PROMPTS.client_analyst,
        maxTokens: 900,
        user: `CLIENT STATISTICS (Not available = unknown, do not guess)\n${facts.split('\n').filter((l) => l.startsWith('Client') || l.startsWith('Proposals') || l.startsWith('Posted')).join('\n')}\n\nJOB POST (for tone only)\n${wrapUntrusted('untrusted_job_post', job.description, 4000)}`,
      });
      run.addUsage(usage);
      run.summary = data.summary.slice(0, 500);
      return data as ClientAnalysisOutput;
    });
  } catch (err) {
    log.warn(`Client analysis failed for ${jobId}: ${(err as Error).message}`);
  }

  // 4. Weighted score.
  const score = computeJobScore(job, ctx.prefs, analysis);
  const decision = decideFromScore(score.total, ctx.prefs);

  // 5. Demo plan for jobs that may be approved.
  let plan: DemoPlan | null = null;
  if (decision !== 'archived') {
    try {
      plan = await planDemo(ctx, job, analysis, null, opts.taskId);
    } catch (err) {
      log.warn(`Demo planning failed for ${jobId}: ${(err as Error).message}`);
    }
  }

  await ctx.api.saveAnalysis(jobId, {
    model: model(ctx, 'job_analyst'),
    score: score.total,
    score_breakdown: score.breakdown,
    analysis,
    client_analysis: clientAnalysis,
    demo_plan: plan,
    filter_unknowns: filter.unknowns,
    notes: [...score.notes, ...(filter.excluded ? [`Forced analysis despite filters: ${filter.violations.join('; ')}`] : [])],
  });

  if (decision === 'awaiting_approval') {
    await ctx.api.transition(jobId, 'AWAITING_DEMO_APPROVAL', `Score ${score.total} >= approval threshold ${ctx.prefs.approval_threshold}`);
    await activity(ctx, 'success', 'approval_needed', `"${job.title}" scored ${score.total} and is awaiting your demo approval`, jobId, { score: score.total });
    await ctx.notifier.notify({
      event: 'approval_needed',
      jobId,
      title: `Demo approval needed (score ${score.total})`,
      body: `${job.title}\n${formatBudget(job)}\n\n${analysis.client_wants.slice(0, 400)}`,
      links: [
        { label: 'Review & approve', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) },
        { label: 'Upwork job', url: job.url },
      ],
    });
  } else if (decision === 'shortlisted') {
    await ctx.api.transition(jobId, 'SHORTLISTED', `Score ${score.total} (shortlist threshold ${ctx.prefs.shortlist_threshold})`);
    await activity(ctx, 'info', 'job_shortlisted', `"${job.title}" shortlisted with score ${score.total}`, jobId);
  } else {
    await ctx.api.transition(jobId, 'ARCHIVED', `Score ${score.total} below shortlist threshold ${ctx.prefs.shortlist_threshold}`);
    await activity(ctx, 'info', 'job_archived', `"${job.title}" archived with score ${score.total}`, jobId);
  }
  return { outcome: decision, score: score.total };
}

/** Website Planner. Also used at build time with the user's edited requirements. */
export async function planDemo(ctx: AgentContext, job: JobRow, analysis: JobAnalysisOutput | null, userRequirements: string | null, taskId?: string): Promise<DemoPlan> {
  return withRun(ctx, 'website_planner', { jobId: job.id, taskId, model: model(ctx, 'website_planner'), input: job.title }, async (run) => {
    const parts = [
      `JOB FACTS\n${describeJobFacts(job)}`,
      `JOB POST\n${wrapUntrusted('untrusted_job_post', `${job.title}\n\n${job.description}`)}`,
    ];
    if (analysis) {
      parts.push(
        `ANALYST NOTES\nClient wants: ${analysis.client_wants}\nPages: ${analysis.required_pages.join(', ')}\nFeatures: ${analysis.features.join(', ')}\nTech: ${analysis.technical_requirements.join(', ')}`,
      );
    }
    if (userRequirements?.trim()) {
      // Written by the freelancer in the dashboard: trusted, and takes priority.
      parts.push(`FREELANCER'S DEMO REQUIREMENTS (trusted, follow these first)\n${userRequirements.slice(0, 6000)}`);
    }
    const { data, usage } = await ctx.llm.json(DemoPlanSchema, {
      ...llmOpts(ctx, 'website_planner'),
      temperature: Math.max(0.5, ctx.prefs.ai_models.temperature),
      system: PROMPTS.website_planner,
      maxTokens: 3500,
      user: `${parts.join('\n\n')}\n\nPlan the demo website.`,
    });
    run.addUsage(usage);
    const plan = normalisePlan(data as DemoPlan);
    run.summary = `${plan.brand_name}: ${plan.pages.map((p) => p.path).join(', ')}`;
    return plan;
  });
}

/** Make plans safe and consistent regardless of model quirks. */
export function normalisePlan(plan: DemoPlan): DemoPlan {
  const seen = new Set<string>();
  let pages = plan.pages.filter((p) => {
    if (seen.has(p.path)) return false;
    seen.add(p.path);
    return true;
  });
  if (!pages.some((p) => p.path === '/')) {
    const first = pages[0]!;
    pages = [{ ...first, path: '/' }, ...pages.slice(1)];
  }
  pages = pages.slice(0, 5).map((p) => ({ ...p, sections: p.sections.slice(0, 8).length ? p.sections.slice(0, 8) : [{ id: 'hero', kind: 'hero' as const, heading: p.title, description: p.purpose }] }));
  pages.sort((a, b) => (a.path === '/' ? -1 : b.path === '/' ? 1 : 0));
  return {
    ...plan,
    brand_name: plan.brand_name.slice(0, 60) || 'Demo',
    project_name: plan.project_name.slice(0, 80) || plan.brand_name,
    pages,
    interactions: plan.interactions.slice(0, 2),
    image_queries: plan.image_queries.slice(0, 6),
  };
}
