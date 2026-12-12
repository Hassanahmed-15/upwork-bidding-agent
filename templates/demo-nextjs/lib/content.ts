import siteJson from '@/content/site.json';
import pagesJson from '@/content/pages.json';
import aiJson from '@/content/ai.json';
import type { AiContent, ImageAsset, Page, Site } from './types';

export const site = siteJson as unknown as Site;
export const pages = (pagesJson as unknown as { pages: Page[] }).pages;
export const ai = aiJson as unknown as AiContent;
export const aiOn = (f: AiContent['features'][number]) => ai.enabled && ai.features.includes(f);

export function getPage(path: string): Page | undefined {
  return pages.find((p) => p.path === path);
}

const imageMap = new Map(site.images.map((i) => [i.key, i] as const));

export function image(key: string | undefined, index = 0): ImageAsset | null {
  if (key && imageMap.has(key)) return imageMap.get(key)!;
  if (!site.images.length) return null;
  return site.images[index % site.images.length]!;
}

export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

/** Internal links get a trailing slash for static hosting; anchors and external links pass through. */
export function href(link: string): string {
  if (!link || link.startsWith('#') || /^(https?:|mailto:|tel:)/.test(link)) return link || '#';
  const [path, hash] = link.split('#');
  const clean = path === '/' || path === '' ? '/' : `${path!.replace(/\/+$/, '')}/`;
  return hash ? `${clean}#${hash}` : clean;
}
