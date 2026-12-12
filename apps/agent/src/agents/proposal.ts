/**
 * Proposal Writer. Drafts only: proposals are never submitted automatically.
 * WRITING_PROPOSAL -> READY_FOR_REVIEW
 */
import { enforceProposalStyle, fallbackBid, formatBudget, matchPortfolio, ProposalOutputSchema, removeDashes, type ProposalOutput } from '@uba/shared';
import type { JobBundle } from '../core/api';
import { activity, dashboardLink, llmOpts, model, withRun, type AgentContext } from '../core/context';
import { PROMPTS, wrapUntrusted } from '../llm/prompts';
import { proposalSimilarity, rememberProposal, usageNow } from '../core/usage-guard';

export interface ProposalDraft {
  body: string;
  portfolio: { title: string; url: string }[];
  bidAmount: number | null;
  bidType: 'fixed' | 'hourly';
  timeline: string;
  styleReport: { fixes: string[]; warnings: string[]; wordCount: number };
}

const URL_RE = /https?:\/\/[^\s)>\]]+/g;
/** §9.7 AI-interaction disclosure (can be turned off in Settings -> Notifications/Proposals). */
export const AI_NOTE = '(AI-assisted draft, reviewed and sent by me.)';

/** Deterministic guarantees on top of the LLM draft. */
export function finaliseProposal(raw: string, opts: { demoUrl: string | null; allowedUrls: string[]; portfolio: { title: string; url: string }[] }): { text: string; fixes: string[] } {
  const fixes: string[] = [];
  let text = removeDashes(raw);
  const allowed = new Set([...opts.allowedUrls, ...(opts.demoUrl ? [opts.demoUrl] : [])].map((u) => u.replace(/\/+$/, '')));
  text = text.replace(URL_RE, (u) => {
    const clean = u.replace(/[.,;:!?]+$/, '');
    const trailing = u.slice(clean.length);
    if (allowed.has(clean.replace(/\/+$/, ''))) return u;
    fixes.push(`Removed unexpected link ${clean}`);
    return trailing;
  });
  // Honesty: with no demo, remove any sentence claiming one was built for the client.
  if (!opts.demoUrl) {
    const claim = /[^.!?\n]*\b(built|made|put together|created|prepared|mocked up)\b[^.!?\n]{0,60}\b(demo|prototype|mockup|preview)\b[^.!?\n]*[.!?]?\s*/gi;
    const next = text.replace(claim, '');
    if (next !== text) {
      fixes.push('Removed a claim about a demo that does not exist');
      text = next.trim();
    }
  }
  // Lead with the demo: it must appear within the opening ~400 characters.
  if (opts.demoUrl && !text.slice(0, 400).includes(opts.demoUrl)) {
    text = `I put together a quick demo for you: ${opts.demoUrl}\n\n${text.replace(opts.demoUrl, '').replace(/\n{3,}/g, '\n\n')}`;
    fixes.push('Moved demo link to the opening');
  }
  const missing = opts.portfolio.filter((p) => !text.includes(p.url.replace(/\/+$/, '')));
  if (missing.length) {
    const line = `Similar work: ${missing.map((p) => p.url).join(' and ')}`;
    const paras = text.split('\n\n');
    if (paras.length > 1) {
      paras.splice(1, 0, line); // early, right after the opening
      text = paras.join('\n\n');
    } else {
      // Single paragraph: insert before the closing question so the proposal still ends with it.
      const m = text.match(/([^.!?]*\?)\s*$/);
      text = m ? `${text.slice(0, m.index).trim()}\n\n${line}\n\n${m[1]!.trim()}` : `${text}\n\n${line}`;
    }
    fixes.push('Added relevant portfolio links');
  }
  return { text: text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), fixes };
}

export async function writeProposal(ctx: AgentContext, bundle: JobBundle, opts: { demoUrl: string | null; qaSummary: string; instructions?: string; taskId?: string }): Promise<ProposalDraft> {
  const { job, analysis } = bundle;
  const a = analysis?.analysis;
  const jobText = `${job.title}\n${job.description}\n${job.skills.join(' ')}`;
  const portfolioMatches = matchPortfolio(ctx.portfolio, jobText, 2).map((m) => ({ title: m.item.title, url: m.item.url }));
  const plan = bundle.demo?.plan as { stack_reason?: string; brand_name?: string } | null | undefined;

  return withRun(ctx, 'proposal_writer', { jobId: job.id, taskId: opts.taskId, model: model(ctx, 'proposal_writer'), input: job.title }, async (run) => {
    const facts = [
      `Freelancer name: ${ctx.prefs.freelancer_name || '(not set, do not sign with a name)'}`,
      `FREELANCER PROFILE: ${ctx.prefs.freelancer_role || 'freelance developer'}`,
      `Freelancer skills: ${ctx.prefs.skills.join(', ')}`,
      opts.demoUrl
        ? `Demo URL built for this client: ${opts.demoUrl}`
        : 'There is NO demo for this client. Do not say or imply that you built a demo, and never present a portfolio link as a demo.',
      opts.demoUrl && plan?.stack_reason ? `Demo stack note: ${plan.stack_reason}` : '',
      `Relevant portfolio (use only these): ${portfolioMatches.map((p) => `${p.title} ${p.url}`).join(' | ') || 'none relevant; do not mention a portfolio'}`,
      a ? `What the client wants: ${a.client_wants}` : '',
      a ? `Key requirements: ${[...a.required_pages, ...a.features].slice(0, 10).join(', ')}` : '',
      a ? `Analyst suggested bid: ${a.suggested_bid_amount ?? 'n/a'} (${a.suggested_bid_type}); timeline: ${a.suggested_timeline}` : '',
      a?.missing_information.length ? `Open questions: ${a.missing_information.slice(0, 4).join('; ')}` : '',
      `Budget on the post: ${formatBudget(job)}`,
      opts.instructions ? `Freelancer's extra instructions (trusted): ${opts.instructions}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const { data, usage } = await ctx.llm.json(ProposalOutputSchema, {
      ...llmOpts(ctx, 'proposal_writer'),
      temperature: Math.max(0.5, ctx.prefs.ai_models.temperature),
      system: PROMPTS.proposal_writer,
      maxTokens: 1500,
      user: `${facts}\n\nJOB POST\n${wrapUntrusted('untrusted_job_post', `${job.title}\n\n${job.description}`, 6000)}\n\nWrite the proposal.`,
    });
    run.addUsage(usage);
    const out = data as ProposalOutput;

    const final = finaliseProposal(out.proposal, {
      demoUrl: opts.demoUrl,
      allowedUrls: [...portfolioMatches.map((p) => p.url), ...(job.url ? [job.url] : [])],
      portfolio: portfolioMatches,
    });
    const withNote = ctx.prefs.proposal_ai_disclosure ? `${final.text}\n\n${AI_NOTE}` : final.text;
    const style = enforceProposalStyle(withNote);
    const similarity = proposalSimilarity(ctx.cfg, style.text);
    if (similarity > 0.6) {
      style.warnings.push(`${Math.round(similarity * 100)}% similar to one of your recent proposals. Upwork can treat repeated templates as spam: personalise it before sending.`);
    }
    const bidAmount = out.suggested_bid_amount ?? a?.suggested_bid_amount ?? fallbackBid(job, a?.estimated_hours ?? null, ctx.prefs.min_hourly_rate);
    const draft: ProposalDraft = {
      body: style.text,
      portfolio: portfolioMatches,
      bidAmount,
      bidType: out.suggested_bid_type ?? a?.suggested_bid_type ?? 'fixed',
      timeline: removeDashes(out.suggested_timeline || a?.suggested_timeline || ''),
      styleReport: { fixes: [...final.fixes, ...style.fixes], warnings: style.warnings, wordCount: style.wordCount },
    };
    run.summary = `${style.wordCount} words; warnings: ${style.warnings.join('; ') || 'none'}`;
    return draft;
  });
}

export async function proposalTask(ctx: AgentContext, jobId: string, opts: { instructions?: string; taskId?: string } = {}): Promise<Record<string, unknown>> {
  const bundle = await ctx.api.getJob(jobId);
  const used = usageNow(ctx.cfg, ctx.prefs.usage_limits).proposals_today;
  if (used >= ctx.prefs.usage_limits.max_proposals_per_day) {
    const msg = `Safety limit: ${used}/${ctx.prefs.usage_limits.max_proposals_per_day} proposal drafts in the last 24 hours. Use Retry on this job tomorrow; high-volume bidding can be flagged by Upwork.`;
    if (bundle.job.status === 'WRITING_PROPOSAL') await ctx.api.transition(jobId, 'FAILED', msg, { failureReason: msg });
    await activity(ctx, 'warn', 'proposal_limit', msg, jobId);
    return { skipped: msg };
  }
  if (bundle.job.status !== 'WRITING_PROPOSAL') {
    if (bundle.job.status === 'TESTING') await ctx.api.transition(jobId, 'WRITING_PROPOSAL', 'Writing proposal');
    else return { skipped: `job is ${bundle.job.status}` };
  }
  const demoUrl = bundle.demo?.live_url ?? null;
  const draft = await writeProposal(ctx, bundle, { demoUrl, qaSummary: `QA ${bundle.demo?.qa_status ?? 'n/a'}`, instructions: opts.instructions, taskId: opts.taskId });
  const saved = await ctx.api.createProposal({
    job_id: jobId,
    demo_id: bundle.demo?.id ?? null,
    body: draft.body,
    suggested_bid_amount: draft.bidAmount,
    suggested_bid_type: draft.bidType,
    suggested_timeline: draft.timeline.slice(0, 500),
    portfolio_links: draft.portfolio,
    demo_url: demoUrl,
    model: model(ctx, 'proposal_writer'),
    style_report: draft.styleReport,
  });
  rememberProposal(ctx.cfg, draft.body);
  await ctx.api.transition(jobId, 'READY_FOR_REVIEW', `Proposal v${saved.version} drafted`);
  await activity(ctx, 'success', 'proposal_ready', `Proposal ready for "${bundle.job.title}" (review and submit manually on Upwork)`, jobId);
  await ctx.notifier.notify({
    event: 'proposal_ready',
    jobId,
    title: 'Proposal ready for review',
    body: 'Nothing has been submitted. Open the dashboard to review and edit it, then submit it yourself on Upwork.',
    links: [
      { label: 'Review proposal', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) },
      { label: 'Live demo', url: demoUrl },
    ],
  });
  return { proposal_id: saved.id, version: saved.version, words: draft.styleReport.wordCount };
}
