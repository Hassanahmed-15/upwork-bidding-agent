import type { NormalizedJob } from './jobs';
import type { Preferences } from './preferences';

export interface FilterResult {
  /** True when filtering is on and known job data contradicts an explicit preference. */
  excluded: boolean;
  /** Human-readable reasons for exclusion (known data that violates a preference). */
  violations: string[];
  /** Preferences that could not be checked because the job data is missing. Never a reason to exclude. */
  unknowns: string[];
}

type JobLike = Pick<
  NormalizedJob,
  | 'title'
  | 'description'
  | 'job_type'
  | 'fixed_budget'
  | 'hourly_min'
  | 'hourly_max'
  | 'experience_level'
  | 'client'
  | 'proposals_min'
  | 'interviewing_count'
  | 'posted_at'
  | 'skills'
  | 'category'
>;

let regionNames: Intl.DisplayNames | null = null;
try {
  regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {
  regionNames = null;
}

/** Lower-case country name; ISO codes like "IN" / "PK" become "india" / "pakistan". */
export function canonicalCountry(value: string): string {
  const t = value.trim();
  if (/^[A-Za-z]{2}$/.test(t) && regionNames) {
    try {
      const name = regionNames.of(t.toUpperCase());
      if (name) return name.toLowerCase();
    } catch {
      /* not a region code */
    }
  }
  return t.toLowerCase().replace(/\s+/g, ' ');
}

function containsTerm(haystack: string, term: string): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return false;
  // Word-boundary match for simple words; substring match for phrases with symbols (e.g. "next.js").
  if (/^[a-z0-9 ]+$/.test(t)) {
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+');
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(haystack);
  }
  return haystack.toLowerCase().includes(t);
}

export function jobText(job: Pick<NormalizedJob, 'title' | 'description' | 'skills' | 'category'>): string {
  return [job.title, job.description, job.skills.join(' '), job.category ?? ''].join('\n');
}

/**
 * Deterministic preference filter applied before spending any LLM time.
 * Only known data can exclude a job. Missing data is reported in `unknowns`.
 */
export function applyPreferenceFilters(job: JobLike, prefs: Preferences, now: Date = new Date()): FilterResult {
  const violations: string[] = [];
  const unknowns: string[] = [];
  const text = jobText(job);

  for (const kw of prefs.exclude_keywords) {
    if (containsTerm(text, kw)) violations.push(`Contains excluded keyword "${kw}"`);
  }
  if (prefs.require_any_keywords.length && !prefs.require_any_keywords.some((kw) => containsTerm(text, kw))) {
    violations.push(`Doesn't mention any of your required terms (${prefs.require_any_keywords.slice(0, 4).join(', ')}…)`);
  }
  for (const kind of prefs.unwanted_project_types) {
    if (containsTerm(text, kind)) violations.push(`Matches unwanted project type "${kind}"`);
  }

  const country = job.client?.country?.trim();
  if (prefs.excluded_countries.length) {
    if (!country) unknowns.push('Client country not available');
    else if (prefs.excluded_countries.some((c) => canonicalCountry(c) === canonicalCountry(country))) {
      violations.push(`Client country "${country}" is excluded`);
    }
  }

  if (prefs.job_type_preference !== 'any') {
    if (job.job_type === 'unknown') unknowns.push('Job type (fixed/hourly) not available');
    else if (job.job_type !== prefs.job_type_preference) {
      violations.push(`Job is ${job.job_type}, preference is ${prefs.job_type_preference}`);
    }
  }

  if (job.job_type === 'fixed') {
    if (job.fixed_budget == null) {
      if (prefs.min_budget != null || prefs.max_budget != null) unknowns.push('Fixed budget not stated');
    } else {
      if (prefs.min_budget != null && job.fixed_budget < prefs.min_budget) {
        violations.push(`Budget $${job.fixed_budget} is below minimum $${prefs.min_budget}`);
      }
      if (prefs.max_budget != null && job.fixed_budget > prefs.max_budget) {
        violations.push(`Budget $${job.fixed_budget} is above maximum $${prefs.max_budget}`);
      }
    }
  } else if (job.job_type === 'hourly' && prefs.min_hourly_rate != null) {
    const top = job.hourly_max ?? job.hourly_min;
    if (top == null) unknowns.push('Hourly rate not stated');
    else if (top < prefs.min_hourly_rate) violations.push(`Hourly rate up to $${top} is below minimum $${prefs.min_hourly_rate}`);
  }

  if (prefs.min_client_rating != null) {
    const rating = job.client?.rating;
    if (rating == null) unknowns.push('Client rating not available');
    else if (rating < prefs.min_client_rating) violations.push(`Client rating ${rating} is below ${prefs.min_client_rating}`);
  }

  if (prefs.min_client_hires != null) {
    const hires = job.client?.total_hires;
    if (hires == null) unknowns.push('Client hiring history not available');
    else if (hires < prefs.min_client_hires) violations.push(`Client has ${hires} hires, minimum is ${prefs.min_client_hires}`);
  }

  if (prefs.require_payment_verified) {
    const verified = job.client?.payment_verified;
    if (verified == null) unknowns.push('Payment verification status not available');
    else if (!verified) violations.push('Client payment method is not verified');
  }

  if (prefs.max_proposals != null) {
    if (job.proposals_min == null) unknowns.push('Proposal count not available');
    else if (job.proposals_min > prefs.max_proposals) {
      violations.push(`At least ${job.proposals_min} proposals already, maximum is ${prefs.max_proposals}`);
    }
  }

  if (prefs.exclude_if_interviewing) {
    if (job.interviewing_count == null) unknowns.push('Interview count not available');
    else if (job.interviewing_count > 0) {
      violations.push(`Client is already interviewing ${job.interviewing_count} freelancer${job.interviewing_count === 1 ? '' : 's'}`);
    }
  }

  if (prefs.experience_levels.length) {
    if (!job.experience_level) unknowns.push('Experience level not available');
    else if (!prefs.experience_levels.includes(job.experience_level)) {
      violations.push(`Experience level "${job.experience_level}" not in preferences`);
    }
  }

  if (prefs.max_job_age_hours != null) {
    if (!job.posted_at) unknowns.push('Posting date not available');
    else {
      const ageHours = (now.getTime() - new Date(job.posted_at).getTime()) / 3_600_000;
      if (ageHours > prefs.max_job_age_hours) {
        violations.push(`Posted ${Math.round(ageHours)}h ago, maximum age is ${prefs.max_job_age_hours}h`);
      }
    }
  }

  return { excluded: prefs.filter_jobs && violations.length > 0, violations, unknowns };
}
