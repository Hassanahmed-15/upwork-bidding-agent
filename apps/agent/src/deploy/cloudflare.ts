/**
 * Cloudflare Pages deployment (free plan) via Direct Upload with wrangler.
 * A deployment is only reported live after its URL responds with the demo's HTML.
 * Free-plan limits are enforced before deploying; limits are surfaced in the
 * dashboard instead of falling back to any paid service.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { TEMPLATES_DIR, type AgentConfig } from '../core/config';
import { redact } from '../core/log';

const API = 'https://api.cloudflare.com/client/v4';
export const PAGES_FREE_MAX_FILES = 20_000;
export const PAGES_FREE_MAX_FILE_BYTES = 25 * 1024 * 1024;

export class DeployLimitError extends Error {}

/** wrangler's package "exports" hide bin/, so resolve via its (exported) package.json. */
function wranglerBinPath(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js');
}

async function cf<T>(cfg: AgentConfig, path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; result: T | null; errors: { code: number; message: string }[] }> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${cfg.cloudflareApiToken}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; result?: T; errors?: { code: number; message: string }[] };
  return { ok: res.ok && !!json.success, status: res.status, result: json.result ?? null, errors: json.errors ?? [] };
}

/**
 * Two ways to authenticate, both free:
 *  - 'token':    CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID (Pages: Edit), uses the REST API.
 *  - 'wrangler': the OAuth session from `npx wrangler login` on this Mac (auto-refreshed by wrangler).
 */
export type CloudflareMode = 'token' | 'wrangler' | null;

function runWrangler(args: string[], cfg: AgentConfig, timeoutMs = 120_000): Promise<{ code: number; out: string }> {
  const bin = wranglerBinPath();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      env: {
        PATH: `${join(process.execPath, '..')}:/usr/bin:/bin`,
        HOME: process.env.HOME ?? '',
        WRANGLER_SEND_METRICS: 'false',
        ...(cfg.cloudflareApiToken ? { CLOUDFLARE_API_TOKEN: cfg.cloudflareApiToken } : {}),
        ...(cfg.cloudflareAccountId ? { CLOUDFLARE_ACCOUNT_ID: cfg.cloudflareAccountId } : {}),
      },
    });
    let out = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (out += b));
    const t = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(t);
      resolve({ code: code ?? 1, out: redact(out) });
    });
  });
}

let wranglerSession: { ok: boolean; accountId: string | null; checkedAt: number } | null = null;

export async function wranglerLoggedIn(cfg: AgentConfig): Promise<{ ok: boolean; accountId: string | null }> {
  if (wranglerSession && Date.now() - wranglerSession.checkedAt < 10 * 60_000) return wranglerSession;
  const r = await runWrangler(['whoami'], cfg, 60_000);
  const ok = r.code === 0 && /logged in/i.test(r.out) && !/not authenticated/i.test(r.out);
  const ids = [...r.out.matchAll(/\b([0-9a-f]{32})\b/g)].map((m) => m[1]!);
  wranglerSession = { ok, accountId: [...new Set(ids)].length === 1 ? ids[0]! : null, checkedAt: Date.now() };
  return wranglerSession;
}

export async function cloudflareMode(cfg: AgentConfig): Promise<CloudflareMode> {
  if (cfg.cloudflareApiToken && cfg.cloudflareAccountId) return 'token';
  return (await wranglerLoggedIn(cfg)).ok ? 'wrangler' : null;
}

export async function checkCloudflare(cfg: AgentConfig): Promise<{ ok: boolean; detail: string }> {
  if (!cfg.cloudflareApiToken || !cfg.cloudflareAccountId) {
    const w = await wranglerLoggedIn(cfg);
    return w.ok
      ? { ok: true, detail: 'Using your `wrangler login` session for Cloudflare Pages' }
      : { ok: false, detail: 'Run `npx wrangler login` on this Mac (or set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID)' };
  }
  const r = await cf<unknown[]>(cfg, `/accounts/${cfg.cloudflareAccountId}/pages/projects?per_page=1`);
  if (!r.ok) return { ok: false, detail: `Pages API check failed (${r.status}): ${r.errors.map((e) => e.message).join('; ') || 'check token permissions (Cloudflare Pages: Edit)'}` };
  return { ok: true, detail: 'Pages API reachable with token' };
}

export function projectName(cfg: AgentConfig, slug: string): string {
  return `${cfg.cloudflareProjectPrefix}-${slug}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, 58).replace(/-$/, '');
}

export async function ensureProject(cfg: AgentConfig, name: string): Promise<{ subdomain: string | null; created: boolean }> {
  if (!cfg.cloudflareApiToken || !cfg.cloudflareAccountId) {
    const r = await runWrangler(['pages', 'project', 'create', name, '--production-branch', 'main'], cfg);
    if (r.code === 0) return { subdomain: null, created: true };
    if (/already exists|8000002/i.test(r.out)) return { subdomain: null, created: false };
    if (/limit|quota|maximum/i.test(r.out)) throw new DeployLimitError(`Cloudflare Pages project limit reached: ${r.out.slice(-300)}`);
    throw new Error(`Could not create Pages project ${name}: ${r.out.slice(-500)}`);
  }
  const existing = await cf<{ subdomain: string }>(cfg, `/accounts/${cfg.cloudflareAccountId}/pages/projects/${name}`);
  if (existing.ok && existing.result) return { subdomain: existing.result.subdomain, created: false };
  const created = await cf<{ subdomain: string }>(cfg, `/accounts/${cfg.cloudflareAccountId}/pages/projects`, {
    method: 'POST',
    body: JSON.stringify({ name, production_branch: 'main' }),
  });
  if (!created.ok || !created.result) {
    const msg = created.errors.map((e) => `${e.code}: ${e.message}`).join('; ');
    if (/limit|quota|maximum/i.test(msg)) throw new DeployLimitError(`Cloudflare Pages project limit reached: ${msg}`);
    throw new Error(`Could not create Pages project ${name} (${created.status}): ${msg}`);
  }
  return { subdomain: created.result.subdomain, created: true };
}

/** Pre-flight checks against Pages free-plan asset limits. */
export function checkOutputLimits(outDir: string): string[] {
  const problems: string[] = [];
  let files = 0;
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else {
        files++;
        if (st.size > PAGES_FREE_MAX_FILE_BYTES) problems.push(`${full.slice(outDir.length)} is larger than 25 MiB`);
      }
    }
  };
  walk(outDir);
  if (files > PAGES_FREE_MAX_FILES) problems.push(`${files} files exceeds the 20,000 file limit`);
  return problems;
}

export interface DeployOutcome {
  ok: boolean;
  deploymentUrl: string | null;
  output: string;
  errorKind: 'auth' | 'limit' | 'network' | 'project' | 'unknown' | null;
}

export function classifyWranglerError(output: string): DeployOutcome['errorKind'] {
  if (/Authentication error|10000|Invalid API Token|not authorized|code: 9109/i.test(output)) return 'auth';
  if (/limit|quota|too many deployments|exceeded/i.test(output)) return 'limit';
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network|socket hang up|503|502/i.test(output)) return 'network';
  if (/Project not found|8000007/i.test(output)) return 'project';
  return 'unknown';
}

/**
 * Generated code never ships as a Pages Function: any functions/ dir and wrangler.toml in the
 * workspace are removed. Sites with AI features get only the trusted /api/ai function, copied
 * from the template (not from the workspace), plus a Workers AI binding (free tier).
 */
export function prepareFunctions(ws: string, project: string, useAi: boolean): void {
  rmSync(join(ws, 'functions'), { recursive: true, force: true });
  rmSync(join(ws, 'wrangler.toml'), { force: true });
  if (!useAi) return;
  cpSync(join(TEMPLATES_DIR, 'demo-nextjs', 'ai-function'), join(ws, 'functions'), { recursive: true });
  writeFileSync(
    join(ws, 'wrangler.toml'),
    `name = "${project}"\npages_build_output_dir = "out"\ncompatibility_date = "2026-11-01"\n\n[ai]\nbinding = "AI"\n`,
  );
}

export function deployWithWrangler(cfg: AgentConfig, ws: string, project: string, commit: { sha: string | null; message: string }, opts: { ai?: boolean } = {}): Promise<DeployOutcome> {
  prepareFunctions(ws, project, !!opts.ai);
  const wranglerBin = wranglerBinPath();
  const args = [wranglerBin, 'pages', 'deploy', join(ws, 'out'), '--project-name', project, '--branch', 'main', '--commit-dirty=true', '--commit-message', commit.message.slice(0, 200)];
  if (commit.sha) args.push('--commit-hash', commit.sha);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: ws,
      env: {
        PATH: `${join(process.execPath, '..')}:/usr/bin:/bin`,
        HOME: process.env.HOME ?? '',
        ...(cfg.cloudflareApiToken ? { CLOUDFLARE_API_TOKEN: cfg.cloudflareApiToken } : {}),
        ...(cfg.cloudflareAccountId ? { CLOUDFLARE_ACCOUNT_ID: cfg.cloudflareAccountId } : {}),
        WRANGLER_SEND_METRICS: 'false',
        CI: '1',
      },
    });
    let out = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (out += b));
    const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const output = redact(out);
      const url = output.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.pages\.dev/)?.[0] ?? null;
      resolve({ ok: code === 0 && !!url, deploymentUrl: url, output: output.slice(-20000), errorKind: code === 0 && url ? null : classifyWranglerError(output) });
    });
  });
}

/** Never report a deployment as live until the URL serves the expected HTML. */
export async function verifyUrl(url: string, expectText: string, timeoutMs = 180_000): Promise<{ ok: boolean; detail: string }> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000), headers: { 'cache-control': 'no-cache' } });
      const html = await res.text();
      if (res.ok && html.includes(expectText)) return { ok: true, detail: `HTTP ${res.status}, content verified` };
      last = `HTTP ${res.status}${res.ok ? ', expected content not found yet' : ''}`;
    } catch (err) {
      last = (err as Error).message;
    }
    await new Promise((r) => setTimeout(r, 6000));
  }
  return { ok: false, detail: `Not reachable after ${Math.round(timeoutMs / 1000)}s: ${last}` };
}

export function outputExists(ws: string): boolean {
  return existsSync(join(ws, 'out', 'index.html'));
}
