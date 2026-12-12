/**
 * Approved-demo pipeline.
 *
 *   DEMO_QUEUED -> BUILDING -> DEPLOYING -> TESTING -> WRITING_PROPOSAL -> READY_FOR_REVIEW
 *                     ^____________ FIXING <_______________|   (bounded by max_fix_iterations)
 *
 * Runs only for jobs the user explicitly approved (approve_job RPC). Local QA runs
 * against the static build before deploying, to save Cloudflare free-tier deploys.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoPlan, JobStatus } from '@uba/shared';
import type { JobBundle } from '../core/api';
import { activity, dashboardLink, withRun, type AgentContext, type RunHandle } from '../core/context';
import { errorMessage, logger } from '../core/log';
import { assertNoSecrets, BuildLog, buildWithRepairs, cleanWorkspace, demoSlug, generateSite, prepareWorkspace, readState, siteUsesAi, writeSiteFiles } from '../demo/builder';
import { componentName, generateComponent } from '../demo/custom-components';
import { generatedArt } from '../demo/images';
import { usableBrand } from '../demo/theme';
import { checkOutputLimits, classifyWranglerError, cloudflareMode, deployWithWrangler, DeployLimitError, ensureProject, projectName, verifyUrl } from '../deploy/cloudflare';
import { commitAndPush, ensureRepo, githubViewer } from '../deploy/github';
import { reviewContent, reviewScreenshots } from '../qa/review';
import { runQa, type QaReport } from '../qa/runner';
import { serveStatic } from '../qa/static-server';
import { normalisePlan, planDemo } from './analyst';
import { proposalTask } from './proposal';

const log = logger('pipeline');

class PipelineFailure extends Error {
  notifyEvent: 'qa_failed' | 'task_failed';
  constructor(message: string, notifyEvent: 'qa_failed' | 'task_failed' = 'task_failed') {
    super(message);
    this.notifyEvent = notifyEvent;
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

/** Status tracker that only issues valid transitions. */
class JobState {
  status: JobStatus;
  private ctx: AgentContext;
  private jobId: string;
  constructor(ctx: AgentContext, jobId: string, status: JobStatus) {
    this.ctx = ctx;
    this.jobId = jobId;
    this.status = status;
  }
  async to(next: JobStatus, reason: string, failureReason?: string) {
    if (this.status === next) return;
    const job = await this.ctx.api.transition(this.jobId, next, reason, { failureReason });
    this.status = job.status;
  }
  /** Enter BUILDING from any resumable state. */
  async toBuilding(reason: string) {
    if (this.status === 'BUILDING') return;
    if (this.status === 'DEPLOYING' || this.status === 'TESTING') await this.to('FIXING', 'Resuming interrupted build');
    await this.to('BUILDING', reason);
  }
}

export async function buildDemoTask(ctx: AgentContext, jobId: string, opts: { taskId: string; attempts: number; maxAttempts: number }): Promise<Record<string, unknown>> {
  const bundle = await ctx.api.getJob(jobId);
  const job = bundle.job;
  const resumable: JobStatus[] = ['DEMO_QUEUED', 'BUILDING', 'DEPLOYING', 'TESTING', 'FIXING'];
  if (!resumable.includes(job.status)) return { skipped: `job is ${job.status}` };
  // Defence in depth: never build without an explicit approval record.
  if (!bundle.approval) throw new PipelineFailure('Refusing to build: no approval record found for this job');

  const state = new JobState(ctx, jobId, job.status);
  const limits = ctx.prefs.usage_limits;
  const usage = await ctx.api.usage();
  if (usage.deployments_this_month >= limits.max_deployments_per_month) {
    const msg = `Cloudflare Pages deployment limit reached for this month (${usage.deployments_this_month}/${limits.max_deployments_per_month}). No paid service is used; raise the limit in Settings (free plan allows 500/month) or retry next month.`;
    await state.to('FAILED', msg, msg);
    await activity(ctx, 'error', 'deploy_limit', msg, jobId);
    await ctx.notifier.notify({ event: 'task_failed', jobId, title: 'Demo not built: deployment limit', body: msg, links: [{ label: 'Dashboard', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) }] });
    return { failed: msg };
  }
  if (usage.demos_today > limits.max_demos_per_day) {
    const tomorrow = new Date(Date.now() + 24 * 3600_000);
    await ctx.api.deferTask(opts.taskId, tomorrow, `Daily demo limit (${limits.max_demos_per_day}) reached; deferred`);
    await activity(ctx, 'warn', 'demo_deferred', `Daily demo limit reached; "${job.title}" will build after ${tomorrow.toISOString()}`, jobId);
    return { deferred: tomorrow.toISOString() };
  }

  const blogHolder: { log: BuildLog | null } = { log: null };
  try {
    await state.toBuilding('Demo build started');
    await activity(ctx, 'info', 'demo_started', `Building demo for "${job.title}"`, jobId);
    await ctx.notifier.notify({ event: 'demo_started', jobId, title: 'Demo build started', body: 'Your approved demo is being built.', links: [{ label: 'Follow progress', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) }] });
    return await runPipeline(ctx, bundle, state, opts, blogHolder);
  } catch (err) {
    const msg = errorMessage(err);
    const final = !(err instanceof PipelineFailure) ? opts.attempts >= opts.maxAttempts : true;
    await blogHolder.log?.add('pipeline', 'error', msg).catch(() => {});
    if (final) {
      if (state.status !== 'FAILED') await state.to('FAILED', msg.slice(0, 500), msg).catch((e) => log.error(`Could not mark job failed: ${errorMessage(e)}`));
      const event = err instanceof PipelineFailure ? err.notifyEvent : 'task_failed';
      await ctx.notifier.notify({
        event,
        jobId,
        title: event === 'qa_failed' ? 'Demo QA failed' : 'Demo pipeline failed',
        body: msg.slice(0, 600),
        links: [{ label: 'Details', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) }],
      });
    }
    throw Object.assign(new Error(msg), { retryable: !final && !(err instanceof PipelineFailure) });
  }
}

async function runPipeline(ctx: AgentContext, bundle: JobBundle, state: JobState, opts: { taskId: string }, blogHolder: { log: BuildLog | null }): Promise<Record<string, unknown>> {
  const job = bundle.job;
  const jobId = job.id;
  const requirements = bundle.approval?.demo_requirements ?? null;
  const jobPost = `${job.title}\n\n${job.description}`;

  // ---- Plan --------------------------------------------------------------
  let plan: DemoPlan;
  const approvedPlan = bundle.approval?.demo_plan as DemoPlan | null;
  const analysisPlan = bundle.analysis?.demo_plan as DemoPlan | null;
  const existingPlan = (bundle.demo?.plan as DemoPlan | null) ?? null;
  const jobText = `${job.title}\n${job.description}`;
  if (existingPlan) plan = normalisePlan(existingPlan, jobText);
  else if (requirements?.trim()) plan = await planDemo(ctx, job, bundle.analysis?.analysis ?? null, requirements, opts.taskId);
  else if (approvedPlan?.pages?.length) plan = normalisePlan(approvedPlan, jobText);
  else if (analysisPlan?.pages?.length) plan = normalisePlan(analysisPlan, jobText);
  else plan = await planDemo(ctx, job, bundle.analysis?.analysis ?? null, null, opts.taskId);

  const slug = bundle.demo?.slug ?? demoSlug(plan.brand_name, jobId);
  const demo = await ctx.api.upsertDemo({ job_id: jobId, name: `${plan.brand_name} demo`.slice(0, 200), slug, status: 'planning', stack: plan.stack, plan, requirements: requirements ?? undefined, error: null });
  const demoId = demo.id;
  const blog = new BuildLog(ctx.api, demoId);
  blogHolder.log = blog;
  await blog.add('plan', 'success', `Plan: ${plan.brand_name}, ${plan.pages.length} pages (${plan.pages.map((p) => p.path).join(', ')}), interactions: ${plan.interactions.map((i) => i.name).join(', ') || 'none'}. ${plan.stack_reason}`);

  const ws = prepareWorkspace(ctx.cfg, slug);
  await ctx.api.upsertDemo({ job_id: jobId, workspace_path: ws, status: 'coding' });

  const maxFix = ctx.prefs.usage_limits.max_fix_iterations;
  let fixIteration = bundle.demo?.fix_iterations ?? 0;
  let pageFixes = new Map<string, string>();

  // ---- Build + local QA loop ---------------------------------------------
  await withRun(ctx, 'website_coder', { jobId, taskId: opts.taskId, model: ctx.prefs.ai_models.role_models.website_coder || ctx.prefs.ai_models.default_model, input: `${plan.brand_name}` }, async (run) => {
    for (;;) {
      await generateSite(ctx, run, ws, plan, jobPost, blog, { pageFixes });
      await ctx.api.upsertDemo({ job_id: jobId, status: 'building' });
      const build = await buildWithRepairs(ctx, run, ws, blog);
      if (!build.ok) throw new Error(`Build failed: ${build.output.split('\n').filter((l) => /error/i.test(l)).slice(0, 5).join(' | ').slice(0, 800) || 'see build logs'}`);
      await ctx.keepAlive();

      // Pre-deploy QA on a local static server (no screenshots, saves deploys).
      const server = await serveStatic(join(ws, 'out'));
      let local: QaReport;
      try {
        local = await runQa({ baseUrl: server.url, pagePaths: plan.pages.map((p) => p.path), brand: plan.brand_name, screenshots: false, signal: ctx.signal });
      } finally {
        await server.close();
      }
      await blog.add('local-qa', local.status === 'failed' ? 'warn' : 'success', `Local QA: ${local.summary}`, local.failed.map((f) => `${f.name} [${f.page} ${f.viewport}] ${f.detail}`).join('\n'));
      if (local.status !== 'failed' || fixIteration >= maxFix) break;

      fixIteration++;
      await state.to('FIXING', `Local QA failed, fix ${fixIteration}/${maxFix}`);
      await ctx.api.upsertDemo({ job_id: jobId, status: 'fixing', fix_iterations: fixIteration });
      const applied = await applyFixes(ctx, run, ws, plan, local, [], blog);
      pageFixes = applied.pageFixes;
      await state.to('BUILDING', `Rebuilding after fixes (${applied.summary})`);
      if (!applied.any) break;
    }
    run.summary = `Built ${plan.pages.length} pages`;
  });
  assertNoSecrets(ctx.cfg, ws, true);

  // ---- GitHub --------------------------------------------------------------
  let commitSha: string | null = null;
  if (ctx.cfg.githubToken) {
    commitSha = await withRun(ctx, 'github', { jobId, taskId: opts.taskId, input: slug }, async (run) => {
      const repo = await ensureRepo(ctx.cfg, slug, `Concept demo: ${plan.brand_name} (${job.title.slice(0, 120)})`);
      const viewer = await githubViewer(ctx.cfg.githubToken!);
      const pushed = await commitAndPush(ctx.cfg, ws, repo, fixIteration ? `Demo update (fix iteration ${fixIteration})` : `Initial demo: ${plan.brand_name}`, viewer);
      await ctx.api.upsertGithubRepo(demoId, { owner: repo.owner, name: repo.name, html_url: repo.html_url, default_branch: 'main', private: repo.private, commit: { sha: pushed.sha, message: 'Demo build', at: new Date().toISOString() } });
      await blog.add('github', 'success', `Pushed ${pushed.sha.slice(0, 7)} to ${repo.html_url}${repo.created ? ' (new repo)' : ''}`);
      run.summary = repo.html_url;
      return pushed.sha;
    });
  } else {
    await blog.add('github', 'warn', 'GitHub not connected (GITHUB_TOKEN missing): repository step skipped. Add a token and retry to push the code.');
  }

  // ---- Deploy + deployed QA loop ------------------------------------------
  if (!(await cloudflareMode(ctx.cfg))) {
    throw new PipelineFailure('Cloudflare Pages is not connected: run `npx wrangler login` on your Mac (or set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID). The demo was built locally; connect Cloudflare and retry to deploy it.');
  }
  const project = projectName(ctx.cfg, slug);
  for (;;) {
    await state.to('DEPLOYING', 'Deploying to Cloudflare Pages');
    await ctx.api.upsertDemo({ job_id: jobId, status: 'deploying' });
    const liveUrl = await deploy(ctx, demoId, ws, project, plan.brand_name, commitSha, blog, opts.taskId, jobId);
    await ctx.api.upsertDemo({ job_id: jobId, live_url: liveUrl });
    await activity(ctx, 'success', 'demo_deployed', `Demo live and verified at ${liveUrl}`, jobId);
    await ctx.notifier.notify({ event: 'demo_deployed', jobId, title: 'Demo deployed', body: liveUrl, links: [{ label: 'Open demo', url: liveUrl }, { label: 'Dashboard', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) }] });

    await state.to('TESTING', 'Running Playwright QA on the deployed site');
    await ctx.api.upsertDemo({ job_id: jobId, status: 'testing' });
    const { report, review } = await withRun(ctx, 'qa', { jobId, taskId: opts.taskId, input: liveUrl }, async (run) => {
      const report = await runQa({ baseUrl: liveUrl, pagePaths: plan.pages.map((p) => p.path), brand: plan.brand_name, screenshots: true, signal: ctx.signal });
      let review: Awaited<ReturnType<typeof reviewContent>> | null = null;
      if (report.status !== 'error') {
        try {
          review = await reviewContent(ctx, run, plan, requirements, report);
          for (const issue of review.issues) {
            const qa = { name: `Content review: ${issue.description}`.slice(0, 300), page: issue.page, viewport: 'desktop', detail: issue.suggested_fix };
            if (issue.severity === 'critical') report.failed.push(qa);
            else report.visualIssues.push(qa);
          }
          if (review.issues.some((i) => i.severity === 'critical') && report.status !== 'failed') report.status = 'failed';
        } catch (err) {
          report.skipped.push({ name: 'AI content review', page: '/', viewport: '', detail: errorMessage(err) });
        }
        // Optional screenshot review with a local vision model; advisory only (never fails QA).
        try {
          const visual = await reviewScreenshots(ctx, run, plan, report);
          for (const issue of visual?.issues ?? []) {
            report.visualIssues.push({ name: `Visual review (${issue.severity}): ${issue.description}`.slice(0, 300), page: issue.page || '/', viewport: 'screenshot', detail: issue.suggested_fix });
          }
        } catch (err) {
          report.skipped.push({ name: 'Vision model screenshot review', page: '/', viewport: '', detail: errorMessage(err) });
        }
      }
      run.summary = report.summary;
      return { report, review };
    });
    await saveQa(ctx, demoId, report, fixIteration);
    await blog.add('qa', report.status === 'passed' ? 'success' : report.status === 'partial' ? 'warn' : 'error', `Deployed QA (${report.status}): ${report.summary}`);
    await ctx.api.upsertDemo({ job_id: jobId, qa_status: report.status });

    if (report.status === 'passed' || report.status === 'partial') break;
    if (report.status === 'error') throw new PipelineFailure(`QA could not complete: ${report.summary}`, 'qa_failed');
    if (fixIteration >= maxFix) {
      await ctx.api.upsertDemo({ job_id: jobId, status: 'failed', error: `QA failed after ${fixIteration} fix iterations` });
      throw new PipelineFailure(`QA still failing after ${fixIteration} fix iteration(s): ${report.failed.slice(0, 3).map((f) => f.name).join('; ')}`, 'qa_failed');
    }
    fixIteration++;
    await state.to('FIXING', `QA failed, fix ${fixIteration}/${maxFix}`);
    await ctx.api.upsertDemo({ job_id: jobId, status: 'fixing', fix_iterations: fixIteration });
    await ctx.notifier.notify({ event: 'qa_failed', jobId, title: `QA found issues (fixing ${fixIteration}/${maxFix})`, body: report.failed.slice(0, 4).map((f) => `• ${f.name} [${f.page}]`).join('\n'), links: [{ label: 'QA report', url: dashboardLink(ctx, `/jobs/view/?id=${jobId}`) }] });

    await withRun(ctx, 'website_coder', { jobId, taskId: opts.taskId, input: `fix iteration ${fixIteration}` }, async (run) => {
      const applied = await applyFixes(ctx, run, ws, plan, report, review?.issues.filter((i) => i.severity === 'critical') ?? [], blog);
      if (!applied.any) throw new PipelineFailure(`QA failed and no automatic fix applies: ${report.failed.slice(0, 3).map((f) => f.name).join('; ')}`, 'qa_failed');
      await state.to('BUILDING', `Rebuilding after fixes (${applied.summary})`);
      await generateSite(ctx, run, ws, plan, jobPost, blog, { pageFixes: applied.pageFixes });
      const build = await buildWithRepairs(ctx, run, ws, blog);
      if (!build.ok) throw new Error('Rebuild after QA fixes failed; see build logs');
      run.summary = applied.summary;
    });
    assertNoSecrets(ctx.cfg, ws, true);
    if (ctx.cfg.githubToken) {
      const repoState = readState(ws);
      if (repoState) {
        const viewer = await githubViewer(ctx.cfg.githubToken);
        const repo = await ensureRepo(ctx.cfg, slug, `Concept demo: ${plan.brand_name}`);
        const pushed = await commitAndPush(ctx.cfg, ws, repo, `QA fixes (iteration ${fixIteration})`, viewer);
        commitSha = pushed.sha;
        await ctx.api.upsertGithubRepo(demoId, { owner: repo.owner, name: repo.name, html_url: repo.html_url, default_branch: 'main', private: repo.private, commit: { sha: pushed.sha, message: `QA fixes (iteration ${fixIteration})`, at: new Date().toISOString() } });
      }
    }
  }

  await ctx.api.upsertDemo({ job_id: jobId, status: 'ready', error: null });
  cleanWorkspace(ws);
  await state.to('WRITING_PROPOSAL', 'Demo passed QA');
  const proposal = await proposalTask(ctx, jobId, { taskId: opts.taskId });
  return { demo_id: demoId, fix_iterations: fixIteration, ...proposal };
}

async function deploy(ctx: AgentContext, demoId: string, ws: string, project: string, brand: string, commitSha: string | null, blog: BuildLog, taskId: string, jobId: string): Promise<string> {
  return withRun(ctx, 'deployer', { jobId, taskId, input: project }, async (run) => {
    const limitProblems = checkOutputLimits(join(ws, 'out'));
    const deployment = await ctx.api.createDeployment(demoId, { project_name: project, status: 'deploying', commit_sha: commitSha });
    if (limitProblems.length) {
      await ctx.api.updateDeployment(deployment.id, { status: 'limit_reached', error: limitProblems.join('; ') });
      throw new PipelineFailure(`Build exceeds Cloudflare Pages free-plan limits: ${limitProblems.join('; ')}`);
    }
    let subdomain: string | null;
    try {
      subdomain = (await ensureProject(ctx.cfg, project)).subdomain;
    } catch (err) {
      const limit = err instanceof DeployLimitError;
      await ctx.api.updateDeployment(deployment.id, { status: limit ? 'limit_reached' : 'failed', error: errorMessage(err) });
      throw limit ? new PipelineFailure(errorMessage(err)) : err;
    }
    const maxAttempts = 1 + ctx.prefs.usage_limits.max_deploy_fix_attempts;
    let outcome = null as Awaited<ReturnType<typeof deployWithWrangler>> | null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      outcome = await deployWithWrangler(ctx.cfg, ws, project, { sha: commitSha, message: `Demo deploy ${new Date().toISOString()}` }, { ai: siteUsesAi(ws) });
      if (outcome.ok) break;
      const kind = outcome.errorKind ?? classifyWranglerError(outcome.output);
      await blog.add('deploy', 'warn', `Deploy attempt ${attempt}/${maxAttempts} failed (${kind})`, outcome.output);
      if (kind === 'auth') break;
      if (kind === 'limit') {
        await ctx.api.updateDeployment(deployment.id, { status: 'limit_reached', build_log: outcome.output, error: 'Cloudflare free-tier limit reached' });
        throw new PipelineFailure('Cloudflare Pages free-tier limit reached; not using any paid alternative. See the deployment log.');
      }
      if (kind === 'project') await ensureProject(ctx.cfg, project);
      await new Promise((r) => setTimeout(r, 10_000 * attempt));
    }
    if (!outcome?.ok || !outcome.deploymentUrl) {
      await ctx.api.updateDeployment(deployment.id, { status: 'failed', build_log: outcome?.output ?? null, error: `wrangler pages deploy failed (${outcome?.errorKind ?? 'unknown'})` });
      throw new Error(`Cloudflare deployment failed (${outcome?.errorKind ?? 'unknown'})${outcome?.errorKind === 'auth' ? ': check CLOUDFLARE_API_TOKEN has "Cloudflare Pages: Edit" permission' : ''}`);
    }
    // With a wrangler login the project's subdomain comes from the deployment URL (https://<hash>.<subdomain>).
    const productionUrl = `https://${subdomain ?? new URL(outcome.deploymentUrl).hostname.split('.').slice(1).join('.')}`;
    await ctx.api.updateDeployment(deployment.id, { status: 'verifying', url: outcome.deploymentUrl, production_url: productionUrl, build_log: outcome.output });
    const expect = escapeHtml(brand).slice(0, 40);
    let check = await verifyUrl(productionUrl, expect, 120_000);
    let verifiedUrl = productionUrl;
    if (!check.ok) {
      check = await verifyUrl(outcome.deploymentUrl, expect, 60_000);
      verifiedUrl = outcome.deploymentUrl;
    }
    if (!check.ok) {
      await ctx.api.updateDeployment(deployment.id, { status: 'failed', verified: false, error: `Deployment URL could not be verified: ${check.detail}` });
      throw new Error(`Deployment uploaded but URL could not be verified: ${check.detail}`);
    }
    await ctx.api.updateDeployment(deployment.id, { status: 'live', verified: true, url: outcome.deploymentUrl, production_url: productionUrl, provider_deployment_id: outcome.deploymentUrl.split('//')[1]?.split('.')[0] ?? null });
    await blog.add('deploy', 'success', `Live and verified: ${verifiedUrl} (${check.detail})`);
    run.summary = verifiedUrl;
    return verifiedUrl;
  });
}

async function saveQa(ctx: AgentContext, demoId: string, report: QaReport, iteration: number) {
  const shots = [];
  for (const s of report.screenshots) {
    try {
      const path = await ctx.api.uploadScreenshot(demoId, s.filename, s.data);
      if (path) shots.push({ page_path: s.pagePath, viewport: s.viewport, storage_path: path, width: s.width, height: s.height });
    } catch (err) {
      report.skipped.push({ name: `Upload screenshot ${s.filename}`, page: s.pagePath, viewport: s.viewport, detail: errorMessage(err) });
    }
  }
  await ctx.api.saveQaResult(demoId, {
    iteration,
    status: report.status,
    target_url: report.targetUrl,
    passed: report.passed.slice(0, 500),
    failed: report.failed.slice(0, 500),
    skipped: report.skipped.slice(0, 500),
    console_errors: report.consoleErrors.slice(0, 200),
    network_failures: report.networkFailures.slice(0, 200),
    broken_links: report.brokenLinks.slice(0, 200),
    visual_issues: report.visualIssues.slice(0, 200),
    suggested_fixes: report.suggestedFixes,
    summary: report.summary,
    screenshots: shots,
  });
}

/** Turn QA findings into concrete repairs. Returns which pages need new content. */
export async function applyFixes(
  ctx: AgentContext,
  run: RunHandle,
  ws: string,
  plan: DemoPlan,
  report: QaReport,
  reviewIssues: { page: string; description: string; suggested_fix: string }[],
  blog: BuildLog,
): Promise<{ any: boolean; pageFixes: Map<string, string>; summary: string }> {
  const st = readState(ws);
  const pageFixes = new Map<string, string>();
  const actions: string[] = [];
  if (!st) return { any: false, pageFixes, summary: 'no workspace state' };
  const add = (page: string, text: string) => pageFixes.set(page, [pageFixes.get(page), text].filter(Boolean).join(' '));

  const componentProblems = new Map<string, string[]>();
  for (const h of report.hints) {
    if ((h.kind === 'component_error' || h.kind === 'overflow' || h.kind === 'form') && h.component && st.components.includes(h.component)) {
      componentProblems.set(h.component, [...(componentProblems.get(h.component) ?? []), `${h.kind}: ${h.detail}`]);
    } else if (h.kind === 'broken_image') {
      const img = st.images.find((i) => h.detail.endsWith(i.src));
      if (img) {
        const file = `${img.key}.svg`;
        writeFileSync(join(ws, 'public', 'images', file), generatedArt(usableBrand(plan.primary_color), plan.accent_color, img.key));
        Object.assign(img, { src: `/images/${file}`, credit: undefined, license: undefined, source_url: undefined });
        actions.push(`replaced image ${img.key}`);
      }
    } else if (h.kind === 'placeholder' || h.kind === 'overflow') {
      add(h.pagePath, h.kind === 'overflow' ? 'Some content overflows on small screens: keep words and labels short, avoid long unbroken strings.' : `Remove placeholder/invalid text ("${h.detail}") and write real copy.`);
    } else if (h.kind === 'broken_link') {
      const bad = new URL(h.detail).pathname.replace(/\/+$/, '') || '/';
      for (const p of st.pages)
        for (const s of p.sections) {
          for (const l of [s.cta, s.secondary_cta]) if (l && (l.href.replace(/\/+$/, '') || '/') === bad) l.href = '#contact';
        }
      actions.push(`relinked ${bad}`);
    }
  }
  for (const issue of reviewIssues) add(plan.pages.some((p) => p.path === issue.page) ? issue.page : '/', `${issue.description}. ${issue.suggested_fix}`);

  for (const [name, problems] of componentProblems) {
    const interaction = plan.interactions.find((i) => componentName(i.name) === name);
    const file = join(ws, 'components', 'custom', `${name}.tsx`);
    if (interaction && existsSync(file)) {
      const fixed = await generateComponent(ctx, run, plan, interaction, name, {
        previousCode: readFileSync(file, 'utf8'),
        errors: `Runtime QA problems in the browser:\n${problems.join('\n')}\nAlso ensure it never overflows a 390px-wide screen.`,
      });
      if (fixed.ok) {
        writeFileSync(file, fixed.code);
        actions.push(`repaired ${name}`);
        continue;
      }
    }
    st.components = st.components.filter((c) => c !== name);
    st.dropped = [...new Set([...(st.dropped ?? []), name])];
    rmSync(file, { force: true });
    for (const p of st.pages) for (const s of p.sections) if (s.custom_component === name) delete s.custom_component;
    actions.push(`removed ${name}`);
  }
  // Persist state changes (images, links, components). Page rewrites happen in generateSite.
  writeSiteFiles(ws, st);
  for (const [page, fix] of pageFixes) actions.push(`rewrite ${page}`), log.info(`Content fix for ${page}: ${fix.slice(0, 200)}`);
  await blog.add('fixing', actions.length ? 'info' : 'warn', actions.length ? `Applying fixes: ${actions.join(', ')}` : 'No automatic fix available for the reported failures');
  return { any: actions.length > 0, pageFixes, summary: actions.join(', ') || 'none' };
}
