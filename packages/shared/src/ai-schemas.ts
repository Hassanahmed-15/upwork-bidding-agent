import { z } from 'zod';

/**
 * Schemas for structured LLM output. They are deliberately lenient (defaults,
 * coercion, clamping) because small local models are not perfectly reliable.
 * They are converted to JSON Schema and passed to Ollama's `format` parameter.
 */

/** Bounded text/list helpers: the bounds become maxLength/maxItems in the JSON Schema,
 * which Ollama's grammar enforces, so small models can't loop inside a field. */
const text = (max: number) => z.string().max(max);
const strList = z.array(z.string().max(200)).max(8).default([]);

/**
 * Job brief for ONE job the user picked. Upwork API & MCP Terms §5.9 prohibit an Agent
 * from "independently selecting, ranking, scoring, or recommending among ... postings"
 * using criteria it determines, so this is a factual breakdown: no score, no fit verdict,
 * no recommendation. The user decides.
 */
export const JobBriefSchema = z.object({
  client_wants: text(600).describe('Plain-English summary of what the client is asking for'),
  required_pages: strList.describe('Pages or screens the deliverable needs'),
  features: strList.describe('Functional features and interactions'),
  technical_requirements: strList.describe('Explicit tech, platforms, integrations'),
  difficulty: z.enum(['low', 'medium', 'high', 'very_high']).catch('medium'),
  estimated_hours: z.coerce.number().nullable().catch(null),
  estimated_time: text(80).default(''),
  risks: strList,
  missing_information: strList,
  suggested_bid_amount: z.coerce.number().nullable().catch(null),
  suggested_bid_type: z.enum(['fixed', 'hourly']).catch('fixed'),
  suggested_bid_rationale: text(300).default(''),
  suggested_timeline: text(80).default(''),
  demo_notes: text(300).default('').describe('What a front-end demo of this job could show (description only, no recommendation)'),
});

/** Stored analysis. Legacy score/verdict fields are optional so analyses saved before the change still render. */
const legacyDimension = z.object({ score: z.number(), reason: z.string().default('') });
export const JobAnalysisOutputSchema = JobBriefSchema.extend({
  demo_recommended: z.boolean().optional(),
  demo_reason: z.string().optional(),
  fit_summary: z.string().optional(),
  skills_match: legacyDimension.optional(),
  demo_feasibility: legacyDimension.optional(),
  requirements_clarity: legacyDimension.optional(),
  budget_suitability: legacyDimension.optional(),
});
export type JobAnalysisOutput = z.infer<typeof JobAnalysisOutputSchema>;

export const ClientAnalysisOutputSchema = z.object({
  summary: text(500).default(''),
  positive_signals: strList,
  red_flags: strList,
  communication_style: text(80).default(''),
});
export type ClientAnalysisOutput = z.infer<typeof ClientAnalysisOutputSchema>;

export const DemoSectionSchema = z.object({
  id: text(40).default('section'),
  kind: z
    .enum([
      'hero',
      'features',
      'services',
      'about',
      'gallery',
      'testimonials',
      'pricing',
      'faq',
      'cta',
      'contact',
      'stats',
      'team',
      'menu',
      'listing',
      'dashboard',
      'form',
      'timeline',
      'ai_chat',
      'ai_generator',
      'ai_voice',
      'app',
      'custom',
    ])
    .catch('custom'),
  heading: text(100).default(''),
  description: text(240).default(''),
});

export const DemoPageSchema = z.object({
  path: z
    .string()
    .transform((p) => {
      const clean = ('/' + p.trim().replace(/^\/+/, '')).toLowerCase().replace(/[^a-z0-9/-]/g, '-').replace(/\/+$/, '');
      return clean === '' ? '/' : clean;
    }),
  title: text(40).default('Page'),
  purpose: text(200).default(''),
  sections: z.array(DemoSectionSchema).max(7).default([]),
});

export const DemoPlanSchema = z.object({
  project_name: text(80).default('Demo'),
  brand_name: text(60).default('Demo'),
  tagline: text(100).default(''),
  site_type: text(60).default('website'),
  /** website: a marketing/business site. ai_saas: an AI product with a working app preview. */
  demo_kind: z.enum(['website', 'ai_saas']).catch('website'),
  /** Working AI features to include (real AI on Cloudflare Workers AI, with prepared fallback answers). */
  ai_features: z.array(z.enum(['chat_assistant', 'generator', 'voice_assistant', 'app']).catch('chat_assistant')).max(4).default([]),
  /** What the AI does for this business or product, in one or two sentences. */
  ai_purpose: z.string().transform((v) => v.trim().slice(0, 300)).catch(''),
  stack: z.enum(['nextjs', 'static-html']).catch('nextjs'),
  stack_reason: text(240).default(''),
  theme: z.enum(['light', 'dark']).catch('light'),
  primary_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .catch('#4f46e5'),
  accent_color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .catch('#f59e0b'),
  font_style: z.enum(['modern-sans', 'elegant-serif', 'geometric', 'friendly-rounded']).catch('modern-sans'),
  tone: text(60).default('professional'),
  pages: z.array(DemoPageSchema).min(1).max(5),
  interactions: z
    .array(z.object({ name: text(60), description: text(300).default(''), page: text(40).default('/') }))
    .max(2)
    .default([]),
  image_queries: strList.describe('2-6 short stock-photo search queries relevant to the business'),
  content_notes: text(400).default(''),
  acceptance_checks: strList.describe('Concrete things QA should verify'),
});
export type DemoPlan = z.infer<typeof DemoPlanSchema>;

export const GeneratedFileSchema = z.object({
  path: z.string(),
  content: z.string(),
});

export const QaReviewOutputSchema = z.object({
  issues: z
    .array(
      z.object({
        severity: z.enum(['critical', 'major', 'minor']).catch('minor'),
        page: text(40).default('/'),
        description: text(300),
        suggested_fix: text(300).default(''),
        file_hint: text(80).default(''),
      }),
    )
    .max(10)
    .default([]),
  summary: text(400).default(''),
});
export type QaReviewOutput = z.infer<typeof QaReviewOutputSchema>;

export const ProposalOutputSchema = z.object({
  proposal: text(2200),
  portfolio_urls: strList,
  suggested_bid_amount: z.coerce.number().nullable().catch(null),
  suggested_bid_type: z.enum(['fixed', 'hourly']).catch('fixed'),
  suggested_timeline: text(80).default(''),
  closing_question: text(200).default(''),
});
export type ProposalOutput = z.infer<typeof ProposalOutputSchema>;

export const DIFFICULTY_LABELS: Record<JobAnalysisOutput['difficulty'], string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  very_high: 'Very high',
};
