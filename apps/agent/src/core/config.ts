import { existsSync, mkdirSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getSecret } from './secrets';

export const AGENT_VERSION = '0.1.0';
export const AGENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REPO_ROOT = resolve(AGENT_ROOT, '..', '..');
export const TEMPLATES_DIR = join(REPO_ROOT, 'templates');

const ENV_FILE = join(AGENT_ROOT, '.env');
if (existsSync(ENV_FILE)) {
  try {
    process.loadEnvFile(ENV_FILE);
  } catch (err) {
    console.error(`Could not read ${ENV_FILE}: ${(err as Error).message}`);
  }
}

function expandHome(p: string): string {
  return p.startsWith('~') ? join(homedir(), p.slice(1)) : p;
}

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= min && v <= max ? Math.floor(v) : fallback;
}

function isLoopback(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export interface AgentConfig {
  dashboardUrl: string | null;
  agentToken: string | null;
  agentId: string;
  ollamaHost: string;
  upworkMcpUrl: string;
  upworkOAuthPort: number;
  githubToken: string | null;
  githubOwner: string | null;
  githubRepoPrivate: boolean;
  cloudflareApiToken: string | null;
  cloudflareAccountId: string | null;
  cloudflareProjectPrefix: string;
  telegramBotToken: string | null;
  pexelsApiKey: string | null;
  dataDir: string;
  workspacesDir: string;
  npmCacheDir: string;
  sandboxMode: 'sandbox-exec' | 'off';
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
}

let cached: AgentConfig | null = null;

export function loadConfig(): AgentConfig {
  if (cached) return cached;
  const dataDir = resolve(expandHome(process.env.AGENT_DATA_DIR || '~/Library/Application Support/uba-agent'));
  const workspacesDir = resolve(expandHome(process.env.DEMO_WORKSPACES_DIR || '~/UpworkDemos'));
  if (workspacesDir.startsWith(REPO_ROOT + '/') || workspacesDir === REPO_ROOT) {
    throw new Error('DEMO_WORKSPACES_DIR must be outside the agent repository so generated code cannot touch the agent.');
  }
  const ollamaHost = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const normalisedOllama = /^https?:\/\//.test(ollamaHost) ? ollamaHost : `http://${ollamaHost}`;
  if (!isLoopback(normalisedOllama) && process.env.OLLAMA_ALLOW_REMOTE !== '1') {
    throw new Error(`OLLAMA_HOST must be a loopback address (got ${normalisedOllama}). Ollama must never be exposed beyond this Mac.`);
  }
  const dashboardUrl = (process.env.DASHBOARD_URL || '').trim().replace(/\/+$/, '') || null;
  if (dashboardUrl && !dashboardUrl.startsWith('https://') && !isLoopback(dashboardUrl)) {
    throw new Error('DASHBOARD_URL must use https:// (http is only allowed for localhost development).');
  }

  cached = {
    dashboardUrl,
    agentToken: getSecret('AGENT_TOKEN'),
    agentId: (process.env.AGENT_ID || `mac-${hostname().replace(/\.local$/, '')}`).slice(0, 100),
    ollamaHost: normalisedOllama,
    upworkMcpUrl: process.env.UPWORK_MCP_URL || 'https://mcp.upwork.com/mcp',
    upworkOAuthPort: intEnv('UPWORK_OAUTH_PORT', 53682, 1024, 65535),
    githubToken: getSecret('GITHUB_TOKEN'),
    githubOwner: process.env.GITHUB_OWNER?.trim() || null,
    githubRepoPrivate: process.env.GITHUB_REPO_PRIVATE !== 'false',
    cloudflareApiToken: getSecret('CLOUDFLARE_API_TOKEN'),
    cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || getSecret('CLOUDFLARE_ACCOUNT_ID'),
    cloudflareProjectPrefix: (process.env.CLOUDFLARE_PROJECT_PREFIX || 'demo').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 12) || 'demo',
    telegramBotToken: getSecret('TELEGRAM_BOT_TOKEN'),
    pexelsApiKey: getSecret('PEXELS_API_KEY'),
    dataDir,
    workspacesDir,
    npmCacheDir: resolve(expandHome(process.env.DEMO_NPM_CACHE || join(dataDir, 'npm-cache'))),
    sandboxMode: process.env.SANDBOX_MODE === 'off' ? 'off' : 'sandbox-exec',
    pollIntervalMs: intEnv('POLL_INTERVAL_SECONDS', 10, 2, 300) * 1000,
    heartbeatIntervalMs: intEnv('HEARTBEAT_INTERVAL_SECONDS', 30, 10, 300) * 1000,
  };
  for (const dir of [cached.dataDir, cached.workspacesDir, cached.npmCacheDir]) {
    if (!isAbsolute(dir)) throw new Error(`Directory must be absolute: ${dir}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return cached;
}

/** Every secret value currently loaded, for log redaction and secret scanning. */
export function secretValues(cfg: AgentConfig = loadConfig()): string[] {
  return [cfg.agentToken, cfg.githubToken, cfg.cloudflareApiToken, cfg.telegramBotToken, cfg.pexelsApiKey, process.env.SUPABASE_SERVICE_ROLE_KEY]
    .filter((v): v is string => !!v && v.length >= 8);
}

export function resetConfigForTests(): void {
  cached = null;
}
