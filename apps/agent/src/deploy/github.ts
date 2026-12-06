/**
 * GitHub integration: one repository per demo, created via the REST API and pushed
 * with git. The token is supplied through GIT_ASKPASS (never in the remote URL,
 * git config, or process arguments) and the credential helper is disabled.
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentConfig } from '../core/config';
import { redact } from '../core/log';

const API = 'https://api.github.com';

export interface GithubViewer {
  login: string;
  id: number;
}
export interface RepoInfo {
  owner: string;
  name: string;
  html_url: string;
  default_branch: string;
  private: boolean;
  created: boolean;
}

async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<{ status: number; json: T }> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'uba-agent',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, json };
}

export async function githubViewer(token: string): Promise<GithubViewer> {
  const { status, json } = await gh<GithubViewer & { message?: string }>(token, '/user');
  if (status !== 200) throw new Error(`GitHub token check failed (${status}): ${json.message ?? ''}`);
  return { login: json.login, id: json.id };
}

export async function ensureRepo(cfg: AgentConfig, name: string, description: string): Promise<RepoInfo> {
  const token = cfg.githubToken;
  if (!token) throw new Error('GITHUB_TOKEN is not configured');
  const viewer = await githubViewer(token);
  const owner = cfg.githubOwner || viewer.login;
  const existing = await gh<{ html_url: string; default_branch: string; private: boolean }>(token, `/repos/${owner}/${name}`);
  if (existing.status === 200) {
    return { owner, name, html_url: existing.json.html_url, default_branch: existing.json.default_branch || 'main', private: existing.json.private, created: false };
  }
  const path = owner === viewer.login ? '/user/repos' : `/orgs/${owner}/repos`;
  const created = await gh<{ html_url: string; default_branch: string; private: boolean; message?: string; errors?: unknown }>(token, path, {
    method: 'POST',
    body: JSON.stringify({ name, description: description.slice(0, 300), private: cfg.githubRepoPrivate, auto_init: false, has_issues: false, has_wiki: false, has_projects: false }),
  });
  if (created.status !== 201) throw new Error(`GitHub repo creation failed (${created.status}): ${created.json.message ?? ''} ${JSON.stringify(created.json.errors ?? '')}`);
  return { owner, name, html_url: created.json.html_url, default_branch: 'main', private: created.json.private, created: true };
}

function askpassScript(cfg: AgentConfig): string {
  const path = join(cfg.dataDir, 'git-askpass.sh');
  if (!existsSync(path)) {
    writeFileSync(path, '#!/bin/sh\ncase "$1" in\n  Username*) echo "x-access-token" ;;\n  *) echo "$UBA_GIT_TOKEN" ;;\nesac\n', { mode: 0o700 });
    chmodSync(path, 0o700);
  }
  return path;
}

function git(cfg: AgentConfig, cwd: string, args: string[], withToken = false): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const env: Record<string, string> = {
      PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin',
      HOME: join(cwd, '.sandbox-home'),
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      LANG: 'en_US.UTF-8',
    };
    if (withToken && cfg.githubToken) {
      env.GIT_ASKPASS = askpassScript(cfg);
      env.UBA_GIT_TOKEN = cfg.githubToken;
    }
    const child = spawn('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env });
    let out = '';
    child.stdout.on('data', (b) => (out += b));
    child.stderr.on('data', (b) => (out += b));
    child.on('close', (code) => resolve({ code: code ?? 1, out: redact(out) }));
    child.on('error', (err) => resolve({ code: 1, out: err.message }));
  });
}

/** Commit everything (respecting .gitignore) and push. Returns the commit sha. */
export async function commitAndPush(cfg: AgentConfig, ws: string, repo: RepoInfo, message: string, author: GithubViewer): Promise<{ sha: string; pushed: boolean; output: string }> {
  const logs: string[] = [];
  const run = async (args: string[], withToken = false) => {
    const r = await git(cfg, ws, args, withToken);
    logs.push(`$ git ${args.join(' ')}\n${r.out}`);
    if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.out.slice(-1500)}`);
    return r.out.trim();
  };
  if (!existsSync(join(ws, '.git'))) await run(['init', '-q', '-b', 'main']);
  await run(['config', 'user.name', author.login]);
  await run(['config', 'user.email', `${author.id}+${author.login}@users.noreply.github.com`]);
  const remoteUrl = `https://github.com/${repo.owner}/${repo.name}.git`;
  const remotes = await run(['remote']);
  if (remotes.split('\n').includes('origin')) await run(['remote', 'set-url', 'origin', remoteUrl]);
  else await run(['remote', 'add', 'origin', remoteUrl]);
  await run(['add', '-A']);
  const status = await run(['status', '--porcelain']);
  if (status) await run(['commit', '-q', '-m', message]);
  const sha = await run(['rev-parse', 'HEAD']);
  await run(['push', '-u', 'origin', 'HEAD:main', '--force-with-lease'], true);
  return { sha, pushed: true, output: logs.join('\n').slice(-20000) };
}
