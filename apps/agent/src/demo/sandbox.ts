/**
 * Restricted execution for demo builds (npm install, next build, tsc).
 *
 * Layers:
 *  1. Scrubbed environment: no tokens or agent env vars; HOME/TMPDIR inside the workspace;
 *     PATH limited to the Node.js bin dir (node/npm/npx) and system dirs (no git/gh).
 *  2. macOS sandbox-exec profile: no reading or writing anywhere in the user's home
 *     folder except the demo workspace and the shared npm cache; no Keychain access.
 *  3. `npm install --ignore-scripts` (no dependency lifecycle scripts).
 *  4. Generated code is validated (import allowlist, forbidden APIs) before it runs.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import type { AgentConfig } from '../core/config';
import { redact } from '../core/log';

export interface SandboxResult {
  code: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
}

export function sandboxAvailable(): boolean {
  return process.platform === 'darwin' && spawnSync('/usr/bin/sandbox-exec', ['-n', 'no-network', '/usr/bin/true']).status === 0;
}

/** Throws unless `dir` resolves inside the configured workspaces root. */
export function assertInsideWorkspaces(cfg: AgentConfig, dir: string): string {
  const root = realpathSync(cfg.workspacesDir);
  const real = realpathSync(dir);
  if (real !== root && !real.startsWith(root + sep)) throw new Error(`Refusing to operate outside the demo workspaces directory: ${dir}`);
  return real;
}

const sb = (p: string) => `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export function sandboxProfile(workspace: string, npmCache: string): string {
  const home = realpathSync(homedir());
  return `(version 1)
(allow default)
; Nothing under the user's home folder may be read or written...
(deny file-read-data (subpath ${sb(home)}))
(deny file-write* (subpath ${sb(home)}))
; ...except this demo's workspace and the shared npm cache.
(allow file-read-data file-write* (subpath ${sb(workspace)}))
(allow file-read-data file-write* (subpath ${sb(npmCache)}))
; Never modify system or Homebrew installs.
(deny file-write* (subpath "/opt/homebrew") (subpath "/usr/local") (subpath "/Applications") (subpath "/Library"))
; No Keychain access.
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd"))
`;
}

export async function runSandboxed(
  cfg: AgentConfig,
  opts: { workspace: string; cmd: string; args: string[]; timeoutMs: number; signal?: AbortSignal; extraEnv?: Record<string, string> },
): Promise<SandboxResult> {
  const workspace = assertInsideWorkspaces(cfg, opts.workspace);
  const sandboxHome = join(workspace, '.sandbox-home');
  const tmp = join(sandboxHome, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const npmrc = join(sandboxHome, '.npmrc');
  writeFileSync(npmrc, 'fund=false\naudit=false\nupdate-notifier=false\n');
  const npmCache = resolve(cfg.npmCacheDir);
  mkdirSync(npmCache, { recursive: true });

  const nodeBin = dirname(process.execPath);
  const env: Record<string, string> = {
    PATH: `${nodeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: sandboxHome,
    TMPDIR: tmp,
    LANG: 'en_US.UTF-8',
    CI: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    NODE_OPTIONS: '--max-old-space-size=3072',
    npm_config_cache: npmCache,
    npm_config_userconfig: npmrc,
    npm_config_ignore_scripts: 'true',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    npm_config_update_notifier: 'false',
    ...opts.extraEnv,
  };

  let command = opts.cmd;
  let args = opts.args;
  if (cfg.sandboxMode === 'sandbox-exec') {
    if (!sandboxAvailable()) throw new Error('sandbox-exec is unavailable. Set SANDBOX_MODE=off to build without the OS sandbox (not recommended).');
    const profilePath = join(sandboxHome, 'profile.sb');
    writeFileSync(profilePath, sandboxProfile(workspace, realpathSync(npmCache)));
    command = '/usr/bin/sandbox-exec';
    args = ['-f', profilePath, opts.cmd, ...opts.args];
  }

  const started = Date.now();
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, { cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let output = '';
    const append = (b: Buffer) => {
      output += b.toString();
      if (output.length > 400_000) output = output.slice(-300_000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    let timedOut = false;
    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    const onAbort = () => kill();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolvePromise({ code, output: redact(output), timedOut, durationMs: Date.now() - started });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolvePromise({ code: -1, output: redact(`${output}\n${err.message}`), timedOut, durationMs: Date.now() - started });
    });
  });
}
