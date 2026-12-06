/**
 * Upwork safety governor. Keeps your Upwork usage at a normal, human pace so it never
 * resembles bulk access, continuous monitoring, bot-speed activity or proposal spam:
 *  - daily caps on searches, total Upwork calls and full-job fetches
 *  - a minimum gap between searches, and pacing between individual calls
 *  - a daily cap on proposal drafts, plus a warning for near-duplicate proposals
 * Counts are rolling 24-hour windows from a local ledger (no Upwork content is stored).
 * Enforced in the agent (the only component that talks to Upwork), so it can't be bypassed.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UsageLimits } from '@uba/shared';
import type { AgentConfig } from './config';

const DAY = 24 * 3600_000;

export class UpworkLimitError extends Error {
  resetsAt: Date | null;
  constructor(message: string, resetsAt: Date | null) {
    super(message);
    this.name = 'UpworkLimitError';
    this.resetsAt = resetsAt;
  }
}

type Event = { at: string; kind: 'call' | 'search_run' | 'proposal'; tool?: string; action?: string | null };

const ledgerPath = (cfg: Pick<AgentConfig, 'dataDir'>) => join(cfg.dataDir, 'upwork-usage.jsonl');

function readEvents(cfg: Pick<AgentConfig, 'dataDir'>, now = Date.now()): Event[] {
  const p = ledgerPath(cfg);
  if (!existsSync(p)) return [];
  const events = readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as Event;
      } catch {
        return null;
      }
    })
    .filter((e): e is Event => !!e && now - Date.parse(e.at) < 2 * DAY);
  // Keep the ledger small: rewrite it when it grows.
  if (statSync(p).size > 512_000) writeFileSync(p, events.map((e) => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 });
  return events;
}

export function recordUsage(cfg: Pick<AgentConfig, 'dataDir'>, e: Omit<Event, 'at'>, at = new Date()): void {
  appendFileSync(ledgerPath(cfg), JSON.stringify({ at: at.toISOString(), ...e }) + '\n', { mode: 0o600 });
}

export interface UpworkUsage {
  searches_today: number;
  calls_today: number;
  fetches_today: number;
  proposals_today: number;
  last_search_at: string | null;
  next_search_allowed_at: string | null;
  limits: Pick<UsageLimits, 'max_upwork_searches_per_day' | 'min_minutes_between_searches' | 'max_upwork_calls_per_day' | 'max_job_fetches_per_day' | 'max_proposals_per_day'>;
}

export function usageNow(cfg: Pick<AgentConfig, 'dataDir'>, limits: UsageLimits, now = Date.now()): UpworkUsage {
  const last24 = readEvents(cfg, now).filter((e) => now - Date.parse(e.at) < DAY);
  const searches = last24.filter((e) => e.kind === 'search_run');
  const lastSearch = searches.at(-1)?.at ?? null;
  const usage: UpworkUsage = {
    searches_today: searches.length,
    calls_today: last24.filter((e) => e.kind === 'call').length,
    fetches_today: last24.filter((e) => e.kind === 'call' && e.action === 'get').length,
    proposals_today: last24.filter((e) => e.kind === 'proposal').length,
    last_search_at: lastSearch,
    next_search_allowed_at: null,
    limits: {
      max_upwork_searches_per_day: limits.max_upwork_searches_per_day,
      min_minutes_between_searches: limits.min_minutes_between_searches,
      max_upwork_calls_per_day: limits.max_upwork_calls_per_day,
      max_job_fetches_per_day: limits.max_job_fetches_per_day,
      max_proposals_per_day: limits.max_proposals_per_day,
    },
  };
  const gapReady = lastSearch ? Date.parse(lastSearch) + limits.min_minutes_between_searches * 60_000 : 0;
  const capReady = searches.length >= limits.max_upwork_searches_per_day ? Date.parse(searches[searches.length - limits.max_upwork_searches_per_day]!.at) + DAY : 0;
  const ready = Math.max(gapReady, capReady);
  usage.next_search_allowed_at = ready > now ? new Date(ready).toISOString() : null;
  return usage;
}

const fmt = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' }) + ' (Asia/Karachi)';

/** Throws UpworkLimitError if starting a search now would exceed your safety limits. */
export function assertSearchAllowed(cfg: Pick<AgentConfig, 'dataDir'>, limits: UsageLimits, now = Date.now()): void {
  const u = usageNow(cfg, limits, now);
  if (u.searches_today >= limits.max_upwork_searches_per_day) {
    const at = new Date(u.next_search_allowed_at ?? now + DAY);
    throw new UpworkLimitError(`Safety limit: ${u.searches_today}/${limits.max_upwork_searches_per_day} searches in the last 24 hours. Next search allowed at ${fmt(at)}.`, at);
  }
  if (u.next_search_allowed_at) {
    const at = new Date(u.next_search_allowed_at);
    throw new UpworkLimitError(`Safety limit: searches must be at least ${limits.min_minutes_between_searches} minutes apart. Next search allowed at ${fmt(at)}.`, at);
  }
  if (u.calls_today >= limits.max_upwork_calls_per_day) {
    throw new UpworkLimitError(`Safety limit: ${u.calls_today}/${limits.max_upwork_calls_per_day} Upwork calls in the last 24 hours. Try again later.`, null);
  }
}

/** Checks per-call caps and waits so calls are spaced at a human pace. Records the call. */
export async function guardCall(cfg: Pick<AgentConfig, 'dataDir'>, limits: UsageLimits, tool: string, action: string | null, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const now = Date.now();
  const events = readEvents(cfg, now);
  const last24 = events.filter((e) => e.kind === 'call' && now - Date.parse(e.at) < DAY);
  if (last24.length >= limits.max_upwork_calls_per_day) {
    throw new UpworkLimitError(`Safety limit: ${last24.length}/${limits.max_upwork_calls_per_day} Upwork calls in the last 24 hours. Try again later.`, null);
  }
  if (action === 'get' && last24.filter((e) => e.action === 'get').length >= limits.max_job_fetches_per_day) {
    throw new UpworkLimitError(`Safety limit: ${limits.max_job_fetches_per_day} full job fetches in the last 24 hours. Try again tomorrow.`, null);
  }
  const lastCall = events.filter((e) => e.kind === 'call').at(-1);
  if (lastCall) {
    const wait = Date.parse(lastCall.at) + limits.upwork_call_spacing_seconds * 1000 - now;
    if (wait > 0) await sleep(wait);
  }
  recordUsage(cfg, { kind: 'call', tool, action });
}

// ---- Near-duplicate proposal detection (your own text; only hashes are kept) ----------

function shingles(text: string): string[] {
  const w = text.toLowerCase().replace(/https?:\/\/\S+/g, '').split(/[^a-z0-9']+/).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 2 < w.length; i++) out.add(createHash('sha1').update(`${w[i]} ${w[i + 1]} ${w[i + 2]}`).digest('hex').slice(0, 12));
  return [...out];
}

const historyPath = (cfg: Pick<AgentConfig, 'dataDir'>) => join(cfg.dataDir, 'proposal-fingerprints.jsonl');

/** Highest similarity (0-1) between this draft and your last 30 drafts. */
export function proposalSimilarity(cfg: Pick<AgentConfig, 'dataDir'>, text: string): number {
  const mine = new Set(shingles(text));
  if (!mine.size || !existsSync(historyPath(cfg))) return 0;
  let best = 0;
  for (const line of readFileSync(historyPath(cfg), 'utf8').split('\n').filter(Boolean).slice(-30)) {
    const other = new Set((JSON.parse(line) as { s: string[] }).s);
    let inter = 0;
    for (const h of mine) if (other.has(h)) inter++;
    const sim = inter / Math.max(1, Math.min(mine.size, other.size));
    best = Math.max(best, sim);
  }
  return best;
}

export function rememberProposal(cfg: Pick<AgentConfig, 'dataDir'>, text: string): void {
  appendFileSync(historyPath(cfg), JSON.stringify({ at: new Date().toISOString(), s: shingles(text) }) + '\n', { mode: 0o600 });
  recordUsage(cfg, { kind: 'proposal' });
}
