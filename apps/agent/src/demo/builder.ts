/**
 * Demo Builder: isolated workspace per demo -> content + imagery + bespoke
 * components -> sandboxed `next build` -> static site in out/.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoPlan } from '@uba/shared';
import type { AgentApi } from '../core/api';
import { secretValues, TEMPLATES_DIR, type AgentConfig } from '../core/config';
import type { AgentContext, RunHandle } from '../core/context';
import { errorMessage, logger } from '../core/log';
import { writePageContent, writeSiteMeta, type RenderedPage } from './content';
import { AI_DISABLED, writeAiContent, type AiContent } from './ai-content';
import { componentName, generateComponent, registrySource, validateComponent } from './custom-components';
import { gatherImages, type DownloadedImage } from './images';
import { assertInsideWorkspaces, runSandboxed } from './sandbox';
import { scanForSecrets } from './secret-scan';
import { contrastText, pickFonts, usableBrand } from './theme';

const log = logger('builder');
const TEMPLATE = join(TEMPLATES_DIR, 'demo-nextjs');

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function demoSlug(brand: string, jobId: string): string {
  return `${slugify(brand) || 'demo'}-${jobId.replace(/-/g, '').slice(0, 6)}`.slice(0, 58);
}

/** Buffered build-log writer (dashboard demo_build_logs). */
export class BuildLog {
  private api: AgentApi;
  private demoId: string;
  private pending: { step: string; level: 'debug' | 'info' | 'success' | 'warn' | 'error'; message: string; output: string | null }[] = [];
  constructor(api: AgentApi, demoId: string) {
    this.api = api;
    this.demoId = demoId;
  }
  async add(step: string, level: 'info' | 'success' | 'warn' | 'error', message: string, output?: string) {
    log[level === 'success' ? 'info' : level](`[${step}] ${message}`);
    this.pending.push({ step, level, message: message.slice(0, 2000), output: output ? output.slice(-20000) : null });
    await this.flush();
  }
  async flush() {
    if (!this.pending.length) return;
    const batch = this.pending.splice(0);
    await this.api.demoLogs(this.demoId, batch).catch((err) => {
      log.warn(`Could not upload build logs: ${errorMessage(err)}`);
    });
  }
}

export function prepareWorkspace(cfg: AgentConfig, slug: string): string {
  const dir = join(cfg.workspacesDir, slug);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    cpSync(TEMPLATE, dir, {
      recursive: true,
      filter: (src) => !/[\\/](node_modules|\.next|out|\.sandbox-home)([\\/]|$)/.test(src.slice(TEMPLATE.length)),
    });
  }
  return assertInsideWorkspaces(cfg, dir);
}

export interface GeneratedSite {
  pages: RenderedPage[];
  images: DownloadedImage[];
  components: string[];
  droppedComponents: string[];
}

interface WorkspaceState {
  plan: DemoPlan;
  pages: RenderedPage[];
  images: DownloadedImage[];
  components: string[];
  /** Components removed after failing repairs; never regenerated for this demo. */
  dropped?: string[];
  meta: { tagline: string; description: string; footer_blurb: string; nav_cta_label: string; address?: string; hours?: string };
  /** Content for the AI blocks (content/ai.json). */
  ai?: AiContent;
}

const AI_KIND_FEATURE: Record<string, AiContent['features'][number]> = { ai_chat: 'chat_assistant', ai_generator: 'generator', ai_voice: 'voice_assistant', app: 'app' };
/** Whether this built site ships the live AI function. */
export function siteUsesAi(ws: string): boolean {
  return !!readState(ws)?.ai?.enabled;
}

function stateFile(ws: string) {
  return join(ws, '.demo-state.json');
}
export function readState(ws: string): WorkspaceState | null {
  try {
    return JSON.parse(readFileSync(stateFile(ws), 'utf8')) as WorkspaceState;
  } catch {
    return null;
  }
}

/** "Services & Procedures" -> "Services", "Appointment Booking Widget" -> "Book Appointment"-style short labels. */
export function navLabel(title: string): string {
  const first = title.split(/\s*(?:&|\+|\||\/|-|–|:|\band\b)\s*/i)[0]!.trim() || title.trim();
  const words = first.split(/\s+/).filter((w) => !/^(widget|page|section|our)$/i.test(w));
  let label = '';
  for (const w of words) {
    if ((label + ' ' + w).trim().length > 20) break;
    label = (label + ' ' + w).trim();
  }
  return label || words[0]?.slice(0, 20) || 'Page';
}

export function writeSiteFiles(ws: string, st: WorkspaceState) {
  const brand = usableBrand(st.plan.primary_color);
  const accent = st.plan.accent_color;
  const site = {
    brand: st.plan.brand_name,
    tagline: st.meta.tagline,
    description: st.meta.description,
    theme: st.plan.theme,
    colors: { brand, brandContrast: contrastText(brand), accent, accentContrast: contrastText(accent) },
    fonts: pickFonts(st.plan),
    nav: st.pages.map((p) => ({ label: p.path === '/' ? 'Home' : navLabel(p.title), href: p.path })),
    cta: { label: st.meta.nav_cta_label || 'Get in touch', href: st.pages[0]?.sections.some((s) => s.id === 'contact') ? '/#contact' : '#contact' },
    contact: { email: 'hello@example.com', phone: '+1 (555) 010-0199', address: st.meta.address, hours: st.meta.hours },
    // §9.7 AI-interaction disclosure: demos are AI-assisted, so say so on every page.
    footer: { blurb: st.meta.footer_blurb, note: 'AI-assisted concept demo prepared for your project. Names, content, testimonials and images are illustrative samples.' },
    images: st.images,
  };
  writeFileSync(join(ws, 'content', 'site.json'), JSON.stringify(site, null, 2));
  writeFileSync(join(ws, 'content', 'pages.json'), JSON.stringify({ pages: st.pages }, null, 2));
  writeFileSync(join(ws, 'content', 'ai.json'), JSON.stringify(st.ai ?? AI_DISABLED, null, 2));
  writeFileSync(join(ws, 'components', 'custom', 'registry.tsx'), registrySource(st.components));
  writeFileSync(stateFile(ws), JSON.stringify(st, null, 2));
  // A single-page site must not ship the dynamic [slug] route (static export requires params).
  const slugDir = join(ws, 'app', '[slug]');
  if (st.pages.length <= 1 && existsSync(slugDir)) rmSync(slugDir, { recursive: true, force: true });
  if (st.pages.length > 1 && !existsSync(slugDir)) cpSync(join(TEMPLATE, 'app', '[slug]'), slugDir, { recursive: true });
}

/** Generate (or regenerate selected pages of) the site content. */
export async function generateSite(
  ctx: AgentContext,
  run: RunHandle,
  ws: string,
  plan: DemoPlan,
  jobPost: string,
  blog: BuildLog,
  opts: { pageFixes?: Map<string, string> } = {},
): Promise<WorkspaceState> {
  const existing = readState(ws);
  const publicImages = join(ws, 'public', 'images');
  mkdirSync(publicImages, { recursive: true });

  let images = existing?.images;
  if (!images?.length) {
    await blog.add('images', 'info', `Searching images: ${plan.image_queries.join(', ')}`);
    images = await gatherImages({ queries: plan.image_queries, publicDir: publicImages, brand: usableBrand(plan.primary_color), accent: plan.accent_color, pexelsKey: ctx.cfg.pexelsApiKey, fallbackQuery: plan.site_type });
    await blog.add('images', 'success', `${images.length} images ready (${images.filter((i) => i.credit).length} photos with credits)`);
  }
  const imageKeys = images.map((i) => i.key);

  let meta = existing?.meta;
  if (!meta) meta = await writeSiteMeta(ctx, run, plan);

  // Map custom sections to component names (one per planned interaction, max 2).
  const customFor = new Map<string, string>();
  const plannedComponents: { name: string; interaction: DemoPlan['interactions'][number] }[] = [];
  for (const interaction of plan.interactions.slice(0, 2)) {
    const name = componentName(interaction.name);
    if (plannedComponents.some((c) => c.name === name)) continue;
    const page = plan.pages.find((p) => p.path === interaction.page) ?? plan.pages[0]!;
    let section = page.sections.find((s) => s.kind === 'custom' && !customFor.has(`${page.path}#${s.id}`));
    if (!section) {
      section = { id: slugify(interaction.name) || `widget-${plannedComponents.length + 1}`, kind: 'custom', heading: interaction.name, description: interaction.description };
      const insertAt = Math.min(2, page.sections.length);
      page.sections.splice(insertAt, 0, section);
    }
    customFor.set(`${page.path}#${section.id}`, name);
    plannedComponents.push({ name, interaction });
  }

  const pages: RenderedPage[] = [];
  for (const page of plan.pages) {
    const prev = existing?.pages.find((p) => p.path === page.path);
    const fix = opts.pageFixes?.get(page.path);
    if (prev && !fix) {
      pages.push(prev);
      continue;
    }
    await blog.add('content', 'info', `${fix ? 'Rewriting' : 'Writing'} content for ${page.path}${fix ? ` (QA: ${fix.slice(0, 200)})` : ''}`);
    pages.push(await writePageContent(ctx, run, plan, page, { jobPost, imageKeys, customFor, extraInstructions: fix }));
    await ctx.keepAlive();
  }

  // Bespoke components.
  const components: string[] = existing?.components.filter((c) => plannedComponents.some((p) => p.name === c)) ?? [];
  const dropped = new Set(existing?.dropped ?? []);
  for (const { name, interaction } of plannedComponents) {
    if (components.includes(name) || dropped.has(name)) continue;
    await blog.add('coding', 'info', `Coding interactive component ${name}: ${interaction.description.slice(0, 160)}`);
    let result = await generateComponent(ctx, run, plan, interaction, name);
    if (!result.ok) result = await generateComponent(ctx, run, plan, interaction, name, { previousCode: result.code, errors: result.problems.join('\n') });
    if (result.ok) {
      writeFileSync(join(ws, 'components', 'custom', `${name}.tsx`), result.code);
      components.push(name);
    } else {
      dropped.add(name);
      await blog.add('coding', 'warn', `Dropped ${name}: ${result.problems.join('; ')}. Section falls back to a static block.`);
    }
    await ctx.keepAlive();
  }
  // Sections whose component was dropped fall back to static rendering.
  for (const p of pages) for (const s of p.sections) if (s.custom_component && !components.includes(s.custom_component)) delete s.custom_component;

  // Full-bleed image heroes only work with a real photo behind them.
  const hasPhotos = images.some((i) => i.credit);
  for (const p of pages) for (const sec of p.sections) if (sec.kind === 'hero' && sec.variant === 'image' && !hasPhotos) sec.variant = 'split';
  // AI features: reuse prepared content unless the requested features changed.
  let ai = existing?.ai;
  const sameAi = existing && existing.plan.ai_features.join() === plan.ai_features.join();
  if (!plan.ai_features.length) ai = AI_DISABLED;
  else if (!ai || !sameAi) {
    await blog.add('ai', 'info', `Writing AI features: ${plan.ai_features.join(', ')}`);
    try {
      ai = await writeAiContent(ctx, run, plan, jobPost, (m) => blog.add('ai', 'info', m));
      await blog.add('ai', 'success', `AI ready: ${ai.features.join(', ') || 'none'} (${ai.answers.length} fallback answers)`);
    } catch (err) {
      ai = AI_DISABLED;
      await blog.add('ai', 'warn', `AI content failed, AI sections removed: ${(err as Error).message}`);
    }
  }
  // Drop AI sections whose feature could not be prepared.
  for (const p of pages) p.sections = p.sections.filter((s) => !AI_KIND_FEATURE[s.kind] || (ai!.enabled && ai!.features.includes(AI_KIND_FEATURE[s.kind]!)));
  const state: WorkspaceState = { plan, pages, images, components, dropped: [...dropped], meta, ai };
  writeSiteFiles(ws, state);
  return state;
}

export interface BuildResult {
  ok: boolean;
  output: string;
  failingComponents: string[];
  durationMs: number;
}

export async function buildSite(cfg: AgentConfig, ws: string, signal: AbortSignal, blog: BuildLog): Promise<BuildResult> {
  const nodeModules = join(ws, 'node_modules');
  if (!existsSync(join(nodeModules, 'next'))) {
    await blog.add('install', 'info', 'Installing dependencies (isolated, --ignore-scripts)');
    const npmCli = join(process.execPath, '..', '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const npmArgs = existsSync(npmCli) ? [npmCli] : [];
    const install = await runSandboxed(cfg, {
      workspace: ws,
      cmd: existsSync(npmCli) ? process.execPath : 'npm',
      args: [...npmArgs, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', '--loglevel=error'],
      timeoutMs: 10 * 60_000,
      signal,
    });
    if (install.code !== 0) {
      await blog.add('install', 'error', `npm install failed${install.timedOut ? ' (timed out)' : ''}`, install.output);
      return { ok: false, output: install.output, failingComponents: [], durationMs: install.durationMs };
    }
    await blog.add('install', 'success', `Dependencies installed in ${Math.round(install.durationMs / 1000)}s`);
  }
  rmSync(join(ws, 'out'), { recursive: true, force: true });
  const nextBin = join(ws, 'node_modules', 'next', 'dist', 'bin', 'next');
  const build = await runSandboxed(cfg, { workspace: ws, cmd: process.execPath, args: [nextBin, 'build'], timeoutMs: 10 * 60_000, signal });
  const failing = [...new Set([...build.output.matchAll(/components\/custom\/([A-Za-z0-9]+)\.tsx/g)].map((m) => m[1]!))];
  const ok = build.code === 0 && existsSync(join(ws, 'out', 'index.html'));
  await blog.add('build', ok ? 'success' : 'error', ok ? `next build succeeded in ${Math.round(build.durationMs / 1000)}s` : `next build failed${build.timedOut ? ' (timed out)' : ''}`, build.output);
  return { ok, output: build.output, failingComponents: failing, durationMs: build.durationMs };
}

/** Build, repairing or dropping broken custom components (bounded attempts). */
export async function buildWithRepairs(ctx: AgentContext, run: RunHandle, ws: string, blog: BuildLog, maxRepairs = 2): Promise<BuildResult> {
  let result = await buildSite(ctx.cfg, ws, ctx.signal, blog);
  for (let attempt = 0; !result.ok && attempt <= maxRepairs; attempt++) {
    const st = readState(ws);
    if (!st || !result.failingComponents.length) break;
    for (const name of result.failingComponents) {
      if (!st.components.includes(name)) continue;
      const interaction = st.plan.interactions.find((i) => componentName(i.name) === name);
      const file = join(ws, 'components', 'custom', `${name}.tsx`);
      const errors = result.output
        .split('\n')
        .filter((l, i, arr) => l.includes(name) || arr[i - 1]?.includes(name))
        .join('\n')
        .slice(0, 3000);
      if (attempt < maxRepairs && interaction && existsSync(file)) {
        await blog.add('fixing', 'warn', `Repairing ${name} (attempt ${attempt + 1}/${maxRepairs})`, errors);
        const fixed = await generateComponent(ctx, run, st.plan, interaction, name, { previousCode: readFileSync(file, 'utf8'), errors: errors || result.output.slice(-3000) });
        if (fixed.ok) {
          writeFileSync(file, fixed.code);
          continue;
        }
      }
      await blog.add('fixing', 'warn', `Removing ${name}; its section falls back to a static block`);
      rmSync(file, { force: true });
      st.components = st.components.filter((c) => c !== name);
      st.dropped = [...new Set([...(st.dropped ?? []), name])];
      for (const p of st.pages) for (const s of p.sections) if (s.custom_component === name) delete s.custom_component;
    }
    writeSiteFiles(ws, st);
    result = await buildSite(ctx.cfg, ws, ctx.signal, blog);
  }
  return result;
}

/** Validate any custom component file currently on disk (used after manual QA fixes). */
export function revalidateComponents(ws: string): string[] {
  const dir = join(ws, 'components', 'custom');
  const bad: string[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.tsx') || f === 'registry.tsx') continue;
    if (!validateComponent(readFileSync(join(dir, f), 'utf8')).ok) bad.push(f);
  }
  return bad;
}

export function assertNoSecrets(cfg: AgentConfig, ws: string, includeOut = false): void {
  const findings = scanForSecrets(ws, secretValues(cfg), { includeOut });
  if (findings.length) {
    throw new Error(`Secret scan blocked publishing: ${findings.map((f) => `${f.kind} in ${f.file}`).join('; ')}`);
  }
}

/** Free disk space after a successful deploy (keeps sources and out/). */
export function cleanWorkspace(ws: string): void {
  for (const d of ['node_modules', '.next', '.sandbox-home']) rmSync(join(ws, d), { recursive: true, force: true });
}
