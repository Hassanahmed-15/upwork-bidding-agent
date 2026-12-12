/**
 * Content writer: turns the demo plan into validated page content JSON that the
 * template's blocks render. The LLM writes copy; code enforces structure, links,
 * icons and image keys.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { DemoPlan } from '@uba/shared';
import { llmOpts, type AgentContext, type RunHandle } from '../core/context';
import { TEMPLATES_DIR } from '../core/config';
import { logger } from '../core/log';
import { PROMPTS, wrapUntrusted } from '../llm/prompts';
import { hashString } from './theme';
import { postFragments, properNames, scrubDeep } from './privacy';

const log = logger('content');

const s = (max: number) => z.string().max(max * 3).transform((v) => v.trim().slice(0, max));
const optS = (max: number) => s(max).optional().catch(undefined);

const LinkSchema = z.object({ label: s(40), href: s(200) });
const ItemSchema = z.object({
  title: s(120),
  description: optS(400),
  icon: optS(40),
  image: optS(20),
  price: optS(30),
  period: optS(20),
  meta: optS(80),
  tag: optS(40),
  rating: z.coerce.number().min(1).max(5).optional().catch(undefined),
  value: optS(20),
  label: optS(60),
  features: z.array(s(100)).max(8).optional().catch(undefined),
  highlighted: z.coerce.boolean().optional().catch(undefined),
});
const FieldSchema = z.object({
  name: z.string().transform((v) => v.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40) || 'field'),
  label: s(60),
  type: z.enum(['text', 'email', 'tel', 'textarea', 'select', 'date', 'number', 'time']).catch('text'),
  options: z.array(s(60)).max(12).optional().catch(undefined),
  required: z.coerce.boolean().optional().catch(undefined),
  placeholder: optS(80),
});
export const SectionContentSchema = z.object({
  eyebrow: optS(60),
  heading: s(120),
  subheading: optS(300),
  body: optS(800),
  image: optS(20),
  variant: optS(20),
  cta: LinkSchema.optional().catch(undefined),
  secondary_cta: LinkSchema.optional().catch(undefined),
  items: z.array(ItemSchema).max(12).default([]),
  fields: z.array(FieldSchema).max(10).optional().catch(undefined),
  submit_label: optS(40),
  success_message: optS(160),
});
export type SectionContent = z.infer<typeof SectionContentSchema>;

const PageContentSchema = z.object({
  description: s(200).default(''),
  sections: z.array(SectionContentSchema).min(1).max(8),
});

export const SiteMetaSchema = z.object({
  tagline: s(80),
  description: s(200),
  footer_blurb: s(240),
  nav_cta_label: s(30).default('Get in touch'),
  address: optS(120),
  hours: optS(80),
});

export interface RenderedSection extends SectionContent {
  id: string;
  kind: DemoPlan['pages'][number]['sections'][number]['kind'];
  custom_component?: string;
}
export interface RenderedPage {
  path: string;
  title: string;
  description: string;
  sections: RenderedSection[];
}

let iconCache: string[] | null = null;
export function allowedIcons(): string[] {
  if (iconCache) return iconCache;
  const src = readFileSync(join(TEMPLATES_DIR, 'demo-nextjs', 'components', 'Icon.tsx'), 'utf8');
  const block = src.split('export const ICONS')[1] ?? '';
  iconCache = [...block.matchAll(/^\s+([A-Z][A-Za-z0-9]+),$/gm)].map((m) => m[1]!);
  return iconCache;
}

const ITEM_GUIDE: Record<string, string> = {
  hero: 'items: 0-3 stats {title, value, label} (e.g. value "4.9/5", label "Average rating"). Provide cta and secondary_cta.',
  features: 'items: 3-6 {title, description, icon}.',
  services: 'items: 3-6 {title, description, icon, price?, meta?}.',
  about: 'body: 2-3 sentences. items: 1 stat {value, label} then 2-4 highlights {title, description}.',
  gallery: 'items: 4-6 {title, image}.',
  testimonials: 'items: 3 {title: a first name and last initial only (e.g. "Maya R."), meta: role or location, description: a short sample quote, rating: 5}. These are labelled as samples; never imply real customers.',
  pricing: 'items: 2-3 {title, price like "$49", period like "/mo" or "/project", description, features: 3-6 strings, highlighted: true for one, meta: button label}.',
  faq: 'items: 4-6 {title: question, description: answer}.',
  cta: 'Provide cta (and optional secondary_cta). items: [].',
  contact: 'body: 1 sentence. fields: 3-6 form fields relevant to the business. submit_label, success_message.',
  form: 'fields: 3-8 form fields for this specific form (e.g. booking: date, time, service select). submit_label, success_message.',
  stats: 'items: 3-4 {value, label}.',
  team: 'items: 3-4 {title: name, meta: role, description, image}.',
  menu: 'items: 6-12 {title, description, price, tag: category name, meta?: e.g. "Spicy" or "Vegan"}. Use 2-3 categories.',
  listing: 'items: 6-9 {title, description, price?, tag: filter category, meta, image}.',
  dashboard: 'items: 4-6 KPI {title, value (number with unit), label: short axis label, meta: trend like "+12% this month", icon}.',
  timeline: 'items: 3-5 steps {title, description, meta: e.g. "Step 1" or "Week 1"}.',
  custom: 'items: 3 short {title, description, icon} summarising the interactive feature (shown if the widget cannot load).',
  ai_chat: 'body: 1 sentence on how the AI assistant helps. items: 3 {title, description, icon} things it can do (e.g. "Answers pricing questions").',
  ai_generator: 'subheading: 1 sentence on what the AI tool creates and the time it saves. items: [].',
  ai_voice: 'subheading: 1 sentence inviting the visitor to talk to the voice assistant. items: 3 {title: a short question a visitor might say out loud}.',
  app: 'subheading: 1 sentence on what the product does for its users. items: [] (the app data is generated separately).',
};

function pickVariant(kind: string, brand: string, index: number, given?: string): string | undefined {
  if (kind === 'hero') {
    const opts = ['split', 'centered', 'image'];
    return given && opts.includes(given) ? given : opts[hashString(brand) % opts.length];
  }
  if (kind === 'features' || kind === 'services') {
    return given === 'alternating' || given === 'cards' ? given : index % 2 === 0 ? 'cards' : 'alternating';
  }
  return undefined;
}

export function sanitiseSection(
  raw: SectionContent,
  planned: DemoPlan['pages'][number]['sections'][number],
  ctx: { pagePaths: string[]; sectionIds: string[]; imageKeys: string[]; icons: Set<string>; brand: string; index: number; customComponent?: string },
): RenderedSection {
  const fixHref = (h: string | undefined): string => {
    if (!h) return '#contact';
    const t = h.trim();
    if (t.startsWith('#')) return ctx.sectionIds.includes(t.slice(1)) ? t : '#contact';
    const [path, hash] = t.split('#');
    const p = ('/' + (path ?? '').replace(/^https?:\/\/[^/]+/, '').replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
    if (ctx.pagePaths.includes(p)) return hash ? `${p}#${hash}` : p;
    return '#contact';
  };
  const img = (k: string | undefined, i: number) => (k && ctx.imageKeys.includes(k) ? k : ctx.imageKeys.length ? ctx.imageKeys[(i + ctx.index) % ctx.imageKeys.length] : undefined);
  const clean = (t: string | undefined) => (t ? t.replace(/lorem ipsum[^.]*\.?/gi, '').replace(/\[[^\]]{1,40}\]/g, '').trim() || undefined : t);
  const id = planned.id
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || `${planned.kind}-${ctx.index}`;

  return {
    ...raw,
    id: planned.kind === 'contact' ? 'contact' : id,
    kind: planned.kind,
    heading: clean(raw.heading) || planned.heading || planned.kind,
    subheading: clean(raw.subheading),
    body: clean(raw.body),
    variant: pickVariant(planned.kind, ctx.brand, ctx.index, raw.variant),
    image: img(raw.image, 0),
    cta: raw.cta ? { label: raw.cta.label, href: fixHref(raw.cta.href) } : planned.kind === 'hero' || planned.kind === 'cta' ? { label: 'Get in touch', href: '#contact' } : undefined,
    secondary_cta: raw.secondary_cta ? { label: raw.secondary_cta.label, href: fixHref(raw.secondary_cta.href) } : undefined,
    items: raw.items.map((it, i) => ({
      ...it,
      title: clean(it.title) || `Item ${i + 1}`,
      description: clean(it.description),
      icon: it.icon && ctx.icons.has(it.icon) ? it.icon : ['features', 'services', 'custom', 'dashboard', 'ai_chat'].includes(planned.kind) ? [...ctx.icons][hashString(it.title) % ctx.icons.size] : undefined,
      image: ['gallery', 'team', 'listing', 'menu'].includes(planned.kind) || it.image ? img(it.image, i + 1) : undefined,
    })),
    custom_component: ctx.customComponent,
  };
}

export async function writePageContent(
  ctx: AgentContext,
  run: RunHandle,
  plan: DemoPlan,
  page: DemoPlan['pages'][number],
  opts: { jobPost: string; imageKeys: string[]; customFor: Map<string, string>; extraInstructions?: string },
): Promise<RenderedPage> {
  const icons = allowedIcons();
  const pagePaths = plan.pages.map((p) => p.path);
  const sectionIds = [...page.sections.map((s) => s.id), 'contact'];
  const outline = page.sections
    .map((sec, i) => `${i + 1}. kind=${sec.kind} id=${sec.id} heading idea="${sec.heading}" purpose="${sec.description}"\n   Content guide: ${ITEM_GUIDE[sec.kind] ?? ITEM_GUIDE.features}`)
    .join('\n');
  const user = `BRAND: ${plan.brand_name} (${plan.site_type}); tagline idea: ${plan.tagline}; tone: ${plan.tone}
CONTENT NOTES: ${plan.content_notes}
PAGE: ${page.title} (${page.path}) — ${page.purpose}
PAGE PATHS you may link to: ${pagePaths.join(', ')} and "#contact"
IMAGE KEYS: ${opts.imageKeys.join(', ') || 'none'}
ALLOWED ICONS: ${icons.join(', ')}
${opts.extraInstructions ? `QA FIXES TO APPLY (trusted): ${opts.extraInstructions}\n` : ''}
CLIENT'S JOB POST (context only)
${wrapUntrusted('untrusted_job_post', opts.jobPost, 5000)}

Write content for exactly these ${page.sections.length} sections, in order:
${outline}

Return JSON: {"description": "...", "sections": [ ...one object per section in the same order... ]}`;

  const icSet = new Set(icons);
  const privacy = { names: properNames(opts.jobPost), fragments: postFragments(opts.jobPost), brand: plan.brand_name };
  const render = (sections: SectionContent[], description: string): RenderedPage => scrubDeep({
    path: page.path,
    title: page.title,
    description,
    sections: page.sections.map((planned, i) => {
      const raw = sections[i] ?? { heading: planned.heading || planned.kind, items: [] };
      return sanitiseSection(raw, planned, {
        pagePaths,
        sectionIds,
        imageKeys: opts.imageKeys,
        icons: icSet,
        brand: plan.brand_name,
        index: i,
        customComponent: planned.kind === 'custom' ? opts.customFor.get(`${page.path}#${planned.id}`) : undefined,
      });
    }),
  }, privacy);

  try {
    const { data, usage } = await ctx.llm.json(PageContentSchema, { ...llmOpts(ctx, 'website_planner'), system: PROMPTS.content_writer, user, temperature: 0.6, requireAll: false, maxTokens: 5000 });
    run.addUsage(usage);
    return render(data.sections, data.description);
  } catch (err) {
    log.warn(`Whole-page content failed for ${page.path}, falling back to per-section: ${(err as Error).message}`);
  }

  const sections: SectionContent[] = [];
  for (const sec of page.sections) {
    const { data, usage } = await ctx.llm.json(SectionContentSchema, {
      ...llmOpts(ctx, 'website_planner'),
      system: PROMPTS.content_writer,
      temperature: 0.6,
      requireAll: false,
      maxTokens: 1500,
      user: `BRAND: ${plan.brand_name} (${plan.site_type}); tone: ${plan.tone}\nPAGE PATHS: ${pagePaths.join(', ')}, "#contact"\nIMAGE KEYS: ${opts.imageKeys.join(', ')}\nALLOWED ICONS: ${icons.join(', ')}\n\nWrite ONE section: kind=${sec.kind}, heading idea "${sec.heading}", purpose "${sec.description}".\nContent guide: ${ITEM_GUIDE[sec.kind] ?? ITEM_GUIDE.features}\nReturn JSON for this single section.`,
    });
    run.addUsage(usage);
    sections.push(data);
  }
  return render(sections, page.purpose);
}

export async function writeSiteMeta(ctx: AgentContext, run: RunHandle, plan: DemoPlan): Promise<z.infer<typeof SiteMetaSchema>> {
  const { data, usage } = await ctx.llm.json(SiteMetaSchema, {
    ...llmOpts(ctx, 'website_planner'),
    system: PROMPTS.content_writer,
    maxTokens: 700,
    user: `BRAND: ${plan.brand_name} (${plan.site_type}); tagline idea: ${plan.tagline}; tone: ${plan.tone}\nWrite: tagline (max 8 words), description (1 sentence for SEO), footer_blurb (1-2 sentences), nav_cta_label (2-3 words), address (plausible but generic, no real business), hours (if relevant).`,
  });
  run.addUsage(usage);
  return data;
}
