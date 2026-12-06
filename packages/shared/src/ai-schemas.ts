import { z } from 'zod';

/**
 * Schemas for structured LLM output. They are deliberately lenient (defaults,
 * coercion, clamping) because small local models are not perfectly reliable.
 * They are converted to JSON Schema and passed to Ollama's `format` parameter.
 */

const clampScore = z.coerce.number().transform((n) => Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 50))));
/** Bounded text/list helpers: the bounds become maxLength/maxItems in the JSON Schema,
 * which Ollama's grammar enforces, so small models can't loop inside a field. */
const text = (max: number) => z.string().max(max);
const strList = z.array(z.string().max(200)).max(8).default([]);

export const DimensionAssessmentSchema = z.object({
  score: clampScore,
  reason: text(300).default(''),
});

export const JobAnalysisOutputSchema = z.object({
  client_wants: text(600).describe('Plain-English summary of what the client actually wants'),
  required_pages: strList.describe('Pages or screens the deliverable needs'),
  features: strList.describe('Functional features and interactions'),
  technical_requirements: strList.describe('Explicit tech, platforms, integrations'),
  difficulty: z.enum(['low', 'medium', 'high', 'very_high']).catch('medium'),
  estimated_hours: z.coerce.number().nullable().catch(null),
  estimated_time: text(80).default(''),
  demo_recommended: z.coerce.boolean().default(false),
  demo_reason: text(300).default(''),
  risks: strList,
  missing_information: strList,
  suggested_bid_amount: z.coerce.number().nullable().catch(null),
  suggested_bid_type: z.enum(['fixed', 'hourly']).catch('fixed'),
  suggested_bid_rationale: text(300).default(''),
  suggested_timeline: text(80).default(''),
  fit_summary: text(500).default('').describe('Why the freelancer is or is not a good fit'),
  skills_match: DimensionAssessmentSchema,
  demo_feasibility: DimensionAssessmentSchema,
  requirements_clarity: DimensionAssessmentSchema,
  budget_suitability: DimensionAssessmentSchema,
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
