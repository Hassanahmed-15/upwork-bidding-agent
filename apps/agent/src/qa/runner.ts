/**
 * QA agent (Playwright). Tests a built or deployed demo and produces a report.
 * Essential checks decide pass/fail; anything that could not run is reported as
 * skipped with a reason, never silently counted as passed.
 */
import { chromium, type Browser, type Page } from 'playwright';
import type { QaItem } from '@uba/shared';
import { logger } from '../core/log';

const log = logger('qa');

export const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
} as const;
type ViewportName = keyof typeof VIEWPORTS;

export interface Screenshot {
  pagePath: string;
  viewport: ViewportName;
  filename: string;
  data: Buffer;
  width: number;
  height: number;
}

export interface QaReport {
  status: 'passed' | 'failed' | 'partial' | 'error';
  targetUrl: string;
  passed: QaItem[];
  failed: QaItem[];
  skipped: QaItem[];
  consoleErrors: QaItem[];
  networkFailures: QaItem[];
  brokenLinks: QaItem[];
  visualIssues: QaItem[];
  suggestedFixes: string[];
  screenshots: Screenshot[];
  pageTexts: Record<string, string>;
  /** Machine-readable hints for the fixer. */
  hints: { pagePath: string; kind: 'component_error' | 'overflow' | 'broken_image' | 'broken_link' | 'page_error' | 'placeholder' | 'form'; component?: string; detail: string }[];
  summary: string;
}

const PLACEHOLDER_RE = /lorem ipsum|\[your [a-z ]+\]|\bundefined\b|\bNaN\b|\[object Object\]|TODO:|placeholder text/i;

function item(name: string, page = '/', viewport = '', detail = ''): QaItem {
  return { name: name.slice(0, 300), page, viewport, detail: detail.slice(0, 2000) };
}

function sameOrigin(url: string, base: string): boolean {
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

async function collectInternalLinks(page: Page, base: string): Promise<string[]> {
  const hrefs = await page.$$eval('a[href]', (as) => as.map((a) => (a as HTMLAnchorElement).href));
  return [...new Set(hrefs.filter((h) => sameOrigin(h, base)).map((h) => h.split('#')[0]!))];
}

export async function runQa(opts: { baseUrl: string; pagePaths: string[]; brand: string; screenshots?: boolean; signal?: AbortSignal }): Promise<QaReport> {
  const report: QaReport = {
    status: 'error',
    targetUrl: opts.baseUrl,
    passed: [],
    failed: [],
    skipped: [],
    consoleErrors: [],
    networkFailures: [],
    brokenLinks: [],
    visualIssues: [],
    suggestedFixes: [],
    screenshots: [],
    pageTexts: {},
    hints: [],
    summary: '',
  };
  const base = opts.baseUrl.replace(/\/+$/, '');
  const toUrl = (p: string) => `${base}${p === '/' ? '/' : `${p.replace(/\/+$/, '')}/`}`;
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (err) {
    report.summary = `QA could not start a browser: ${(err as Error).message}. Run: npx playwright install chromium`;
    report.skipped.push(item('Launch browser', '/', '', report.summary));
    return report;
  }

  const discovered = new Set<string>();
  try {
    for (const vpName of Object.keys(VIEWPORTS) as ViewportName[]) {
      const context = await browser.newContext({ viewport: VIEWPORTS[vpName], deviceScaleFactor: 1, userAgent: 'uba-qa/0.1 Playwright' });
      for (const path of opts.pagePaths) {
        if (opts.signal?.aborted) throw new Error('QA cancelled');
        if (vpName === 'tablet' && path !== '/') continue; // tablet: home page only
        const page = await context.newPage();
        const pageErrors: string[] = [];
        page.on('pageerror', (e) => pageErrors.push(e.message));
        page.on('console', (m) => {
          // Resource load failures are reported precisely (with URL, first/third party) by the request handlers.
          if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) report.consoleErrors.push(item(m.text(), path, vpName));
        });
        page.on('requestfailed', (r) => {
          const failure = r.failure()?.errorText ?? 'failed';
          if (/ERR_ABORTED/.test(failure)) return;
          const isOwn = sameOrigin(r.url(), base);
          if (isOwn && new URL(r.url()).pathname === '/api/ai') return;
          (isOwn ? report.networkFailures : report.visualIssues).push(item(`${isOwn ? '' : 'Third-party '}request failed: ${r.url()}`, path, vpName, failure));
        });
        page.on('response', (r) => {
          // /api/ai is absent in local previews (and may be rate-limited live); the page falls back to prepared answers.
          if (r.status() >= 400 && sameOrigin(r.url(), base) && new URL(r.url()).pathname !== '/api/ai') report.networkFailures.push(item(`HTTP ${r.status()} ${new URL(r.url()).pathname}`, path, vpName));
        });

        const res = await page.goto(toUrl(path), { waitUntil: 'networkidle', timeout: 45_000 }).catch((e: Error) => {
          report.failed.push(item(`Page loads (${vpName})`, path, vpName, e.message));
          return null;
        });
        if (!res) {
          await page.close();
          continue;
        }
        if (res.status() >= 400) {
          report.failed.push(item(`Page returns ${res.status()}`, path, vpName));
          report.hints.push({ pagePath: path, kind: 'page_error', detail: `HTTP ${res.status()}` });
          await page.close();
          continue;
        }
        report.passed.push(item(`Page loads (${vpName})`, path, vpName, `HTTP ${res.status()}`));

        // Structure & content
        const info = await page.evaluate(() => {
          const vw = window.innerWidth;
          const offenders: string[] = [];
          // Off-canvas drawers/menus live inside fixed or hidden containers and never cause scrolling.
          const parked = [...document.querySelectorAll('body *')].filter((el) => {
            const st = getComputedStyle(el);
            return st.position === 'fixed' || st.position === 'sticky' || el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true';
          });
          // (No named helper functions in page.evaluate: tsx injects __name(), which doesn't exist in the page.)
          document.querySelectorAll('body *').forEach((el) => {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            // Content clipped by an ancestor (overflow hidden/clip/auto/scroll) that itself fits never causes page scroll.
            let clipped = false;
            for (let a = el.parentElement; a && a !== document.body && !clipped; a = a.parentElement) {
              const ox = getComputedStyle(a).overflowX;
              if (ox !== 'visible' && a.getBoundingClientRect().right <= vw + 4) clipped = true;
            }
            if (!clipped && r.width > 0 && r.right > vw + 4 && style.position !== 'fixed' && style.visibility !== 'hidden' && !parked.some((p) => p !== el && p.contains(el))) {
              const section = el.closest('section');
              offenders.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} in section ${section?.id ?? '?'}${section?.getAttribute('data-custom-component') ? '' : ''}`);
            }
          });
          const brokenImgs = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.getAttribute('loading') !== 'lazy').map((i) => i.getAttribute('src') ?? '');
          const customs = [...document.querySelectorAll('[data-custom-component]')].map((el) => ({
            name: el.getAttribute('data-custom-component') ?? '',
            empty: (el as HTMLElement).innerText.trim().length < 5,
            overflow: el.scrollWidth > (el as HTMLElement).clientWidth + 4,
          }));
          return {
            title: document.title,
            h1: document.querySelectorAll('h1').length,
            text: document.body.innerText,
            offenders: offenders.slice(0, 8),
            brokenImgs,
            customs,
          };
        });
        if (vpName === 'desktop') report.pageTexts[path] = info.text.slice(0, 6000);
        if (!info.title) report.failed.push(item('Page has a title', path, vpName));
        if (info.h1 < 1) report.visualIssues.push(item('Page has no H1 heading', path, vpName));
        else if (vpName === 'desktop') report.passed.push(item('Page has heading and title', path, vpName));
        const ph = info.text.match(PLACEHOLDER_RE);
        if (ph) {
          report.failed.push(item(`Placeholder/invalid text found: "${ph[0]}"`, path, vpName));
          report.hints.push({ pagePath: path, kind: 'placeholder', detail: ph[0] });
        }
        if (info.offenders.length) {
          report.failed.push(item(`Horizontal overflow at ${VIEWPORTS[vpName].width}px`, path, vpName, info.offenders.join('; ')));
          report.hints.push({ pagePath: path, kind: 'overflow', detail: info.offenders.join('; '), component: info.customs.find((c) => c.overflow)?.name });
        } else report.passed.push(item(`No horizontal overflow (${vpName})`, path, vpName));
        for (const src of info.brokenImgs) {
          report.failed.push(item(`Image failed to load: ${src}`, path, vpName));
          report.hints.push({ pagePath: path, kind: 'broken_image', detail: src });
        }
        for (const c of info.customs) {
          if (c.empty) {
            report.failed.push(item(`Interactive component ${c.name} rendered empty`, path, vpName));
            report.hints.push({ pagePath: path, kind: 'component_error', component: c.name, detail: 'rendered empty' });
          }
        }

        // Screenshot the pristine page first: interaction tests below click, submit and navigate.
        if (opts.screenshots !== false && (vpName !== 'tablet' || path === '/')) {
          // Scroll through the page so lazy-loaded images render before the full-page capture.
          await page.evaluate(async () => {
            for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight * 0.8) {
              window.scrollTo(0, y);
              await new Promise((r) => setTimeout(r, 120));
            }
            window.scrollTo(0, 0);
          });
          await page.waitForLoadState('networkidle').catch(() => {});
          const data = await page.screenshot({ fullPage: true, type: 'jpeg', quality: 70 });
          const safe = path === '/' ? 'home' : path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
          report.screenshots.push({ pagePath: path, viewport: vpName, filename: `${safe}-${vpName}.jpg`, data, ...VIEWPORTS[vpName] });
        }

        // Each interaction test is isolated so one failure can't abort the whole QA run.
        const guarded = async (name: string, fn: () => Promise<void>) => {
          try {
            await fn();
          } catch (err) {
            report.failed.push(item(`${name} could not complete`, path, vpName, (err as Error).message.split('\n')[0]));
          }
        };
        if (vpName === 'desktop') {
          for (const l of await collectInternalLinks(page, base)) discovered.add(l);
          await guarded('Button test', () => testButtonsAndComponents(page, path, report));
          await guarded('Form test', () => testForms(page, path, report));
        }
        if (vpName === 'mobile' && path === '/') await guarded('Mobile menu test', () => testMobileMenu(page, path, report));
        if (vpName === 'desktop' && path === '/') await guarded('Navigation test', () => testNavigation(page, base, path, opts.pagePaths, report));

        for (const e of pageErrors) {
          report.failed.push(item(`Uncaught error: ${e}`, path, vpName));
          const comp = info.customs[0]?.name;
          report.hints.push({ pagePath: path, kind: comp ? 'component_error' : 'page_error', component: comp, detail: e });
        }

        await page.close();
      }
      await context.close();
    }

    // Broken internal links (all discovered on desktop)
    const ctx = await browser.newContext();
    for (const link of discovered) {
      const r = await ctx.request.get(link, { timeout: 20_000 }).catch(() => null);
      if (!r || r.status() >= 400) {
        const path = new URL(link).pathname;
        report.brokenLinks.push(item(`Broken link: ${path}`, path, 'desktop', r ? `HTTP ${r.status()}` : 'request failed'));
        report.hints.push({ pagePath: path, kind: 'broken_link', detail: link });
      }
    }
    if (!report.brokenLinks.length) report.passed.push(item(`All ${discovered.size} internal links resolve`));
    await ctx.close();
  } catch (err) {
    report.skipped.push(item('QA run interrupted', '/', '', (err as Error).message));
    log.warn(`QA interrupted: ${(err as Error).message}`);
  } finally {
    await browser.close().catch(() => {});
  }

  // Deduplicate console errors and decide status.
  const dedupe = (arr: QaItem[]) => [...new Map(arr.map((i) => [`${i.name}|${i.page}`, i])).values()];
  report.consoleErrors = dedupe(report.consoleErrors);
  report.networkFailures = dedupe(report.networkFailures);
  report.visualIssues = dedupe(report.visualIssues);
  report.failed = dedupe(report.failed);
  for (const c of report.consoleErrors) {
    report.hints.push({ pagePath: c.page, kind: 'page_error', detail: c.name });
  }

  const essentialFailures = report.failed.length + report.brokenLinks.length + report.networkFailures.length + report.consoleErrors.length;
  const interrupted = report.skipped.some((s) => s.name === 'QA run interrupted');
  report.status = interrupted ? (report.passed.length ? 'partial' : 'error') : essentialFailures ? 'failed' : report.visualIssues.length ? 'partial' : 'passed';
  report.suggestedFixes = suggestFixes(report);
  report.summary = `${report.passed.length} passed, ${report.failed.length} failed, ${report.brokenLinks.length} broken links, ${report.consoleErrors.length} console errors, ${report.networkFailures.length} network failures, ${report.visualIssues.length} visual warnings, ${report.skipped.length} skipped`;
  return report;
}

async function testNavigation(page: Page, base: string, path: string, pagePaths: string[], report: QaReport) {
  const navLinks = await page.$$eval('header nav a[href]', (as) => as.map((a) => ({ href: (a as HTMLAnchorElement).href, text: (a.textContent ?? '').trim() })));
  const internal = navLinks.filter((l) => sameOrigin(l.href, base) && !l.href.includes('#'));
  if (!internal.length && pagePaths.length > 1) {
    report.failed.push(item('Navigation links present', path, 'desktop', 'No internal nav links found'));
    return;
  }
  for (const l of internal.slice(0, 8)) {
    try {
      await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
      const link = page.locator(`header nav a[href="${new URL(l.href).pathname}"]`).first();
      if (!(await link.isVisible())) continue;
      const target = new URL(l.href).pathname.replace(/\/+$/, '');
      await link.click();
      await page.waitForURL((u) => u.pathname.replace(/\/+$/, '') === target, { timeout: 15_000 });
      const ok = (await page.locator('main h1, main h2').count()) > 0;
      (ok ? report.passed : report.failed).push(item(`Nav link "${l.text}" opens a page`, new URL(l.href).pathname, 'desktop'));
    } catch (err) {
      report.failed.push(item(`Nav link "${l.text}" works`, path, 'desktop', (err as Error).message));
    }
  }
}

async function testMobileMenu(page: Page, path: string, report: QaReport) {
  const toggle = page.locator('header button[aria-label*="menu" i]').first();
  if (!(await toggle.count())) {
    report.skipped.push(item('Mobile menu toggle', path, 'mobile', 'No menu button found'));
    return;
  }
  try {
    await toggle.click();
    const visibleLinks = await page.locator('header a[href]').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).length);
    (visibleLinks > 1 ? report.passed : report.failed).push(item('Mobile menu opens and shows links', path, 'mobile', `${visibleLinks} visible links`));
  } catch (err) {
    report.failed.push(item('Mobile menu opens', path, 'mobile', (err as Error).message));
  }
}

async function testButtonsAndComponents(page: Page, path: string, report: QaReport) {
  const errorsBefore = report.consoleErrors.length;
  const buttons = page.locator('main button:not([type="submit"])');
  const count = Math.min(await buttons.count(), 15);
  let clicked = 0;
  const pageErrors: string[] = [];
  const onErr = (e: Error) => pageErrors.push(e.message);
  page.on('pageerror', onErr);
  for (let i = 0; i < count; i++) {
    const b = buttons.nth(i);
    try {
      if (!(await b.isVisible()) || !(await b.isEnabled())) continue;
      await b.click({ timeout: 3000, trial: false });
      clicked++;
      await page.keyboard.press('Escape').catch(() => {});
    } catch {
      /* overlays can intercept clicks; not a failure by itself */
    }
  }
  page.off('pageerror', onErr);
  if (count === 0) return;
  if (pageErrors.length || report.consoleErrors.length > errorsBefore) {
    report.failed.push(item(`Buttons: clicking caused errors`, path, 'desktop', pageErrors.join('; ').slice(0, 1500)));
    const comp = await page.locator('[data-custom-component]').first().getAttribute('data-custom-component').catch(() => null);
    report.hints.push({ pagePath: path, kind: 'component_error', component: comp ?? undefined, detail: pageErrors.join('; ') });
  } else report.passed.push(item(`Buttons: ${clicked}/${count} clicked without errors`, path, 'desktop'));
}

/** A sticky header can overlap the button after scrolling; fall back to a DOM click (still a real submit). */
async function clickOrSubmit(btn: import('playwright').Locator) {
  try {
    await btn.click({ timeout: 4000 });
  } catch {
    await btn.evaluate((b) => (b as HTMLButtonElement).click());
  }
}

const SAMPLE: Record<string, string> = { email: 'qa.tester@example.com', tel: '+1 555 010 0100', number: '2', date: '2030-06-15', time: '10:30', text: 'QA Tester', textarea: 'This is an automated QA test message.' };

async function testForms(page: Page, path: string, report: QaReport) {
  // Forms replace themselves with a success message after submit, so indexes shift:
  // collect stable identities first, then locate each form by its label.
  const labels = await page.locator('main form').evaluateAll((fs) => fs.map((f, i) => f.getAttribute('aria-label') || `__index_${i}`));
  page.setDefaultTimeout(5000);
  for (const [i, raw] of labels.entries()) {
    const label = raw.startsWith('__index_') ? `Form ${i + 1}` : raw;
    const form = raw.startsWith('__index_') ? page.locator('main form').nth(Number(raw.slice(8))) : page.locator(`main form[aria-label="${raw.replace(/"/g, '\\"')}"]`).first();
    if (!(await form.count())) continue;
    try {
      await form.scrollIntoViewIfNeeded();
      // Empty submit should show validation, not succeed.
      const submit = form.locator('button[type="submit"], input[type="submit"]').first();
      if (!(await submit.count())) {
        report.skipped.push(item(`Form "${label}" submit`, path, 'desktop', 'No submit button'));
        continue;
      }
      await clickOrSubmit(submit);
      const invalid = await form.locator('[aria-invalid="true"], :invalid').count();
      if (invalid > 0) report.passed.push(item(`Form "${label}" validates empty input`, path, 'desktop'));

      for (const field of await form.locator('input, textarea, select').all()) {
        const tag = await field.evaluate((e) => e.tagName.toLowerCase());
        const type = (await field.getAttribute('type')) ?? (tag === 'textarea' ? 'textarea' : 'text');
        if (['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(type)) {
          if (type === 'checkbox' && !(await field.isChecked())) await field.check().catch(() => {});
          continue;
        }
        if (tag === 'select') {
          const opts = await field.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
          if (opts[0]) await field.selectOption(opts[0]);
          continue;
        }
        await field.fill(SAMPLE[type] ?? SAMPLE.text!);
      }
      await clickOrSubmit(submit);
      await page.waitForTimeout(600);
      const success = await page.locator('[data-testid="form-success"], [role="status"], [role="alert"]').count();
      const stillInvalid = await form.locator('[aria-invalid="true"]').count().catch(() => 0);
      if (success > 0 || (await form.count()) === 0) report.passed.push(item(`Form "${label}" submits and confirms`, path, 'desktop'));
      else if (stillInvalid) {
        report.failed.push(item(`Form "${label}" rejects valid test data`, path, 'desktop'));
        report.hints.push({ pagePath: path, kind: 'form', detail: label });
      } else report.visualIssues.push(item(`Form "${label}" gives no visible confirmation after submit`, path, 'desktop'));
    } catch (err) {
      const msg = (err as Error).message;
      if (/not attached to the DOM|Target closed|detached/i.test(msg)) {
        report.skipped.push(item(`Form "${label}" re-test after it was replaced`, path, 'desktop', 'Form already submitted and replaced by its confirmation'));
        continue;
      }
      report.failed.push(item(`Form "${label}" can be filled and submitted`, path, 'desktop', msg));
      report.hints.push({ pagePath: path, kind: 'form', detail: msg });
    }
  }
}

function suggestFixes(r: QaReport): string[] {
  const out = new Set<string>();
  for (const h of r.hints) {
    if (h.kind === 'component_error') out.add(`Repair or remove interactive component ${h.component ?? '(unknown)'} on ${h.pagePath}: ${h.detail.slice(0, 200)}`);
    if (h.kind === 'overflow') out.add(`Fix horizontal overflow on ${h.pagePath}${h.component ? ` (component ${h.component})` : ''}: ${h.detail.slice(0, 200)}`);
    if (h.kind === 'broken_image') out.add(`Replace missing image ${h.detail}`);
    if (h.kind === 'broken_link') out.add(`Point link ${h.detail} at an existing page`);
    if (h.kind === 'placeholder') out.add(`Rewrite placeholder text on ${h.pagePath}`);
    if (h.kind === 'form') out.add(`Check form field validation on ${h.pagePath}`);
  }
  return [...out].slice(0, 30);
}
