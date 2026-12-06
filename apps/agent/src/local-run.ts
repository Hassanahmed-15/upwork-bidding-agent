/**
 * LOCAL TEST MODE: run the real pipeline for one job on this Mac without the cloud.
 * Approval is given explicitly with --approve (that flag is the user's action).
 * GitHub/Cloudflare are skipped unless --deploy is passed and credentials exist.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NormalizedJobSchema, type DemoPlan } from '@uba/shared';
import { analyseJob, normalisePlan, planDemo } from './agents/analyst';
import { applyFixes, buildDemoTask } from './agents/demo-pipeline';
import { writeProposal } from './agents/proposal';
import { loadConfig, secretValues } from './core/config';
import { buildContext, withRun } from './core/context';
import { LocalFileApi } from './core/local-api';
import { logger, setRedactions } from './core/log';
import { assertNoSecrets, BuildLog, buildWithRepairs, demoSlug, generateSite, prepareWorkspace } from './demo/builder';
import { Notifier } from './notify/telegram';
import { runQa } from './qa/runner';
import { serveStatic } from './qa/static-server';

const log = logger('local-run');

export async function localRun(opts: { jobFile: string; approve: boolean; requirements?: string; model?: string; force: boolean; deploy: boolean; keepServer: boolean }) {
  const cfg = loadConfig();
  setRedactions(secretValues(cfg));
  const api = new LocalFileApi(cfg.dataDir, opts.model ? { ai_models: { default_model: opts.model, role_models: {}, temperature: 0.3, context_window: 16384, vision_model: '' } } : {});
  const remote = await api.config();
  const notifier = new Notifier(api, null, remote.preferences);
  const ctx = buildContext(api, cfg, remote, notifier, new AbortController().signal);

  const raw = JSON.parse(readFileSync(opts.jobFile, 'utf8'));
  const job = NormalizedJobSchema.parse({ source: 'manual', upwork_job_id: null, url: null, ...raw });
  const [{ id: jobId }] = (await api.upsertJobs([job])) as [{ id: string; created: boolean }];
  log.info(`LOCAL TEST MODE: job ${jobId} "${job.title}" (state in ${api.dir})`);

  const t0 = Date.now();
  const before = await api.getJob(jobId);
  const res =
    before.analysis && before.job.status !== 'DISCOVERED' && !opts.force
      ? { outcome: `reused existing analysis (${before.job.status})`, score: before.analysis.score }
      : await analyseJob(ctx, jobId, { force: opts.force });
  const bundle = await api.getJob(jobId);
  const a = bundle.analysis;
  log.info(`Analysis: ${res.outcome}, score ${res.score ?? '-'} in ${Math.round((Date.now() - t0) / 1000)}s`);
  if (a) {
    console.log('\n=== JOB ANALYSIS ===');
    console.log(`Score: ${a.score}  ->  status ${bundle.job.status}`);
    for (const [k, v] of Object.entries(a.score_breakdown)) console.log(`  ${k.padEnd(22)} ${String(v.score).padStart(3)} x ${v.weight}% [${v.source}] ${v.reason.slice(0, 90)}`);
    console.log(`Client wants: ${a.analysis.client_wants}`);
    console.log(`Pages: ${a.analysis.required_pages.join(', ')}`);
    console.log(`Difficulty: ${a.analysis.difficulty}, est ${a.analysis.estimated_hours ?? '?'}h; bid ${a.analysis.suggested_bid_amount ?? '?'} ${a.analysis.suggested_bid_type}; ${a.analysis.suggested_timeline}`);
    console.log(`Risks: ${a.analysis.risks.join('; ')}`);
    console.log(`Missing info: ${a.analysis.missing_information.join('; ')}`);
    if (a.demo_plan) console.log(`Demo plan: ${a.demo_plan.brand_name}: ${a.demo_plan.pages.map((p) => p.path).join(', ')} | interactions: ${a.demo_plan.interactions.map((i) => i.name).join(', ')}`);
  }
  if (!opts.approve) {
    console.log('\nStopped before demo creation (approval required). Re-run with --approve to build the demo.');
    return;
  }

  api.approveLocally(jobId, opts.requirements ?? null);
  if (opts.deploy) {
    const r = await buildDemoTask(ctx, jobId, { taskId: 'local', attempts: 1, maxAttempts: 1 });
    console.log(JSON.stringify(r, null, 2));
    return;
  }

  // Local-only build + QA + proposal.
  const fresh = await api.getJob(jobId);
  let plan: DemoPlan = fresh.analysis?.demo_plan ? normalisePlan(fresh.analysis.demo_plan) : await planDemo(ctx, fresh.job, fresh.analysis?.analysis ?? null, opts.requirements ?? null);
  if (opts.requirements) plan = await planDemo(ctx, fresh.job, fresh.analysis?.analysis ?? null, opts.requirements);
  const slug = demoSlug(plan.brand_name, jobId);
  const demo = await api.upsertDemo({ job_id: jobId, name: `${plan.brand_name} demo`, slug, plan, status: 'coding' });
  const blog = new BuildLog(api, demo.id);
  const ws = prepareWorkspace(cfg, slug);
  await api.transition(jobId, 'BUILDING', 'Local build');
  const tb = Date.now();

  let report: Awaited<ReturnType<typeof runQa>> | null = null;
  let previewUrl = '';
  const server: { close: (() => Promise<void>) | null } = { close: null };
  await withRun(ctx, 'website_coder', { jobId }, async (run) => {
    let pageFixes = new Map<string, string>();
    for (let iteration = 0; ; iteration++) {
      await generateSite(ctx, run, ws, plan, `${fresh.job.title}\n\n${fresh.job.description}`, blog, { pageFixes });
      const build = await buildWithRepairs(ctx, run, ws, blog);
      if (!build.ok) throw new Error('Build failed; see logs above');
      assertNoSecrets(cfg, ws, true);
      await server.close?.();
      const srv = await serveStatic(join(ws, 'out'));
      previewUrl = srv.url;
      server.close = srv.close;
      report = await runQa({ baseUrl: srv.url, pagePaths: plan.pages.map((p) => p.path), brand: plan.brand_name, screenshots: true });
      log.info(`QA iteration ${iteration}: ${report.status}: ${report.summary}`);
      if (report.status !== 'failed' || iteration >= remote.preferences.usage_limits.max_fix_iterations) break;
      const applied = await applyFixes(ctx, run, ws, plan, report, [], blog);
      if (!applied.any) break;
      pageFixes = applied.pageFixes;
    }
  });
  const shotsDir = join(api.dir, 'screenshots', demo.id);
  mkdirSync(shotsDir, { recursive: true });
  for (const s of report!.screenshots) writeFileSync(join(shotsDir, s.filename), s.data);
  writeFileSync(join(api.dir, `qa-${demo.id}.json`), JSON.stringify({ ...report!, screenshots: report!.screenshots.map((s) => s.filename) }, null, 2));
  log.info(`Demo built and tested in ${Math.round((Date.now() - tb) / 1000)}s`);

  await api.transition(jobId, 'DEPLOYING', 'Local preview (not deployed)');
  await api.transition(jobId, 'TESTING', 'Local QA');
  if (report!.status === 'failed') {
    await api.transition(jobId, 'FAILED', 'QA failed', { failureReason: report!.summary });
  } else {
    await api.transition(jobId, 'WRITING_PROPOSAL', 'QA passed');
    const latest = await api.getJob(jobId);
    const draft = await writeProposal(ctx, latest, { demoUrl: null, qaSummary: report!.summary });
    await api.createProposal({ job_id: jobId, demo_id: demo.id, body: draft.body, suggested_bid_amount: draft.bidAmount, suggested_bid_type: draft.bidType, suggested_timeline: draft.timeline, portfolio_links: draft.portfolio, model: null, style_report: draft.styleReport });
    await api.transition(jobId, 'READY_FOR_REVIEW', 'Local proposal drafted');
    console.log('\n=== PROPOSAL DRAFT (no demo URL in local mode) ===\n' + draft.body);
    console.log(`\nBid: ${draft.bidAmount ?? '?'} ${draft.bidType} | Timeline: ${draft.timeline}\nStyle fixes: ${draft.styleReport.fixes.join('; ') || 'none'} | Warnings: ${draft.styleReport.warnings.join('; ') || 'none'}`);
  }
  console.log(`\nQA: ${report!.status}: ${report!.summary}`);
  for (const f of report!.failed.slice(0, 15)) console.log(`  FAIL ${f.name} [${f.page} ${f.viewport}] ${f.detail.slice(0, 160)}`);
  for (const v of report!.visualIssues.slice(0, 10)) console.log(`  WARN ${v.name} [${v.page}]`);
  console.log(`\nWorkspace: ${ws}\nScreenshots: ${shotsDir}\nState: ${join(api.dir, 'state.json')}`);
  if (opts.keepServer) {
    console.log(`Preview: ${previewUrl} (Ctrl+C to stop)`);
    await new Promise(() => {});
  }
  await server.close?.();
}
