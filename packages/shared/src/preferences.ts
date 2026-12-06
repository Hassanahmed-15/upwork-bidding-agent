import { z } from 'zod';
import { LLM_ROLES, NOTIFICATION_EVENTS } from './statuses';

export const DEFAULT_TIMEZONE = 'Asia/Karachi';

export const SCORE_DIMENSIONS = [
  'skills_match',
  'budget_suitability',
  'demo_feasibility',
  'client_quality',
  'requirements_clarity',
  'competition',
] as const;
export type ScoreDimension = (typeof SCORE_DIMENSIONS)[number];

export const ScoringWeightsSchema = z.object({
  skills_match: z.number().min(0).max(100),
  budget_suitability: z.number().min(0).max(100),
  demo_feasibility: z.number().min(0).max(100),
  client_quality: z.number().min(0).max(100),
  requirements_clarity: z.number().min(0).max(100),
  competition: z.number().min(0).max(100),
});
export type ScoringWeights = z.infer<typeof ScoringWeightsSchema>;

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  skills_match: 25,
  budget_suitability: 20,
  demo_feasibility: 20,
  client_quality: 15,
  requirements_clarity: 10,
  competition: 10,
};

const modelName = z
  .string()
  .trim()
  .max(120)
  .regex(/^[a-zA-Z0-9._:/-]*$/, 'Model names may only contain letters, digits and . _ : / -');

export const AiModelConfigSchema = z.object({
  /** Model used for any role without an override. */
  default_model: modelName.min(1),
  /** Per-role overrides; empty string means "use default_model". */
  role_models: z.partialRecord(z.enum(LLM_ROLES), modelName).default({}),
  temperature: z.number().min(0).max(2).default(0.3),
  context_window: z.number().int().min(2048).max(262144).default(16384),
  /** Optional vision model for screenshot review during QA (e.g. qwen2.5vl:7b). Empty disables it. */
  vision_model: modelName.default(''),
});
export type AiModelConfig = z.infer<typeof AiModelConfigSchema>;

export const UsageLimitsSchema = z.object({
  max_jobs_per_search: z.number().int().min(1).max(100).default(20),
  max_analyses_per_day: z.number().int().min(1).max(500).default(60),
  max_demos_per_day: z.number().int().min(0).max(50).default(5),
  /** Cloudflare Pages free plan allows 500 deployments/month; keep a safety margin. */
  max_deployments_per_month: z.number().int().min(0).max(500).default(400),
  max_fix_iterations: z.number().int().min(0).max(10).default(3),
  max_deploy_fix_attempts: z.number().int().min(0).max(5).default(2),
  task_timeout_minutes: z.number().int().min(5).max(240).default(60),
  max_task_attempts: z.number().int().min(1).max(5).default(2),
});
export type UsageLimits = z.infer<typeof UsageLimitsSchema>;

export const DEFAULT_MODEL = 'qwen3.5:9b';

export const DEFAULT_AI_MODELS: AiModelConfig = {
  default_model: DEFAULT_MODEL,
  role_models: {},
  temperature: 0.3,
  context_window: 16384,
  vision_model: '',
};

export const DEFAULT_USAGE_LIMITS: UsageLimits = UsageLimitsSchema.parse({});

const stringList = (max = 100) => z.array(z.string().trim().min(1).max(200)).max(max).default([]);

export const PreferencesSchema = z
  .object({
    search_keywords: stringList(),
    exclude_keywords: stringList(),
    skills: stringList(),
    preferred_categories: stringList(),
    min_budget: z.number().min(0).nullable().default(null),
    max_budget: z.number().min(0).nullable().default(null),
    min_hourly_rate: z.number().min(0).nullable().default(null),
    job_type_preference: z.enum(['any', 'fixed', 'hourly']).default('any'),
    min_client_rating: z.number().min(0).max(5).nullable().default(null),
    min_client_hires: z.number().int().min(0).nullable().default(null),
    require_payment_verified: z.boolean().default(false),
    excluded_countries: stringList(250),
    max_proposals: z.number().int().min(0).nullable().default(null),
    experience_levels: z.array(z.enum(['entry', 'intermediate', 'expert'])).default([]),
    max_job_age_hours: z.number().int().min(1).max(24 * 60).nullable().default(72),
    website_types: stringList(),
    unwanted_project_types: stringList(),
    scoring_weights: ScoringWeightsSchema.default(DEFAULT_SCORING_WEIGHTS),
    approval_threshold: z.number().int().min(0).max(100).default(70),
    shortlist_threshold: z.number().int().min(0).max(100).default(50),
    timezone: z.string().min(1).default(DEFAULT_TIMEZONE),
    ai_models: AiModelConfigSchema.default(DEFAULT_AI_MODELS),
    usage_limits: UsageLimitsSchema.default(DEFAULT_USAGE_LIMITS),
    telegram_enabled: z.boolean().default(false),
    telegram_chat_id: z.string().trim().max(64).regex(/^-?\d*$/, 'Telegram chat IDs are numeric').default(''),
    notify_events: z.array(z.enum(NOTIFICATION_EVENTS)).default([...NOTIFICATION_EVENTS]),
    dashboard_url: z.string().trim().max(300).default(''),
    freelancer_name: z.string().trim().max(100).default(''),
  })
  .refine((p) => p.min_budget == null || p.max_budget == null || p.min_budget <= p.max_budget, {
    message: 'Minimum budget must be less than or equal to maximum budget',
    path: ['min_budget'],
  })
  .refine((p) => p.shortlist_threshold <= p.approval_threshold, {
    message: 'Shortlist threshold must not exceed the approval threshold',
    path: ['shortlist_threshold'],
  });
export type Preferences = z.infer<typeof PreferencesSchema>;

export const DEFAULT_PREFERENCES: Preferences = PreferencesSchema.parse({
  search_keywords: ['website', 'landing page', 'Next.js', 'React', 'web app'],
  skills: ['Next.js', 'React', 'TypeScript', 'Tailwind CSS', 'JavaScript', 'Responsive Design', 'Wix', 'Landing Page'],
  website_types: ['Business websites', 'Landing pages', 'Portfolio sites', 'Restaurant sites', 'SaaS marketing sites', 'Web apps'],
  unwanted_project_types: ['Data entry', 'Mobile app only', 'Blockchain smart contracts'],
});

/** Normalise weights so they sum to 100 (all-zero falls back to defaults). */
export function normaliseWeights(weights: ScoringWeights): ScoringWeights {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  if (total <= 0) return { ...DEFAULT_SCORING_WEIGHTS };
  const out = {} as ScoringWeights;
  for (const key of Object.keys(weights) as (keyof ScoringWeights)[]) {
    out[key] = (weights[key] / total) * 100;
  }
  return out;
}

export function modelForRole(config: AiModelConfig, role: (typeof LLM_ROLES)[number]): string {
  const override = config.role_models[role];
  return override && override.trim() ? override.trim() : config.default_model;
}
