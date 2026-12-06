import { z } from 'zod';

/** Upwork job "ciphertext" ids look like ~01abc123... (hex after the ~0 prefix). */
const UPWORK_ID_RE = /~0[0-9a-f]{8,40}/i;

export function extractUpworkJobId(input: string | null | undefined): string | null {
  if (!input) return null;
  const match = input.match(UPWORK_ID_RE);
  return match ? match[0].toLowerCase() : null;
}

/**
 * Canonical form used for duplicate prevention.
 * Upwork job URLs come in several shapes (slugged, /freelance-jobs/apply/, tracking
 * query strings). When an id is present we reduce to https://www.upwork.com/jobs/<id>.
 * Otherwise we strip query/hash/trailing slash and lowercase the host.
 */
export function canonicalJobUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const id = extractUpworkJobId(trimmed);
  if (id) return `https://www.upwork.com/jobs/${id}`;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const path = url.pathname.replace(/\/+$/, '');
    return `https://${url.hostname.toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

export function isUpworkUrl(input: string): boolean {
  try {
    const host = new URL(input).hostname.toLowerCase();
    return host === 'upwork.com' || host.endsWith('.upwork.com');
  } catch {
    return false;
  }
}

/**
 * Client data. Every field is optional/nullable: we store only what the source
 * actually provided and never fill gaps with guesses.
 */
export const ClientInfoSchema = z
  .object({
    name: z.string().nullable().optional(),
    country: z.string().nullable().optional(),
    city: z.string().nullable().optional(),
    rating: z.number().min(0).max(5).nullable().optional(),
    reviews_count: z.number().int().min(0).nullable().optional(),
    total_spent: z.number().min(0).nullable().optional(),
    total_hires: z.number().int().min(0).nullable().optional(),
    jobs_posted: z.number().int().min(0).nullable().optional(),
    hire_rate: z.number().min(0).max(100).nullable().optional(),
    open_jobs: z.number().int().min(0).nullable().optional(),
    payment_verified: z.boolean().nullable().optional(),
    member_since: z.string().nullable().optional(),
    avg_hourly_rate_paid: z.number().min(0).nullable().optional(),
    company_size: z.string().nullable().optional(),
    industry: z.string().nullable().optional(),
  })
  .partial();
export type ClientInfo = z.infer<typeof ClientInfoSchema>;

export const JobTypeSchema = z.enum(['fixed', 'hourly', 'unknown']);
export type JobType = z.infer<typeof JobTypeSchema>;

export const ExperienceLevelSchema = z.enum(['entry', 'intermediate', 'expert']);
export type ExperienceLevel = z.infer<typeof ExperienceLevelSchema>;

export const NormalizedJobSchema = z.object({
  upwork_job_id: z.string().max(64).nullable(),
  url: z.string().url().max(2000).nullable(),
  title: z.string().trim().min(1).max(500),
  description: z.string().max(50000).default(''),
  job_type: JobTypeSchema.default('unknown'),
  fixed_budget: z.number().min(0).nullable().default(null),
  hourly_min: z.number().min(0).nullable().default(null),
  hourly_max: z.number().min(0).nullable().default(null),
  currency: z.string().max(8).default('USD'),
  experience_level: ExperienceLevelSchema.nullable().default(null),
  skills: z.array(z.string().max(120)).max(100).default([]),
  category: z.string().max(200).nullable().default(null),
  duration: z.string().max(200).nullable().default(null),
  workload: z.string().max(200).nullable().default(null),
  client: ClientInfoSchema.default({}),
  proposals_text: z.string().max(100).nullable().default(null),
  proposals_min: z.number().int().min(0).nullable().default(null),
  proposals_max: z.number().int().min(0).nullable().default(null),
  interviewing_count: z.number().int().min(0).nullable().default(null),
  invites_sent: z.number().int().min(0).nullable().default(null),
  posted_at: z.string().datetime({ offset: true }).nullable().default(null),
  source: z.enum(['upwork_mcp', 'manual']),
  source_data: z.unknown().optional(),
});
export type NormalizedJob = z.infer<typeof NormalizedJobSchema>;

/** Parse Upwork's proposal ranges like "Less than 5", "5 to 10", "20 to 50", "50+". */
export function parseProposalRange(text: string | null | undefined): { min: number | null; max: number | null } {
  if (!text) return { min: null, max: null };
  const t = text.toLowerCase().trim();
  let m = t.match(/(?:less|fewer) than\s*(\d+)/);
  if (m) return { min: 0, max: Number(m[1]) - 1 };
  m = t.match(/(\d+)\s*(?:to|-|–)\s*(\d+)/);
  if (m) return { min: Number(m[1]), max: Number(m[2]) };
  m = t.match(/(\d+)\s*\+/);
  if (m) return { min: Number(m[1]), max: null };
  m = t.match(/^(\d+)$/);
  if (m) return { min: Number(m[1]), max: Number(m[1]) };
  return { min: null, max: null };
}

export function formatBudget(job: {
  job_type: JobType | string;
  fixed_budget?: number | null;
  hourly_min?: number | null;
  hourly_max?: number | null;
  currency?: string | null;
}): string {
  const cur = job.currency && job.currency !== 'USD' ? `${job.currency} ` : '$';
  if (job.job_type === 'fixed' && job.fixed_budget != null) return `${cur}${job.fixed_budget.toLocaleString('en-US')} fixed`;
  if (job.job_type === 'hourly') {
    if (job.hourly_min != null && job.hourly_max != null) return `${cur}${job.hourly_min}–${job.hourly_max}/hr`;
    if (job.hourly_min != null) return `${cur}${job.hourly_min}+/hr`;
    if (job.hourly_max != null) return `up to ${cur}${job.hourly_max}/hr`;
    return 'Hourly (rate not stated)';
  }
  if (job.job_type === 'fixed') return 'Fixed (budget not stated)';
  return 'Budget not stated';
}

/**
 * Deterministic bid when the model gives none: the posted fixed budget, the top of
 * the posted hourly range, or estimated hours x minimum rate. Null if nothing is known.
 */
export function fallbackBid(
  job: { job_type: JobType | string; fixed_budget?: number | null; hourly_min?: number | null; hourly_max?: number | null },
  estimatedHours: number | null,
  minHourlyRate: number | null,
): number | null {
  if (job.job_type === 'fixed' && job.fixed_budget != null) return job.fixed_budget;
  if (job.job_type === 'hourly') return job.hourly_max ?? job.hourly_min ?? minHourlyRate ?? null;
  if (estimatedHours && minHourlyRate) return Math.round(estimatedHours * minHourlyRate);
  return null;
}
