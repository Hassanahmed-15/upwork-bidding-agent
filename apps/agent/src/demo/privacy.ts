/**
 * Keeps job-post data out of public demos (Upwork API & MCP Terms §8.2(c), §8.6: MCP
 * outputs may not be shared or exposed to people who are not authorised Upwork users).
 * The model is told to invent brands and write original copy; these checks enforce it.
 */
import { hashString } from './theme';

const GENERIC = new Set(
  'the a an and of for our we us your you my me at in on to with by from about home services service contact team pages page site website web app online new modern best family local city studio group company co inc llc ltd clinic dental dentist dentistry health care medical spa salon restaurant cafe coffee bakery kitchen grill bar shop store boutique fitness gym yoga law legal firm agency consulting realty real estate homes properties construction builders plumbing electric cleaning auto motors school academy church hotel travel tours design photography media marketing digital solutions tech labs next js react tailwind css google maps upwork wordpress shopify wix webflow figma please must need looking hi hello thanks budget week weeks day days monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december'.split(
    ' ',
  ),
);

const BRAND_PREFIXES = ['Northbridge', 'Bluepeak', 'Harborline', 'Oakridge', 'Silverleaf', 'Brightwater', 'Cedarview', 'Clearpath', 'Evergreen', 'Stonegate', 'Lumen', 'Westfield', 'Maplecrest', 'Riverbend', 'Suncrest', 'Ironwood'];

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Capitalised multi-word names in the post (e.g. "Riverside Family Dental", "Dr Sarah Khan"). */
export function properNames(post: string): string[] {
  const out = new Set<string>();
  for (const m of post.matchAll(/\b((?:Dr\.?\s+)?[A-Z][a-zA-Z'’]+(?:\s+(?:&\s+)?[A-Z][a-zA-Z'’]+){1,3})\b/g)) {
    const phrase = m[1]!.trim();
    if (words(phrase).some((w) => !GENERIC.has(w) && w.length > 2)) out.add(phrase);
  }
  return [...out];
}

/** True if the brand shares a distinctive word with the post (likely the client's real name). */
export function brandLeaks(brand: string, post: string): boolean {
  const postWords = new Set(words(post));
  return words(brand).some((w) => w.length > 2 && !GENERIC.has(w) && postWords.has(w));
}

export function inventBrand(siteType: string, seed: string): string {
  const noun = words(siteType).find((w) => GENERIC.has(w) && !['the', 'a', 'an', 'and', 'of', 'website', 'web', 'site', 'page', 'pages', 'app', 'online', 'new', 'modern', 'best', 'local'].includes(w));
  const prefix = BRAND_PREFIXES[hashString(seed) % BRAND_PREFIXES.length]!;
  return noun ? `${prefix} ${noun[0]!.toUpperCase()}${noun.slice(1)}` : `${prefix} Studio`;
}

/** Sentences (or long fragments) from the post that must not appear verbatim in the demo. */
export function postFragments(post: string): string[] {
  return post
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length >= 40);
}

/** Replace the client's names with the invented brand and drop verbatim post text. */
export function scrubText(value: string | undefined, ctx: { names: string[]; fragments: string[]; brand: string }): string | undefined {
  if (!value) return value;
  let v = value;
  for (const n of ctx.names) v = v.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ctx.brand);
  const lower = v.toLowerCase();
  if (ctx.fragments.some((f) => lower.includes(f) || (lower.length >= 40 && f.includes(lower)))) return undefined;
  return v;
}

/** Recursively scrub every string in a JSON-like value. */
export function scrubDeep<T>(value: T, ctx: { names: string[]; fragments: string[]; brand: string }): T {
  if (typeof value === 'string') return (scrubText(value, ctx) ?? '') as T;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, ctx)).filter((v) => v !== '') as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      // Structural fields are not copy.
      out[k] = ['href', 'image', 'icon', 'kind', 'id', 'variant', 'custom_component', 'type', 'name'].includes(k) ? v : scrubDeep(v, ctx);
    }
    return out as T;
  }
  return value;
}
