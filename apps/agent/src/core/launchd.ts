/**
 * macOS launchd integration.
 *  - com.uba.agent        : the daemon (RunAtLoad + KeepAlive), restarts on crash/login.
 *  - com.uba.agent.search : StartCalendarInterval at your reminder times (sends a
 *                           reminder; searches are always user-directed per Upwork's terms)
 *                           (converted from the schedule's timezone to the Mac's local
 *                           time). launchd fires missed runs once the Mac wakes.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toLocalCalendarIntervals, type Schedule } from '@uba/shared';
import { AGENT_ROOT } from './config';
import { logger } from './log';

const log = logger('launchd');
export const DAEMON_LABEL = 'com.uba.agent';
export const SEARCH_LABEL = 'com.uba.agent.search';
const AGENTS_DIR = join(homedir(), 'Library', 'LaunchAgents');
export const LOG_DIR = join(homedir(), 'Library', 'Logs', 'uba-agent');

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plistPath = (label: string) => join(AGENTS_DIR, `${label}.plist`);
const uid = () => process.getuid?.() ?? 501;

/** Prefer the stable Homebrew symlink over a versioned Cellar path (survives `brew upgrade node`). */
function nodePath(): string {
  if (process.execPath.includes('/Cellar/')) {
    for (const p of ['/opt/homebrew/bin/node', '/usr/local/bin/node']) if (existsSync(p)) return p;
  }
  return process.execPath;
}

function programArgs(...args: string[]): string {
  const bin = join(AGENT_ROOT, 'bin', 'uba-agent.mjs');
  return [nodePath(), bin, ...args].map((a) => `    <string>${xml(a)}</string>`).join('\n');
}

export function daemonPlist(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${DAEMON_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs('daemon')}
  </array>
  <key>WorkingDirectory</key><string>${xml(AGENT_ROOT)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${xml(`${join(nodePath(), '..')}:/usr/bin:/bin:/usr/sbin:/sbin`)}</string>
  </dict>
  <key>StandardOutPath</key><string>${xml(join(LOG_DIR, 'agent.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(LOG_DIR, 'agent.err.log'))}</string>
</dict>
</plist>
`;
}

export function searchPlist(intervals: { Hour: number; Minute: number }[]): string {
  const entries = intervals.map((i) => `    <dict><key>Hour</key><integer>${i.Hour}</integer><key>Minute</key><integer>${i.Minute}</integer></dict>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SEARCH_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${programArgs('search:scheduled')}
  </array>
  <key>WorkingDirectory</key><string>${xml(AGENT_ROOT)}</string>
  <key>StartCalendarInterval</key>
  <array>
${entries}
  </array>
  <key>StandardOutPath</key><string>${xml(join(LOG_DIR, 'search.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(join(LOG_DIR, 'search.err.log'))}</string>
</dict>
</plist>
`;
}

function launchctl(args: string[]): { code: number; out: string } {
  const r = spawnSync('launchctl', args, { encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}`.trim() };
}

function load(label: string, contents: string): void {
  mkdirSync(AGENTS_DIR, { recursive: true });
  mkdirSync(LOG_DIR, { recursive: true });
  const path = plistPath(label);
  launchctl(['bootout', `gui/${uid()}/${label}`]);
  writeFileSync(path, contents);
  const r = launchctl(['bootstrap', `gui/${uid()}`, path]);
  if (r.code !== 0) throw new Error(`launchctl bootstrap ${label} failed: ${r.out}`);
}

export function installDaemon(): string {
  load(DAEMON_LABEL, daemonPlist());
  return plistPath(DAEMON_LABEL);
}

export function uninstallAll(): void {
  for (const label of [DAEMON_LABEL, SEARCH_LABEL]) {
    launchctl(['bootout', `gui/${uid()}/${label}`]);
    rmSync(plistPath(label), { force: true });
  }
}

export function launchdStatus(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const label of [DAEMON_LABEL, SEARCH_LABEL]) {
    const r = launchctl(['print', `gui/${uid()}/${label}`]);
    out[label] = r.code === 0 ? (r.out.match(/state = ([a-z ]+)/)?.[1] ?? 'loaded') : existsSync(plistPath(label)) ? 'installed, not loaded' : 'not installed';
  }
  return out;
}

/** Rewrite the calendar job only when the computed local times change. */
export function syncSearchSchedule(schedules: Pick<Schedule, 'time_of_day' | 'timezone' | 'enabled'>[]): { changed: boolean; intervals: { Hour: number; Minute: number }[] } {
  if (process.platform !== 'darwin') return { changed: false, intervals: [] };
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const intervals = toLocalCalendarIntervals(schedules, localTz);
  const path = plistPath(SEARCH_LABEL);
  if (!intervals.length) {
    if (existsSync(path)) {
      launchctl(['bootout', `gui/${uid()}/${SEARCH_LABEL}`]);
      rmSync(path, { force: true });
      return { changed: true, intervals };
    }
    return { changed: false, intervals };
  }
  const contents = searchPlist(intervals);
  if (existsSync(path) && readFileSync(path, 'utf8') === contents) return { changed: false, intervals };
  load(SEARCH_LABEL, contents);
  log.info(`Search schedule synced to launchd (local ${localTz}): ${intervals.map((i) => `${String(i.Hour).padStart(2, '0')}:${String(i.Minute).padStart(2, '0')}`).join(', ')}`);
  return { changed: true, intervals };
}
