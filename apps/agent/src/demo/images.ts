/**
 * Relevant imagery for demos, free:
 *  - Pexels API when PEXELS_API_KEY is set (free key, high-quality stock), else
 *  - Openverse (no key; CC-licensed / public domain, commercial-use filter).
 * Images are downloaded into the demo's public/images so the site has no hotlinks,
 * and credits are rendered on the /credits page. Falls back to generated SVG art.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage, logger } from '../core/log';
import { hashString } from './theme';

const log = logger('images');
const UA = 'uba-agent/0.1 (personal Upwork demo builder)';
const MAX_BYTES = 2_500_000;

export interface DownloadedImage {
  key: string;
  src: string;
  alt: string;
  credit?: string;
  license?: string;
  source_url?: string;
}

interface Candidate {
  url: string;
  alt: string;
  credit: string;
  license: string;
  source_url: string;
}

async function pexels(query: string, apiKey: string, n: number): Promise<Candidate[]> {
  const res = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${n}&orientation=landscape`, {
    headers: { Authorization: apiKey, 'user-agent': UA },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Pexels ${res.status}`);
  const json = (await res.json()) as { photos?: { src: { large2x: string; large: string }; alt?: string; photographer: string; url: string }[] };
  return (json.photos ?? []).map((p) => ({ url: p.src.large || p.src.large2x, alt: p.alt || query, credit: `Photo by ${p.photographer} on Pexels`, license: 'Pexels License', source_url: p.url }));
}

async function openverse(query: string, n: number): Promise<Candidate[]> {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${n * 3}&license_type=commercial&mature=false&category=photograph&size=large`;
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Openverse ${res.status}`);
  const json = (await res.json()) as { results?: { url: string; title?: string; creator?: string; license: string; license_version?: string; foreign_landing_url?: string; width?: number; height?: number }[] };
  return (json.results ?? [])
    .filter((r) => (r.width ?? 0) >= 900 && (r.height ?? 0) >= 500 && /\.(jpe?g|png|webp)(\?|$)/i.test(r.url))
    .slice(0, n)
    .map((r) => ({
      url: r.url,
      alt: (r.title || query).slice(0, 120),
      credit: r.creator ? `${r.creator} via Openverse` : 'Openverse',
      license: `${r.license.toUpperCase()} ${r.license_version ?? ''}`.trim(),
      source_url: r.foreign_landing_url ?? r.url,
    }));
}

async function download(c: Candidate, dest: string): Promise<boolean> {
  try {
    const res = await fetch(c.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    if (!res.ok) return false;
    const type = res.headers.get('content-type') ?? '';
    if (!/^image\/(jpeg|png|webp)/.test(type)) return false;
    const len = Number(res.headers.get('content-length') ?? '0');
    if (len > MAX_BYTES) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES || buf.length < 5000) return false;
    writeFileSync(dest, buf);
    return true;
  } catch {
    return false;
  }
}

/** Abstract gradient artwork in brand colours, used when no photo is available. */
export function generatedArt(brand: string, accent: string, seed: string): string {
  const h = hashString(seed);
  const cx1 = 20 + (h % 60);
  const cy1 = 20 + ((h >> 8) % 60);
  const cx2 = 30 + ((h >> 16) % 60);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
<defs>
<radialGradient id="a" cx="${cx1}%" cy="${cy1}%" r="70%"><stop offset="0" stop-color="${accent}" stop-opacity=".85"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>
<radialGradient id="b" cx="${cx2}%" cy="80%" r="80%"><stop offset="0" stop-color="#ffffff" stop-opacity=".35"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="1200" height="800" fill="${brand}"/><rect width="1200" height="800" fill="url(#a)"/><rect width="1200" height="800" fill="url(#b)"/>
<g fill="none" stroke="#fff" stroke-opacity=".12"><circle cx="${200 + (h % 800)}" cy="400" r="260"/><circle cx="${200 + (h % 800)}" cy="400" r="340"/><circle cx="${200 + (h % 800)}" cy="400" r="420"/></g>
</svg>`;
}

const STOP = new Set(['a', 'an', 'the', 'of', 'with', 'and', 'or', 'in', 'on', 'for', 'at', 'to', 'up', 'close', 'background', 'bright', 'clean', 'modern', 'professional', 'happy', 'smiling', 'portrait', 'shot', 'photo', 'image', 'view', 'style', 'high', 'quality']);

/** Stock search works best with 1-3 concrete nouns; models tend to write long descriptions. */
export function simplifyQueries(queries: string[], fallback: string): string[][] {
  const anchor = fallback.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w) && !['website', 'site', 'web', 'page', 'landing', 'app'].includes(w)).slice(0, 2).join(' ');
  return queries.map((q) => {
    const words = q.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w));
    // Keep the industry in every variant so "family" never becomes a lone search (puppies, couples...).
    const withAnchor = (ws: string[]) => (anchor && !ws.some((w) => anchor.includes(w)) ? [...ws.slice(0, 2), anchor].join(' ') : ws.join(' '));
    const variants = [withAnchor(words.slice(0, 3)), withAnchor(words.slice(0, 2)), anchor].filter(Boolean);
    return [...new Set(variants)];
  });
}

export async function gatherImages(opts: {
  queries: string[];
  publicDir: string;
  brand: string;
  accent: string;
  pexelsKey: string | null;
  target?: number;
  /** Broad term used when specific queries find nothing (e.g. the site type). */
  fallbackQuery?: string;
}): Promise<DownloadedImage[]> {
  const target = opts.target ?? 6;
  const queries = opts.queries.length ? opts.queries : [opts.fallbackQuery ?? 'office'];
  const variantsFor = simplifyQueries(queries, opts.fallbackQuery ?? queries[0] ?? 'office');
  const out: DownloadedImage[] = [];
  const seen = new Set<string>();
  const perQuery = Math.max(1, Math.ceil(target / queries.length));

  for (const [qi, q] of queries.entries()) {
    if (out.length >= target) break;
    let candidates: Candidate[] = [];
    for (const variant of variantsFor[qi] ?? [q]) {
      try {
        candidates = opts.pexelsKey ? await pexels(variant, opts.pexelsKey, perQuery + 1) : await openverse(variant, perQuery + 2);
      } catch (err) {
        log.warn(`Image search failed for "${variant}": ${errorMessage(err)}`);
        if (opts.pexelsKey) candidates = await openverse(variant, perQuery + 2).catch(() => []);
      }
      candidates = candidates.filter((c) => !seen.has(c.url));
      if (candidates.length) break;
    }
    let taken = 0;
    for (const c of candidates) {
      if (taken >= perQuery || out.length >= target || seen.has(c.url)) continue;
      seen.add(c.url);
      const key = `img-${out.length + 1}`;
      const ext = /\.png(\?|$)/i.test(c.url) ? 'png' : /\.webp(\?|$)/i.test(c.url) ? 'webp' : 'jpg';
      const file = `${key}.${ext}`;
      if (await download(c, join(opts.publicDir, file))) {
        out.push({ key, src: `/images/${file}`, alt: c.alt, credit: c.credit, license: c.license, source_url: c.source_url });
        taken++;
      }
    }
  }
  while (out.length < Math.min(3, target)) {
    const key = `img-${out.length + 1}`;
    writeFileSync(join(opts.publicDir, `${key}.svg`), generatedArt(opts.brand, opts.accent, `${opts.brand}-${key}`));
    out.push({ key, src: `/images/${key}.svg`, alt: `${queries[out.length % queries.length]} artwork` });
  }
  return out;
}
