import { modelForRole, type AgentRole, type LlmRole, type Preferences, type ActivityEvent } from '@uba/shared';
import type { AgentApi, AgentConfigResponse, PortfolioRow } from './api';
import type { AgentConfig } from './config';
import { errorMessage, logger } from './log';
import { OllamaClient, type LlmUsage } from '../llm/ollama';
import type { Notifier } from '../notify/telegram';

const log = logger('run');

export interface AgentContext {
  api: AgentApi;
  cfg: AgentConfig;
  llm: OllamaClient;
  prefs: Preferences;
  portfolio: PortfolioRow[];
  notifier: Notifier;
  signal: AbortSignal;
  /** Called periodically during long work so the task lease doesn't expire. */
  keepAlive: () => Promise<void>;
}

export function buildContext(
  api: AgentApi,
  cfg: AgentConfig,
  remote: AgentConfigResponse,
  notifier: Notifier,
  signal: AbortSignal,
  keepAlive: () => Promise<void> = async () => {},
): AgentContext {
  return { api, cfg, llm: new OllamaClient(cfg.ollamaHost), prefs: remote.preferences, portfolio: remote.portfolio, notifier, signal, keepAlive };
}

export function model(ctx: AgentContext, role: LlmRole): string {
  return modelForRole(ctx.prefs.ai_models, role);
}

export function llmOpts(ctx: AgentContext, role: LlmRole) {
  return {
    model: model(ctx, role),
    temperature: ctx.prefs.ai_models.temperature,
    numCtx: ctx.prefs.ai_models.context_window,
    signal: ctx.signal,
  };
}

const pending: ActivityEvent[] = [];

/** Best-effort activity logging; buffered and retried if the dashboard is unreachable. */
export async function activity(
  ctx: Pick<AgentContext, 'api'>,
  level: ActivityEvent['level'],
  event: string,
  message: string,
  jobId: string | null = null,
  details: Record<string, unknown> = {},
  runId: string | null = null,
): Promise<void> {
  pending.push({ level, event, message: message.slice(0, 2000), job_id: jobId, run_id: runId, details });
  await flushActivity(ctx);
}

export async function flushActivity(ctx: Pick<AgentContext, 'api'>): Promise<void> {
  if (!pending.length) return;
  const batch = pending.splice(0, 100);
  try {
    await ctx.api.activity(batch);
  } catch (err) {
    pending.unshift(...batch);
    if (pending.length > 1000) pending.splice(0, pending.length - 1000);
    log.warn(`Activity log buffered (${pending.length} pending): ${errorMessage(err)}`);
  }
}

export interface RunHandle {
  id: string | null;
  addUsage(u: LlmUsage): void;
  summary: string;
}

/** Record an agent run (role, model, duration, tokens, outcome) around `fn`. */
export async function withRun<T>(
  ctx: AgentContext,
  role: AgentRole,
  opts: { jobId?: string | null; taskId?: string | null; model?: string | null; input?: string },
  fn: (run: RunHandle) => Promise<T>,
): Promise<T> {
  let runId: string | null = null;
  try {
    runId = (await ctx.api.startRun({ role, job_id: opts.jobId ?? null, task_id: opts.taskId ?? null, model: opts.model ?? null, input_summary: (opts.input ?? '').slice(0, 4000) })).id;
  } catch (err) {
    log.warn(`Could not record run start: ${errorMessage(err)}`);
  }
  let tokensIn = 0;
  let tokensOut = 0;
  const handle: RunHandle = {
    id: runId,
    summary: '',
    addUsage(u) {
      tokensIn += u.tokensIn;
      tokensOut += u.tokensOut;
    },
  };
  try {
    const result = await fn(handle);
    if (runId) await ctx.api.finishRun(runId, { status: 'succeeded', output_summary: handle.summary.slice(0, 8000), tokens_in: tokensIn || null, tokens_out: tokensOut || null }).catch(() => {});
    return result;
  } catch (err) {
    if (runId) {
      await ctx.api
        .finishRun(runId, { status: ctx.signal.aborted ? 'cancelled' : 'failed', error: errorMessage(err).slice(0, 4000), output_summary: handle.summary.slice(0, 8000), tokens_in: tokensIn || null, tokens_out: tokensOut || null })
        .catch(() => {});
    }
    throw err;
  }
}

export function dashboardLink(ctx: Pick<AgentContext, 'prefs' | 'cfg'>, path: string): string | null {
  const base = (ctx.prefs.dashboard_url || ctx.cfg.dashboardUrl || '').replace(/\/+$/, '');
  return base ? `${base}${path}` : null;
}
