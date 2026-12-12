/**
 * Job Analyst + Website Planner, for jobs the USER chose.
 * User picks a job -> ANALYSING -> AWAITING_DEMO_APPROVAL (brief + demo plan, no score).
 * Nothing is built here, and no job is ranked, scored or recommended (Upwork API & MCP Terms §5.9).
 */
import {
  applyPreferenceFilters,
  DemoPlanSchema,
  fallbackBid,
  formatBudget,
  JobBriefSchema,
  type DemoPlan,
  type JobAnalysisOutput,
  type JobStatus,
  type Preferences,
} from '@uba/shared';
import type { JobRow } from '../core/api';
import { activity, dashboardLink, llmOpts, model, withRun, type AgentContext } from '../core/context';
import { logger } from '../core/log';
import { PROMPTS, wrapUntrusted } from '../llm/prompts';
import { brandLeaks, inventBrand, properNames } from '../demo/privacy';
import { fetchJobDetails } from '../upwork/discovery';
import { UpworkSession } from '../upwork/mcp';

const log = logger('analyst');

const ANALYSABLE: JobStatus[] = ['DISCOVERED', 'SHORTLISTED', 'AWAITING_DEMO_APPROVAL', 'ARCHIVED', 'FAILED'];

export function freelancerProfile(prefs: Preferences): string {
  const lines = [
    `Role: ${prefs.freelancer_role || 'freelance developer'}`,
    `Skills: ${prefs.skills.join(', ') || 'not specified'}`,
    `Project types I build: ${prefs.website_types.join(', ') || 'not specified'}`,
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

/**
 * Analyse ONE job the user chose (dashboard "Analyse this job", or a manual import).
 * Produces a factual brief and a demo plan; never a score, ranking or recommendation
 * (Upwork API & MCP Terms §5.9). The user then decides whether to approve a demo.
 */
export async function analyseJob(ctx: AgentContext, jobId: string, opts: { taskId?: string; force?: boolean } = {}): Promise<{ outcome: string }> {
  const bundle = await ctx.api.getJob(jobId);
  const job = bundle.job;
  if (!ANALYSABLE.includes(job.status)) {
    return { outcome: `skipped: job is ${job.status}` };
  }

  await ctx.api.transition(jobId, 'ANALYSING', 'Analysis requested by user');

  // Search results only carry a description snippet. For the one job you chose, fetch the
  // full posting from Upwork (a specific, user-directed request) and use it for this analysis
  // only; it is not stored (minimum-necessary, API & MCP Terms §4.2).
  if (job.source === 'upwork_mcp' && (job.upwork_job_id || job.url)) {
    const session = new UpworkSession(ctx.cfg, ctx.prefs.usage_limits);
    try {
      await session.connect();
      const full = await fetchJobDetails(session, job.upwork_job_id ?? job.url!);
      if (full && full.description.length > job.description.length) job.description = full.description;
    } catch (err) {
      log.info(`Full job details unavailable, using the stored snippet: ${(err as Error).message}`);
    } finally {
      await session.close();
    }
  }
  await activity(ctx, 'info', 'analysis_started', `Analysing "${job.title}" (requested by you)`, jobId);

  const facts = describeJobFacts(job);
  const post = wrapUntrusted('untrusted_job_post', `${job.title}\n\n${job.description}`);

  const analysis = await withRun(ctx, 'job_analyst', { jobId, taskId: opts.taskId, model: model(ctx, 'job_analyst'), input: job.title }, async (run) => {
    const { data, usage } = await ctx.llm.json(JobBriefSchema, {
      ...llmOpts(ctx, 'job_analyst'),
      system: PROMPTS.job_analyst,
      maxTokens: 3000,
      user: `FREELANCER PROFILE (for estimating effort and a fair bid)\n${freelancerProfile(ctx.prefs)}\n\nKNOWN JOB FACTS (from Upwork data; "Not available" means unknown)\n${facts}\n\nJOB POST\n${post}\n\nWrite the brief for this job.`,
    });
    run.addUsage(usage);
    run.summary = data.client_wants.slice(0, 300);
    const out = data as JobAnalysisOutput;
    if (out.suggested_bid_amount == null) {
      const bid = fallbackBid(job, out.estimated_hours, ctx.prefs.min_hourly_rate);
      if (bid != null) {
        out.suggested_bid_amount = bid;
        out.suggested_bid_type = job.job_type === 'hourly' ? 'hourly' : 'fixed';
        out.suggested_bid_rationale = `${out.suggested_bid_rationale.slice(0, 220)} (Derived from the posted budget.)`.trim();
      }
    }
    return clampBrief(out);
  });
  await ctx.keepAlive();

  let plan: DemoPlan | null = null;
  try {
    plan = await planDemo(ctx, job, analysis, null, opts.taskId);
  } catch (err) {
    log.warn(`Demo planning failed for ${jobId}: ${(err as Error).message}`);
  }

  await ctx.api.saveAnalysis(jobId, {
    model: model(ctx, 'job_analyst'),
    score: null,
    score_breakdown: {},
    analysis,
    client_analysis: null,
    demo_plan: plan,
    filter_unknowns: [],
    notes: [],
  });

  await ctx.api.transition(jobId, 'AWAITING_DEMO_APPROVAL', 'Brief ready for your decision');
  await activity(ctx, 'success', 'approval_needed', `Brief ready for "${job.title}". Approve, reject or save it for later.`, jobId);
  // No job details in notifications: MCP outputs may not be shared outside this app (§8.6).
  await ctx.notifier.notify({
    event: 'approval_needed',
    jobId,
    title: 'A job brief is ready for your review',
    body: 'Open the dashboard to read it and decide whether to build a demo.',
    links: [{ label: 'Open in dashboard', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) }],
  });
  return { outcome: 'awaiting_approval' };
}

/** Enforce the schema's text limits after any post-processing, so a save can never be rejected. */
export function clampBrief(a: JobAnalysisOutput): JobAnalysisOutput {
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  const list = (xs: string[]) => xs.slice(0, 8).map((x) => cut(x, 200));
  return {
    ...a,
    client_wants: cut(a.client_wants, 600),
    required_pages: list(a.required_pages),
    features: list(a.features),
    technical_requirements: list(a.technical_requirements),
    estimated_time: cut(a.estimated_time, 80),
    risks: list(a.risks),
    missing_information: list(a.missing_information),
    suggested_bid_rationale: cut(a.suggested_bid_rationale, 300),
    suggested_timeline: cut(a.suggested_timeline, 80),
    demo_notes: cut(a.demo_notes, 300),
  };
}

/**
 * Apply the user's own preference filters to newly found jobs (deterministic, no AI).
 * Filtering by criteria the user specified is allowed under §5.9(a); jobs that pass
 * stay in DISCOVERED, in Upwork's order, until the user picks one.
 */
export async function applyUserFilters(ctx: AgentContext, jobIds: string[]): Promise<{ hidden: number }> {
  let hidden = 0;
  for (const id of jobIds) {
    const { job } = await ctx.api.getJob(id);
    const filter = applyPreferenceFilters(job, ctx.prefs);
    if (!filter.excluded) continue;
    await ctx.api.markFiltered(id, filter.violations);
    if (job.status === 'DISCOVERED') await ctx.api.transition(id, 'ARCHIVED', `Hidden by your filters: ${filter.violations.join('; ')}`);
    hidden++;
  }
  return { hidden };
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
    const plan = normalisePlan(data as DemoPlan, `${job.title}\n${job.description}`);
    run.summary = `${plan.brand_name}: ${plan.pages.map((p) => p.path).join(', ')}`;
    return plan;
  });
}

type AiFeature = DemoPlan['ai_features'][number];
type SectionKind = DemoPlan['pages'][number]['sections'][number]['kind'];
const AI_SECTION: Record<AiFeature, SectionKind> = { app: 'app', chat_assistant: 'ai_chat', generator: 'ai_generator', voice_assistant: 'ai_voice' };
const AI_WIDGET = /\b(ai|generat\w*|chat\w*|bot|assistant|copilot|voice|gpt|llm)\b/i;
const AI_JOB = /\b(ai|a\.i\.|artificial intelligence|llm|gpt|chatgpt|openai|claude|gemini|chat ?bot|rag|voice (agent|assistant|bot)|ai agent|copilot)\b/i;

/**
 * Keep AI features and their sections in sync: every requested feature gets a section on the
 * home page (after the hero), an AI SaaS demo always includes the app preview, and an AI job
 * with no AI feature planned gets at least a chat assistant.
 */
function withAiSections(plan: DemoPlan, pages: DemoPlan['pages'], jobText?: string): DemoPlan['pages'] {
  const want = new Set<AiFeature>(plan.ai_features);
  if (plan.demo_kind === 'ai_saas') want.add('app');
  if (!want.size && !pages.some((p) => p.sections.some((s) => Object.values(AI_SECTION).includes(s.kind))) && jobText && AI_JOB.test(jobText)) want.add('chat_assistant');
  const has = (k: SectionKind) => pages.some((p) => p.sections.some((s) => s.kind === k));
  const home = pages[0]!;
  const sections = [...home.sections];
  const order: AiFeature[] = ['app', 'chat_assistant', 'generator', 'voice_assistant'];
  const titles: Record<AiFeature, string> = { app: 'See it in action', chat_assistant: 'Ask our AI assistant', generator: 'Try the AI tool', voice_assistant: 'Talk to it' };
  let at = sections.findIndex((s) => s.kind === 'hero') + 1;
  for (const f of order) {
    if (!want.has(f) || has(AI_SECTION[f])) continue;
    sections.splice(at++, 0, { id: AI_SECTION[f].replace('_', '-'), kind: AI_SECTION[f], heading: titles[f], description: plan.ai_purpose || titles[f] });
  }
  let rest = pages.slice(1);
  // The home page should show the AI working: move the first AI section (the app preview if there is one) to it.
  const aiKinds = Object.values(AI_SECTION);
  if (!sections.some((s) => aiKinds.includes(s.kind))) {
    const kindOrder: SectionKind[] = ['app', 'ai_chat', 'ai_generator', 'ai_voice'];
    for (const k of kindOrder) {
      const from = rest.find((p) => p.sections.some((s) => s.kind === k));
      if (!from) continue;
      const sec = from.sections.find((s) => s.kind === k)!;
      sections.splice(at, 0, sec);
      if (from.sections.length > 2) rest = rest.map((p) => (p === from ? { ...p, sections: p.sections.filter((s) => s !== sec) } : p));
      break;
    }
  }
  return [{ ...home, sections: sections.slice(0, 9) }, ...rest];
}

/** Make plans safe and consistent regardless of model quirks. */
export function normalisePlan(plan: DemoPlan, jobText?: string): DemoPlan {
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
  // Never use the client's real business name or other names from the post in a public demo.
  let brand = plan.brand_name.slice(0, 60) || 'Demo';
  if (jobText && (brandLeaks(brand, jobText) || properNames(jobText).some((n) => brand.toLowerCase().includes(n.toLowerCase())))) {
    brand = inventBrand(plan.site_type, jobText.slice(0, 200));
  }
  pages = withAiSections(plan, pages, jobText);
  const kinds = new Set(pages.flatMap((p) => p.sections.map((s) => s.kind)));
  const ai_features = (Object.entries(AI_SECTION) as [AiFeature, SectionKind][]).filter(([, k]) => kinds.has(k)).map(([f]) => f);
  return {
    ...plan,
    demo_kind: ai_features.includes('app') ? 'ai_saas' : plan.demo_kind,
    ai_features,
    brand_name: brand,
    project_name: `${brand} demo`,
    pages,
    // Real AI sections replace mock-data widgets that would only imitate them.
    interactions: (ai_features.length ? plan.interactions.filter((i) => !AI_WIDGET.test(`${i.name} ${i.description}`)) : plan.interactions).slice(0, 2),
    image_queries: plan.image_queries.slice(0, 6),
  };
}
