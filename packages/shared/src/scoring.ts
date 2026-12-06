import type { JobAnalysisOutput } from './ai-schemas';
import type { NormalizedJob } from './jobs';
import { jobText } from './filters';
import {
  normaliseWeights,
  SCORE_DIMENSIONS,
  type Preferences,
  type ScoreDimension,
  type ScoringWeights,
} from './preferences';

export type ScoreSource = 'data' | 'ai' | 'blended' | 'neutral';

export interface DimensionScore {
  score: number; // 0..100
  weight: number; // normalised weight (sums to 100)
  weighted: number; // score * weight / 100
  source: ScoreSource;
  reason: string;
}

export interface ScoreResult {
  total: number; // 0..100
  breakdown: Record<ScoreDimension, DimensionScore>;
  notes: string[];
}

type JobForScoring = Pick<
  NormalizedJob,
  | 'title'
  | 'description'
  | 'skills'
  | 'category'
  | 'job_type'
  | 'fixed_budget'
  | 'hourly_min'
  | 'hourly_max'
  | 'client'
  | 'proposals_min'
  | 'proposals_max'
  | 'interviewing_count'
>;

const NEUTRAL = 50;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#]/g, '');

/** Deterministic skill overlap. Returns null when the job lists nothing to compare against. */
export function skillsOverlap(job: JobForScoring, mySkills: string[]): { score: number; matched: string[] } | null {
  if (!mySkills.length) return null;
  const mine = new Map(mySkills.map((s) => [norm(s), s] as const));
  const matched = new Set<string>();
  if (job.skills.length) {
    for (const s of job.skills) {
      const n = norm(s);
      for (const [k, original] of mine) {
        if (k && (n === k || n.includes(k) || k.includes(n))) matched.add(original);
      }
    }
    const ratio = matched.size / Math.min(job.skills.length, Math.max(mySkills.length, 1));
    return { score: clamp(ratio * 100), matched: [...matched] };
  }
  const text = jobText(job).toLowerCase();
  for (const s of mySkills) if (text.includes(s.toLowerCase())) matched.add(s);
  if (!matched.size) return null;
  return { score: clamp(40 + matched.size * 15), matched: [...matched] };
}

export function budgetScore(job: JobForScoring, prefs: Preferences, estimatedHours: number | null): { score: number; reason: string } | null {
  if (job.job_type === 'fixed' && job.fixed_budget != null) {
    const b = job.fixed_budget;
    let score = 70;
    const reasons: string[] = [`Fixed budget $${b}`];
    if (prefs.min_budget != null) score = b >= prefs.min_budget ? 80 : clamp(80 * (b / prefs.min_budget));
    if (estimatedHours && estimatedHours > 0) {
      const implied = b / estimatedHours;
      reasons.push(`about $${Math.round(implied)}/hr for ~${Math.round(estimatedHours)}h`);
      const target = prefs.min_hourly_rate ?? 25;
      score = clamp((score + clamp((implied / target) * 85)) / 2);
    }
    return { score, reason: reasons.join(', ') };
  }
  if (job.job_type === 'hourly' && (job.hourly_max != null || job.hourly_min != null)) {
    const top = (job.hourly_max ?? job.hourly_min) as number;
    const target = prefs.min_hourly_rate ?? 25;
    return { score: clamp((top / target) * 80), reason: `Hourly up to $${top} vs target $${target}/hr` };
  }
  return null;
}

/** Client quality from real stats only. Returns null when no stats are available. */
export function clientQualityScore(client: NormalizedJob['client']): { score: number; reason: string } | null {
  const parts: { value: number; weight: number }[] = [];
  const reasons: string[] = [];
  if (client.rating != null) {
    parts.push({ value: (client.rating / 5) * 100, weight: 3 });
    reasons.push(`rating ${client.rating}`);
  }
  if (client.total_hires != null) {
    parts.push({ value: Math.min(100, 30 + client.total_hires * 7), weight: 2 });
    reasons.push(`${client.total_hires} hires`);
  }
  if (client.total_spent != null) {
    parts.push({ value: client.total_spent >= 10000 ? 100 : client.total_spent >= 1000 ? 80 : client.total_spent > 0 ? 60 : 35, weight: 2 });
    reasons.push(`$${Math.round(client.total_spent)} spent`);
  }
  if (client.hire_rate != null) {
    parts.push({ value: client.hire_rate, weight: 1 });
    reasons.push(`${client.hire_rate}% hire rate`);
  }
  if (client.payment_verified != null) {
    parts.push({ value: client.payment_verified ? 90 : 20, weight: 2 });
    reasons.push(client.payment_verified ? 'payment verified' : 'payment not verified');
  }
  if (!parts.length) return null;
  const total = parts.reduce((a, p) => a + p.value * p.weight, 0) / parts.reduce((a, p) => a + p.weight, 0);
  return { score: clamp(total), reason: reasons.join(', ') };
}

export function competitionScore(job: JobForScoring): { score: number; reason: string } | null {
  if (job.proposals_min == null && job.interviewing_count == null) return null;
  let score = NEUTRAL;
  const reasons: string[] = [];
  if (job.proposals_min != null) {
    const p = job.proposals_min;
    score = p < 5 ? 95 : p < 10 ? 80 : p < 20 ? 60 : p < 50 ? 35 : 15;
    reasons.push(`${job.proposals_max != null ? `${p}-${job.proposals_max}` : `${p}+`} proposals`);
  }
  if (job.interviewing_count != null) {
    score -= Math.min(30, job.interviewing_count * 8);
    reasons.push(`${job.interviewing_count} interviewing`);
  }
  return { score: clamp(score), reason: reasons.join(', ') };
}

/**
 * Combine deterministic signals with the AI analyst's qualitative judgements.
 * Missing information yields a neutral 50 with a note. It never forces a rejection.
 */
export function computeJobScore(
  job: JobForScoring,
  prefs: Preferences,
  ai: Pick<JobAnalysisOutput, 'skills_match' | 'demo_feasibility' | 'requirements_clarity' | 'budget_suitability' | 'estimated_hours'> | null,
  weightsInput: ScoringWeights = prefs.scoring_weights,
): ScoreResult {
  const weights = normaliseWeights(weightsInput);
  const notes: string[] = [];
  const raw = {} as Record<ScoreDimension, { score: number; source: ScoreSource; reason: string }>;

  const skills = skillsOverlap(job, prefs.skills);
  if (skills && ai) {
    raw.skills_match = {
      score: clamp(skills.score * 0.6 + ai.skills_match.score * 0.4),
      source: 'blended',
      reason: `Matched: ${skills.matched.join(', ') || 'none'}. ${ai.skills_match.reason}`.trim(),
    };
  } else if (skills) {
    raw.skills_match = { score: skills.score, source: 'data', reason: `Matched: ${skills.matched.join(', ') || 'none'}` };
  } else if (ai) {
    raw.skills_match = { score: ai.skills_match.score, source: 'ai', reason: ai.skills_match.reason };
  } else {
    raw.skills_match = { score: NEUTRAL, source: 'neutral', reason: 'No skills data to compare' };
  }

  const budget = budgetScore(job, prefs, ai?.estimated_hours ?? null);
  if (budget && ai) {
    raw.budget_suitability = { score: clamp(budget.score * 0.7 + ai.budget_suitability.score * 0.3), source: 'blended', reason: `${budget.reason}. ${ai.budget_suitability.reason}`.trim() };
  } else if (budget) {
    raw.budget_suitability = { score: budget.score, source: 'data', reason: budget.reason };
  } else {
    raw.budget_suitability = { score: NEUTRAL, source: 'neutral', reason: 'Budget not stated' };
    notes.push('Budget not stated, scored neutral');
  }

  raw.demo_feasibility = ai
    ? { score: ai.demo_feasibility.score, source: 'ai', reason: ai.demo_feasibility.reason }
    : { score: NEUTRAL, source: 'neutral', reason: 'Not assessed' };

  const client = clientQualityScore(job.client);
  if (client) raw.client_quality = { score: client.score, source: 'data', reason: client.reason };
  else {
    raw.client_quality = { score: NEUTRAL, source: 'neutral', reason: 'No client statistics available' };
    notes.push('Client statistics unavailable, scored neutral');
  }

  raw.requirements_clarity = ai
    ? { score: ai.requirements_clarity.score, source: 'ai', reason: ai.requirements_clarity.reason }
    : { score: NEUTRAL, source: 'neutral', reason: 'Not assessed' };

  const comp = competitionScore(job);
  if (comp) raw.competition = { score: comp.score, source: 'data', reason: comp.reason };
  else {
    raw.competition = { score: NEUTRAL, source: 'neutral', reason: 'Proposal count not available' };
    notes.push('Competition data unavailable, scored neutral');
  }

  const breakdown = {} as Record<ScoreDimension, DimensionScore>;
  let total = 0;
  for (const dim of SCORE_DIMENSIONS) {
    const r = raw[dim];
    const weighted = (r.score * weights[dim]) / 100;
    total += weighted;
    breakdown[dim] = { score: r.score, weight: Math.round(weights[dim] * 10) / 10, weighted: Math.round(weighted * 10) / 10, source: r.source, reason: r.reason };
  }
  return { total: clamp(total), breakdown, notes };
}

export type ScoreDecision = 'awaiting_approval' | 'shortlisted' | 'archived';

export function decideFromScore(score: number, prefs: Pick<Preferences, 'approval_threshold' | 'shortlist_threshold'>): ScoreDecision {
  if (score >= prefs.approval_threshold) return 'awaiting_approval';
  if (score >= prefs.shortlist_threshold) return 'shortlisted';
  return 'archived';
}
