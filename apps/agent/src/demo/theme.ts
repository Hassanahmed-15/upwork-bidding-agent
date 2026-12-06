import type { DemoPlan } from '@uba/shared';

function luminance(hex: string): number {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastText(hex: string): string {
  return luminance(hex) > 0.4 ? '#0b0f17' : '#ffffff';
}

/** Darken colours that are too light to carry white text and still read on white backgrounds. */
export function usableBrand(hex: string): string {
  let n = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(n)) n = '4f46e5';
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16));
  let guard = 0;
  while (luminance(`#${[r, g, b].map((c) => c!.toString(16).padStart(2, '0')).join('')}`) > 0.35 && guard++ < 20) {
    r = Math.round(r! * 0.85);
    g = Math.round(g! * 0.85);
    b = Math.round(b! * 0.85);
  }
  return `#${[r, g, b].map((c) => c!.toString(16).padStart(2, '0')).join('')}`;
}

const FONT_SETS: Record<DemoPlan['font_style'], { heading: string; body: string }[]> = {
  'modern-sans': [
    { heading: 'Plus Jakarta Sans', body: 'Inter' },
    { heading: 'Manrope', body: 'Inter' },
    { heading: 'Outfit', body: 'DM Sans' },
  ],
  'elegant-serif': [
    { heading: 'Playfair Display', body: 'Lato' },
    { heading: 'Cormorant Garamond', body: 'Montserrat' },
    { heading: 'DM Serif Display', body: 'DM Sans' },
  ],
  geometric: [
    { heading: 'Space Grotesk', body: 'Manrope' },
    { heading: 'Sora', body: 'Inter' },
    { heading: 'Urbanist', body: 'Work Sans' },
  ],
  'friendly-rounded': [
    { heading: 'Nunito', body: 'Nunito Sans' },
    { heading: 'Quicksand', body: 'Nunito Sans' },
    { heading: 'Fredoka', body: 'Rubik' },
  ],
};

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickFonts(plan: DemoPlan) {
  const sets = FONT_SETS[plan.font_style];
  const f = sets[hashString(plan.brand_name) % sets.length]!;
  const fam = (name: string, weights: string) => `family=${name.replace(/ /g, '+')}:wght@${weights}`;
  return {
    heading: `'${f.heading}'`,
    body: `'${f.body}'`,
    googleFontsHref: `https://fonts.googleapis.com/css2?${fam(f.heading, '500;600;700')}&${fam(f.body, '400;500;600')}&display=swap`,
  };
}
