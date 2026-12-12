import { z } from 'zod';
import { LLM_ROLES, NOTIFICATION_EVENTS } from './statuses';

export const DEFAULT_TIMEZONE = 'Asia/Karachi';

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
  max_jobs_per_search: z.number().int().min(1).max(30).default(20),
  max_analyses_per_day: z.number().int().min(1).max(500).default(60),
  max_demos_per_day: z.number().int().min(0).max(50).default(5),
  /** Cloudflare Pages free plan allows 500 deployments/month; keep a safety margin. */
  max_deployments_per_month: z.number().int().min(0).max(500).default(400),
  max_fix_iterations: z.number().int().min(0).max(10).default(3),
  max_deploy_fix_attempts: z.number().int().min(0).max(5).default(2),
  task_timeout_minutes: z.number().int().min(5).max(240).default(60),
  max_task_attempts: z.number().int().min(1).max(5).default(2),

  // ---- Upwork safety governor ------------------------------------------------
  // Keeps usage at a normal, human pace so it never resembles bulk access, monitoring or
  // spam (API & MCP Terms §3.5, §4.1, §7; bots policy). Each limit has a hard ceiling that
  // cannot be raised from Settings.
  max_upwork_searches_per_day: z.number().int().min(1).max(12).default(6),
  min_minutes_between_searches: z.number().int().min(10).max(240).default(15),
  max_upwork_calls_per_day: z.number().int().min(10).max(120).default(60),
  max_job_fetches_per_day: z.number().int().min(1).max(40).default(25),
  upwork_call_spacing_seconds: z.number().int().min(3).max(60).default(4),
  max_proposals_per_day: z.number().int().min(1).max(25).default(10),
  submissions_warning_per_day: z.number().int().min(1).max(40).default(15),
});

/** Hard ceilings, shown in Settings so the limits are explainable. */
export const UPWORK_SAFETY_CEILINGS = {
  max_upwork_searches_per_day: 12,
  min_minutes_between_searches: 10,
  max_upwork_calls_per_day: 120,
  max_job_fetches_per_day: 40,
  upwork_call_spacing_seconds: 3,
  max_proposals_per_day: 25,
  submissions_warning_per_day: 40,
} as const;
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
    /**
     * Where jobs come from when you run a search:
     *  best_match  - Upwork's own "Best Matches" feed for your profile (Upwork ranks it, not us)
     *  most_recent - Upwork's "Most Recent" feed matched to your profile
     *  keywords    - your keywords below
     */
    search_mode: z.enum(['best_match', 'most_recent', 'keywords']).default('best_match'),
    /** Open each result on Upwork and drop jobs you can't apply to or already applied to. */
    only_jobs_i_can_apply: z.boolean().default(true),
    /** Off (default): every job Upwork returns is shown; the filters below only add notes. On: jobs that break a filter are hidden. */
    filter_jobs: z.boolean().default(false),
    search_keywords: stringList(),
    /** If set, a job must mention at least one of these terms, or it is hidden (e.g. AI terms for an AI-only niche). */
    require_any_keywords: stringList(),
    /** How the analyst and proposal writer describe you, e.g. "AI engineer and full-stack developer". */
    freelancer_role: z.string().trim().max(120).default('AI engineer and full-stack developer'),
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
    /** Hide jobs where the client is already interviewing at least one freelancer. */
    exclude_if_interviewing: z.boolean().default(true),
    experience_levels: z.array(z.enum(['entry', 'intermediate', 'expert'])).default([]),
    max_job_age_hours: z.number().int().min(1).max(24 * 60).nullable().default(72),
    website_types: stringList(),
    unwanted_project_types: stringList(),
    timezone: z.string().min(1).default(DEFAULT_TIMEZONE),
    ai_models: AiModelConfigSchema.default(DEFAULT_AI_MODELS),
    usage_limits: UsageLimitsSchema.default(DEFAULT_USAGE_LIMITS),
    telegram_enabled: z.boolean().default(false),
    telegram_chat_id: z.string().trim().max(64).regex(/^-?\d*$/, 'Telegram chat IDs are numeric').default(''),
    notify_events: z.array(z.enum(NOTIFICATION_EVENTS)).default([...NOTIFICATION_EVENTS]),
    dashboard_url: z.string().trim().max(300).default(''),
    freelancer_name: z.string().trim().max(100).default(''),
    /** Upwork API & MCP Terms §9.7: disclose AI-assisted content. Adds one short line to proposal drafts. */
    proposal_ai_disclosure: z.boolean().default(true),
  })
  .refine((p) => p.min_budget == null || p.max_budget == null || p.min_budget <= p.max_budget, {
    message: 'Minimum budget must be less than or equal to maximum budget',
    path: ['min_budget'],
  })
  ;
export type Preferences = z.infer<typeof PreferencesSchema>;

/** AI specialist niche: voice agents & voice cloning, AI chatbots & RAG, full AI apps & SaaS. */
export const AI_PRESET = {
  search_mode: 'keywords',
  search_keywords: ['AI voice agent', 'voice cloning', 'AI chatbot', 'RAG chatbot', 'LLM app', 'AI SaaS MVP'],
  require_any_keywords: [
    'AI', 'artificial intelligence', 'LLM', 'GPT', 'ChatGPT', 'OpenAI', 'Claude', 'Anthropic', 'Gemini', 'chatbot', 'chat bot',
    'RAG', 'retrieval', 'vector database', 'embeddings', 'LangChain', 'LlamaIndex', 'voice agent', 'voice assistant',
    'voice cloning', 'voice clone', 'text-to-speech', 'TTS', 'speech-to-text', 'Whisper', 'ElevenLabs', 'Vapi', 'Retell',
    'LiveKit', 'Pipecat', 'AI agent', 'machine learning', 'NLP',
  ],
  exclude_keywords: ['voice over', 'voiceover', 'voice actor', 'voice talent', 'data annotation', 'data labeling'],
  skills: [
    'Python', 'FastAPI', 'LLM', 'OpenAI API', 'Claude API', 'Gemini API', 'RAG', 'LangChain', 'Vector databases',
    'Voice cloning', 'Text-to-speech', 'Speech-to-text', 'Pipecat', 'Next.js', 'React', 'TypeScript',
  ],
  website_types: ['Voice assistants & AI calling agents', 'Voice cloning / TTS', 'AI chatbots', 'RAG / document Q&A', 'AI SaaS MVPs', 'LLM API integrations'],
  unwanted_project_types: ['Data entry', 'Voice over recording', 'Logo design', 'Video editing only'],
  min_budget: 200,
  min_hourly_rate: 15,
  freelancer_role: 'AI engineer and full-stack developer (voice agents, voice cloning, chatbots & RAG, AI apps)',
} satisfies Partial<Preferences>;

export const DEFAULT_PREFERENCES: Preferences = PreferencesSchema.parse({ ...AI_PRESET });

export function modelForRole(config: AiModelConfig, role: (typeof LLM_ROLES)[number]): string {
  const override = config.role_models[role];
  return override && override.trim() ? override.trim() : config.default_model;
}
