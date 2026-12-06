/**
 * Task dispatch with timeouts, lease extension and failure handling.
 * One task runs at a time (a single local GPU serves all LLM work).
 */
import type { AgentTask } from '@uba/shared';
import { analyseJob } from '../agents/analyst';
import { buildDemoTask } from '../agents/demo-pipeline';
import { proposalTask } from '../agents/proposal';
import { importJob, searchJobs } from '../agents/search';
import type { AgentApi, AgentConfigResponse } from './api';
import type { AgentConfig } from './config';
import { activity, buildContext, dashboardLink } from './context';
import { checkAll } from './integrations';
import { errorMessage, logger } from './log';
import { Notifier } from '../notify/telegram';

const log = logger('tasks');

export interface TaskRuntime {
  api: AgentApi;
  cfg: AgentConfig;
  remote: AgentConfigResponse;
  notifier: Notifier;
  onIntegrations?: (states: Awaited<ReturnType<typeof checkAll>>) => void;
}

function isTransient(err: unknown): boolean {
  const msg = errorMessage(err);
  return /timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|unreachable|Cannot reach Ollama|socket hang up|503|502|429/i.test(msg);
}

export async function runTask(rt: TaskRuntime, task: AgentTask, signal: AbortSignal): Promise<void> {
  const leaseSeconds = Math.max(15 * 60, rt.remote.preferences.usage_limits.task_timeout_minutes * 60 + 300);
  let lastLease = Date.now();
  const keepAlive = async () => {
    if (Date.now() - lastLease < 120_000) return;
    lastLease = Date.now();
    await rt.api.extendLease(task.id, leaseSeconds).catch((err) => log.warn(`Lease extension failed: ${errorMessage(err)}`));
  };
  const leaseTimer = setInterval(() => void keepAlive(), 5 * 60_000);
  const ctx = buildContext(rt.api, rt.cfg, rt.remote, rt.notifier, signal, keepAlive);
  log.info(`Running task ${task.type} ${task.id.slice(0, 8)}${task.job_id ? ` (job ${task.job_id.slice(0, 8)})` : ''} attempt ${task.attempts}/${task.max_attempts}`);

  try {
    let result: Record<string, unknown> = {};
    switch (task.type) {
      case 'search_jobs':
        result = await searchJobs(ctx, task.payload as { schedule_id?: string; trigger?: string }, task.id);
        break;
      case 'import_job':
        result = await importJob(ctx, task.job_id!, task.id);
        break;
      case 'analyse_job':
        result = await analyseJob(ctx, task.job_id!, { taskId: task.id, force: !!task.payload.force });
        break;
      case 'build_demo':
        result = await buildDemoTask(ctx, task.job_id!, { taskId: task.id, attempts: task.attempts, maxAttempts: task.max_attempts });
        break;
      case 'write_proposal':
        result = await proposalTask(ctx, task.job_id!, { taskId: task.id, instructions: typeof task.payload.instructions === 'string' ? task.payload.instructions : undefined });
        break;
      case 'check_integrations': {
        const states = await checkAll(rt.cfg, rt.remote.preferences);
        rt.onIntegrations?.(states);
        result = Object.fromEntries(Object.entries(states).map(([k, v]) => [k, v?.status]));
        break;
      }
      default:
        throw new Error(`Unknown task type ${(task as AgentTask).type}`);
    }
    if (result.deferred) return; // deferTask already re-queued it
    await rt.api.completeTask(task.id, result);
    log.info(`Task ${task.type} ${task.id.slice(0, 8)} succeeded`);
  } catch (err) {
    const msg = signal.aborted ? `Task timed out or was cancelled: ${errorMessage(err)}` : errorMessage(err);
    const retryable = (err as { retryable?: boolean }).retryable ?? (isTransient(err) || signal.aborted);
    log.error(`Task ${task.type} ${task.id.slice(0, 8)} failed: ${msg}`);
    const { will_retry } = await rt.api.failTask(task.id, msg, retryable).catch(() => ({ will_retry: false }));
    await handleJobAfterFailure(ctx, task, msg, will_retry);
  } finally {
    clearInterval(leaseTimer);
  }
}

/** Keep the job state machine consistent after a failed task. */
async function handleJobAfterFailure(ctx: ReturnType<typeof buildContext>, task: AgentTask, msg: string, willRetry: boolean) {
  if (!task.job_id) {
    await activity(ctx, 'error', 'task_failed', `${task.type} failed: ${msg}`, null);
    if (!willRetry) await ctx.notifier.notify({ event: 'task_failed', title: `${task.type.replace('_', ' ')} failed`, body: msg.slice(0, 600), links: [{ label: 'Activity', url: dashboardLink(ctx, '/activity/') }] });
    return;
  }
  try {
    const { job } = await ctx.api.getJob(task.job_id);
    if (task.type === 'analyse_job' || task.type === 'import_job') {
      if (job.status === 'ANALYSING') await ctx.api.transition(job.id, willRetry ? 'DISCOVERED' : 'FAILED', willRetry ? 'Analysis will be retried' : `Analysis failed: ${msg.slice(0, 300)}`, { failureReason: msg });
    } else if (task.type === 'write_proposal') {
      if (job.status === 'WRITING_PROPOSAL' && !willRetry) await ctx.api.transition(job.id, 'FAILED', `Proposal generation failed: ${msg.slice(0, 300)}`, { failureReason: msg });
    }
    // build_demo marks the job FAILED itself on final failure.
    await activity(ctx, willRetry ? 'warn' : 'error', 'task_failed', `${task.type} failed${willRetry ? ' (will retry)' : ''}: ${msg}`, job.id);
    if (!willRetry && task.type !== 'build_demo') {
      await ctx.notifier.notify({ event: 'task_failed', jobId: job.id, title: `${task.type.replace('_', ' ')} failed`, body: `${job.title}\n\n${msg.slice(0, 500)}`, links: [{ label: 'Details', url: dashboardLink(ctx, `/jobs/view/?id=${job.id}`) }] });
    }
  } catch (err) {
    log.warn(`Could not update job after failure: ${errorMessage(err)}`);
  }
}
