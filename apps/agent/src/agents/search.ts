/**
 * Job Discovery agent: scheduled/manual searches through the official Upwork MCP
 * server, and enrichment of manually imported jobs.
 */
import { USER_DIRECTED_SEARCH_TRIGGERS } from '@uba/shared';
import { activity, dashboardLink, withRun, type AgentContext } from '../core/context';
import { assertSearchAllowed, recordUsage, UpworkLimitError } from '../core/usage-guard';
import { errorMessage, logger } from '../core/log';
import { discoverJobs, fetchJobDetails } from '../upwork/discovery';
import { UpworkLoginRequiredError, UpworkSession } from '../upwork/mcp';
import { analyseJob, applyUserFilters } from './analyst';

const log = logger('search');

export async function searchJobs(ctx: AgentContext, payload: { schedule_id?: string; trigger?: string }, taskId?: string): Promise<Record<string, unknown>> {
  if (!(USER_DIRECTED_SEARCH_TRIGGERS as readonly string[]).includes(String(payload.trigger))) {
    const msg = 'Skipped: Upwork searches only run when you start them (Upwork API & MCP Terms). Use "Run search now".';
    await activity(ctx, 'warn', 'search_refused', msg);
    return { skipped: true, reason: msg };
  }
  try {
    assertSearchAllowed(ctx.cfg, ctx.prefs.usage_limits);
  } catch (err) {
    if (!(err instanceof UpworkLimitError)) throw err;
    await activity(ctx, 'warn', 'search_limit', err.message);
    return { skipped: true, reason: err.message };
  }
  recordUsage(ctx.cfg, { kind: 'search_run' });
  return withRun(ctx, 'job_discovery', { taskId, input: `trigger: ${payload.trigger}` }, async (run) => {
    const session = new UpworkSession(ctx.cfg, ctx.prefs.usage_limits);
    try {
      await session.connect();
    } catch (err) {
      const msg = err instanceof UpworkLoginRequiredError ? err.message : `Could not connect to Upwork MCP: ${errorMessage(err)}`;
      await activity(ctx, 'warn', 'search_skipped', msg);
      run.summary = msg;
      if (payload.schedule_id) await ctx.api.scheduleRan(payload.schedule_id).catch(() => {});
      return { skipped: true, reason: msg };
    }
    try {
      const result = await discoverJobs(session, ctx.prefs);
      if (payload.schedule_id) await ctx.api.scheduleRan(payload.schedule_id).catch(() => {});
      if (!result.toolUsed) {
        await activity(ctx, 'warn', 'search_unavailable', result.note, null, { tools: session.tools.map((t) => t.name) });
        run.summary = result.note;
        return { skipped: true, reason: result.note, tools: session.tools.map((t) => t.name) };
      }
      const upserted = result.jobs.length ? await ctx.api.upsertJobs(result.jobs) : [];
      const created = upserted.filter((r) => r.created);
      // Only YOUR filters are applied (allowed by §5.9(a)); nothing is analysed, scored or
      // ranked automatically. You pick which jobs to analyse in the dashboard.
      const { hidden } = await applyUserFilters(ctx, created.map((r) => r.id));
      const msg = `${result.note}: ${result.jobs.length} jobs found, ${created.length} new, ${hidden} hidden by your filters${result.notEligible ? `, ${result.notEligible} skipped (you can't apply or already applied)` : ''}${result.errors.length ? `, ${result.errors.length} errors` : ''}`;
      await activity(ctx, result.errors.length ? 'warn' : 'success', 'search_completed', msg, null, { errors: result.errors.slice(0, 10) });
      if (created.length) {
        await ctx.notifier.notify({
          event: 'new_jobs',
          title: `${created.length} new job${created.length === 1 ? '' : 's'} found`,
          body: `Shown in Upwork's order${hidden ? `; ${hidden} hidden by your filters` : ''}. Open the dashboard and pick the ones to analyse.`,
          links: [{ label: 'Open dashboard', url: dashboardLink(ctx, '/jobs/') }],
        });
      }
      run.summary = msg;
      return { found: result.jobs.length, created: created.length, tool: result.toolUsed, errors: result.errors };
    } finally {
      await session.close();
    }
  });
}

/** Manually imported job: enrich from MCP when possible, then analyse. */
export async function importJob(ctx: AgentContext, jobId: string, taskId?: string): Promise<Record<string, unknown>> {
  const { job } = await ctx.api.getJob(jobId);
  let enriched = false;
  if (job.upwork_job_id || job.url) {
    const session = new UpworkSession(ctx.cfg, ctx.prefs.usage_limits);
    try {
      await session.connect();
      const details = await fetchJobDetails(session, job.upwork_job_id ?? job.url!);
      if (details) {
        // Same id/URL -> dedupe path refreshes client stats & competition fields only.
        await ctx.api.upsertJobs([{ ...details, upwork_job_id: job.upwork_job_id ?? details.upwork_job_id, url: job.url ?? details.url }]);
        enriched = true;
        await activity(ctx, 'info', 'job_enriched', `Fetched Upwork details for "${job.title}"`, jobId);
      }
    } catch (err) {
      log.info(`Enrichment unavailable for ${jobId}: ${errorMessage(err)}`);
    } finally {
      await session.close();
    }
  }
  const result = await analyseJob(ctx, jobId, { taskId });
  return { enriched, ...result };
}
