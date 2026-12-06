/**
 * The background agent (run by launchd). Responsibilities:
 *  - heartbeat every 30s with integration health (dashboard shows online/offline)
 *  - poll and run queued tasks one at a time (tasks wait in the cloud queue while offline)
 *  - keep preferences/schedules fresh; sync the launchd search calendar
 *  - search reminders at your scheduled times (searches themselves are always user-directed)
 *  - 30-day Upwork data retention purge
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, loadavg, totalmem, freemem } from 'node:os';
import { join } from 'node:path';
import { isRunDue, type IntegrationKey, type IntegrationState } from '@uba/shared';
import { HttpAgentApi, OfflineError, type AgentConfigResponse } from './core/api';
import { AGENT_VERSION, loadConfig, secretValues } from './core/config';
import { flushActivity } from './core/context';
import { checkAll, checkOllama } from './core/integrations';
import { syncSearchSchedule } from './core/launchd';
import { errorMessage, logger, setRedactions } from './core/log';
import { sendSearchReminder } from './core/reminders';
import { runTask } from './core/tasks';
import { usageNow } from './core/usage-guard';
import { Notifier } from './notify/telegram';

const log = logger('daemon');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function acquireLock(dataDir: string): () => void {
  const lock = join(dataDir, 'daemon.pid');
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, 'utf8'));
    try {
      if (pid && pid !== process.pid) {
        process.kill(pid, 0);
        throw new Error(`Another agent daemon is already running (pid ${pid}).`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    }
  }
  writeFileSync(lock, String(process.pid));
  return () => rmSync(lock, { force: true });
}

export async function runDaemon(): Promise<void> {
  const cfg = loadConfig();
  setRedactions(secretValues(cfg));
  if (!cfg.dashboardUrl || !cfg.agentToken) {
    log.error('DASHBOARD_URL and AGENT_TOKEN are required. Create a token in Dashboard -> Settings -> Agent tokens, then add both to apps/agent/.env (or run: npm run agent -- secrets:set AGENT_TOKEN).');
    // Sleep before exiting so launchd doesn't spin.
    await sleep(60_000);
    process.exit(1);
  }
  const release = acquireLock(cfg.dataDir);
  const api = new HttpAgentApi(cfg.dashboardUrl, cfg.agentToken);

  let remote: AgentConfigResponse | null = null;
  let integrations: Partial<Record<IntegrationKey, IntegrationState>> = {};
  let currentTask: string | null = null;
  let currentAbort: AbortController | null = null;
  let stopping = false;
  let lastFullCheck = 0;
  let lastUpworkCheck = 0;
  let lastConfig = 0;
  let lastScheduleCheck = 0;
  let lastPurge = 0;
  let notifier: Notifier | null = null;

  const shutdown = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    log.info(`Received ${sig}, shutting down`);
    currentAbort?.abort();
    await sleep(1500);
    release();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  const heartbeat = async () => {
    try {
      await api.heartbeat({
        agent_id: cfg.agentId,
        hostname: hostname(),
        version: AGENT_VERSION,
        status: currentTask ? 'busy' : Object.values(integrations).some((s) => s?.status === 'error') ? 'degraded' : 'online',
        current_task_id: currentTask,
        integrations,
        system: { upwork_usage: remote ? usageNow(cfg, remote.preferences.usage_limits) : null, load: loadavg()[0], mem_free_gb: Math.round(freemem() / 1e8) / 10, mem_total_gb: Math.round(totalmem() / 1e8) / 10, platform: process.platform, node: process.version },
      });
    } catch (err) {
      log.warn(`Heartbeat failed (dashboard offline?): ${errorMessage(err)}`);
    }
  };

  const refreshConfig = async () => {
    try {
      remote = await api.config();
      lastConfig = Date.now();
      if (!notifier) notifier = new Notifier(api, cfg.telegramBotToken, remote.preferences);
      else notifier.updatePrefs(remote.preferences);
      try {
        syncSearchSchedule(remote.schedules);
      } catch (err) {
        log.warn(`launchd schedule sync failed: ${errorMessage(err)}`);
      }
    } catch (err) {
      if (err instanceof OfflineError) log.warn('Dashboard unreachable; tasks stay queued in the cloud until reconnected.');
      else log.error(`Config refresh failed: ${errorMessage(err)}`);
    }
  };

  const refreshIntegrations = async (force = false) => {
    if (!remote) return;
    const now = Date.now();
    if (force || now - lastFullCheck > 15 * 60_000) {
      const includeUpwork = force || now - lastUpworkCheck > 30 * 60_000;
      const states = await checkAll(cfg, remote.preferences, { includeUpwork }).catch(() => ({}));
      integrations = { ...integrations, ...states };
      lastFullCheck = now;
      if (includeUpwork) lastUpworkCheck = now;
    } else {
      integrations.ollama = await checkOllama(cfg, remote.preferences);
    }
  };

  const checkSchedules = async () => {
    if (!remote) return;
    lastScheduleCheck = Date.now();
    for (const s of remote.schedules) {
      const due = isRunDue({ time_of_day: s.time_of_day, timezone: s.timezone, enabled: s.enabled }, s.last_run_at ? new Date(s.last_run_at) : null);
      if (!due) continue;
      // Reminder only: Upwork's API & MCP Terms allow user-directed searches, not scheduled ones.
      try {
        await sendSearchReminder(api, notifier!, s, remote.preferences.dashboard_url || cfg.dashboardUrl);
        s.last_run_at = new Date().toISOString();
      } catch (err) {
        log.warn(`Could not send search reminder: ${errorMessage(err)}`);
      }
    }
  };

  log.info(`Agent ${cfg.agentId} v${AGENT_VERSION} starting; dashboard ${cfg.dashboardUrl}; workspaces ${cfg.workspacesDir}`);
  while (!remote && !stopping) {
    await refreshConfig();
    if (!remote) {
      await heartbeat();
      await sleep(30_000);
    }
  }
  await refreshIntegrations(true);
  await heartbeat();
  const hbTimer = setInterval(() => void heartbeat(), cfg.heartbeatIntervalMs);

  let idleBackoff = cfg.pollIntervalMs;
  while (!stopping) {
    try {
      if (Date.now() - lastConfig > 2 * 60_000) await refreshConfig();
      if (Date.now() - lastScheduleCheck > 60_000) await checkSchedules();
      if (Date.now() - lastPurge > 3600_000) {
        lastPurge = Date.now();
        // Upwork data retention: client details after 24h (§8.5), all job content after 30 days (§8.6).
        await api.purgeExpired().then((r) => log.info(`Retention purge: ${JSON.stringify(r)}`)).catch((err) => log.warn(`Retention purge failed: ${errorMessage(err)}`));
      }
      await flushActivity({ api });

      const task = await api.claimTask(cfg.agentId, Math.max(15 * 60, remote!.preferences.usage_limits.task_timeout_minutes * 60 + 300));
      if (!task) {
        await refreshIntegrations();
        await sleep(idleBackoff);
        idleBackoff = Math.min(idleBackoff * 1.5, 60_000);
        continue;
      }
      idleBackoff = cfg.pollIntervalMs;
      currentTask = task.id;
      currentAbort = new AbortController();
      const timeout = setTimeout(() => currentAbort?.abort(), remote!.preferences.usage_limits.task_timeout_minutes * 60_000);
      void heartbeat();
      try {
        await runTask({ api, cfg, remote: remote!, notifier: notifier!, onIntegrations: (s) => (integrations = { ...integrations, ...s }) }, task, currentAbort.signal);
      } finally {
        clearTimeout(timeout);
        currentTask = null;
        currentAbort = null;
        void heartbeat();
      }
    } catch (err) {
      if (err instanceof OfflineError) {
        log.warn('Dashboard offline; retrying in 60s');
        await sleep(60_000);
      } else {
        log.error(`Loop error: ${errorMessage(err)}`);
        await sleep(15_000);
      }
    }
  }
  clearInterval(hbTimer);
}
