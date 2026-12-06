/**
 * Integration health checks, reported to the dashboard in each heartbeat.
 * Missing credentials are reported as "not_configured" with exact setup steps:
 * nothing is faked.
 */
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { INTEGRATION_KEYS, modelForRole, LLM_ROLES, type IntegrationKey, type IntegrationState, type Preferences } from '@uba/shared';
import type { AgentConfig } from './config';
import { errorMessage } from './log';
import { OllamaClient } from '../llm/ollama';
import { checkCloudflare } from '../deploy/cloudflare';
import { githubViewer } from '../deploy/github';
import { sandboxAvailable } from '../demo/sandbox';
import { planSearch } from '../upwork/discovery';
import { UpworkLoginRequiredError, UpworkSession, upworkHasTokens } from '../upwork/mcp';
import { Notifier } from '../notify/telegram';

type States = Partial<Record<IntegrationKey, IntegrationState>>;

const now = () => new Date().toISOString();
const st = (status: IntegrationState['status'], detail: string, meta?: Record<string, unknown>): IntegrationState => ({ status, detail: detail.slice(0, 500), checked_at: now(), ...(meta ? { meta } : {}) });

export async function checkOllama(cfg: AgentConfig, prefs: Preferences): Promise<IntegrationState> {
  const client = new OllamaClient(cfg.ollamaHost);
  const version = await client.version();
  if (!version) return st('error', `Ollama not reachable at ${cfg.ollamaHost}. Install with "brew install ollama" and run "brew services start ollama".`);
  try {
    const models = await client.listModels();
    const names = new Set(models.map((m) => m.name));
    const wanted = [...new Set(LLM_ROLES.map((r) => modelForRole(prefs.ai_models, r)))];
    const missing = wanted.filter((m) => !names.has(m) && !names.has(`${m}:latest`));
    const meta = { version, models: models.map((m) => m.name), installed: models.map((m) => ({ name: m.name, size_gb: Math.round((m.size / 1e9) * 10) / 10, params: m.parameter_size })), configured: wanted };
    if (missing.length) return st('error', `Ollama ${version} running, but model(s) not installed: ${missing.join(', ')}. Run: ${missing.map((m) => `ollama pull ${m}`).join(' && ')}`, meta);
    return st('connected', `Ollama ${version} on ${cfg.ollamaHost}; models ready: ${wanted.join(', ')}`, meta);
  } catch (err) {
    return st('error', errorMessage(err));
  }
}

export async function checkUpwork(cfg: AgentConfig): Promise<IntegrationState> {
  if (!upworkHasTokens(cfg)) return st('not_configured', 'Not signed in. On your Mac run: npm run agent -- upwork:login');
  const session = new UpworkSession(cfg);
  try {
    await session.connect();
    const { plan, reason } = planSearch(session.tools);
    const tools = session.tools.map((t) => t.name);
    return st('connected', plan ? `Connected. ${reason}.` : `Connected, but automatic job discovery is unavailable: ${reason}`, { tools, search_tool: plan?.tool.name ?? null });
  } catch (err) {
    if (err instanceof UpworkLoginRequiredError) return st('not_configured', err.message);
    return st('error', `Upwork MCP error: ${errorMessage(err)}`);
  } finally {
    await session.close();
  }
}

export async function checkAll(cfg: AgentConfig, prefs: Preferences, opts: { includeUpwork?: boolean } = {}): Promise<States> {
  const out: States = {};
  const tasks: Promise<void>[] = [];
  tasks.push(checkOllama(cfg, prefs).then((s) => void (out.ollama = s)));
  if (opts.includeUpwork !== false) tasks.push(checkUpwork(cfg).then((s) => void (out.upwork_mcp = s)));
  tasks.push(
    (async () => {
      if (!cfg.githubToken) return void (out.github = st('not_configured', 'Set GITHUB_TOKEN (fine-grained token with "Administration: write" and "Contents: write") via: npm run agent -- secrets:set GITHUB_TOKEN'));
      try {
        const v = await githubViewer(cfg.githubToken);
        out.github = st('connected', `Authenticated as ${v.login}; repos are ${cfg.githubRepoPrivate ? 'private' : 'public'} under ${cfg.githubOwner ?? v.login}`, { login: v.login });
      } catch (err) {
        out.github = st('error', errorMessage(err));
      }
    })(),
  );
  tasks.push(
    (async () => {
      if (!cfg.cloudflareApiToken || !cfg.cloudflareAccountId) return void (out.cloudflare = st('not_configured', 'Set CLOUDFLARE_ACCOUNT_ID in apps/agent/.env and CLOUDFLARE_API_TOKEN (permission "Cloudflare Pages: Edit") via: npm run agent -- secrets:set CLOUDFLARE_API_TOKEN'));
      const r = await checkCloudflare(cfg).catch((e) => ({ ok: false, detail: errorMessage(e) }));
      out.cloudflare = st(r.ok ? 'connected' : 'error', r.detail);
    })(),
  );
  tasks.push(
    (async () => {
      const n = new Notifier(null as never, cfg.telegramBotToken, prefs);
      if (!cfg.telegramBotToken) return void (out.telegram = st('not_configured', 'Create a bot with @BotFather, then: npm run agent -- secrets:set TELEGRAM_BOT_TOKEN; set your chat id in Settings'));
      const r = await n.checkBot();
      out.telegram = st(r.ok ? (prefs.telegram_chat_id ? 'connected' : 'not_configured') : 'error', r.detail);
    })(),
  );
  tasks.push(
    (async () => {
      try {
        const path = chromium.executablePath();
        out.playwright = existsSync(path) ? st('connected', 'Chromium installed for QA') : st('not_configured', 'Run: npx playwright install chromium');
      } catch (err) {
        out.playwright = st('error', errorMessage(err));
      }
    })(),
  );
  out.sandbox =
    cfg.sandboxMode === 'off'
      ? st('error', 'SANDBOX_MODE=off: demo builds run without the macOS sandbox (env is still scrubbed)')
      : sandboxAvailable()
        ? st('connected', `Builds run under sandbox-exec in ${cfg.workspacesDir}`)
        : st('error', 'sandbox-exec unavailable on this system');
  await Promise.all(tasks);
  for (const k of INTEGRATION_KEYS) if (!out[k] && !(k === 'upwork_mcp' && opts.includeUpwork === false)) out[k] = st('unknown', 'Not checked');
  return out;
}
