/**
 * Default portfolio seeded for a new user. Descriptions are taken from each site's
 * own title/meta description (fetched during setup); edit them in Settings.
 */
export interface PortfolioItem {
  title: string;
  url: string;
  description: string;
  tags: string[];
}

/** AI work, offered as a one-click addition in Settings → Portfolio. */
export const AI_PORTFOLIO: PortfolioItem[] = [
  {
    title: 'Aria: AI tutor with cloned voices',
    url: 'https://tutor.onescreenlabs.com',
    description: 'AI tutor that teaches any topic out loud in cloned teacher voices while drawing on a live whiteboard: lesson planner, real-time voice, IGCSE/O/A Level courses, practice exams with photo marking, teacher mode and desktop app. I am the product lead.',
    tags: ['voice cloning', 'tts', 'text-to-speech', 'real-time voice', 'voice agent', 'llm', 'gemini', 'edtech', 'education', 'tutor', 'chatbot', 'ai app'],
  },
  {
    title: 'Voice cloning demo',
    url: 'https://hassan-voice-clone-demo.vercel.app',
    description: 'A voice agent speaking in my own cloned voice, with the consent-first cloning flow (consent sentence, short sample, cloned voice).',
    tags: ['voice cloning', 'voice clone', 'voice agent', 'voice assistant', 'tts', 'text-to-speech', 'consent', 'elevenlabs alternative'],
  },
  {
    title: 'Local vs cloud voice clone comparison',
    url: 'https://hassan-voice-compare.vercel.app',
    description: 'Blind comparison of a fully local, private voice clone (runs on a MacBook) against a Gemini cloud clone of the same voice.',
    tags: ['voice cloning', 'local ai', 'on-device', 'privacy', 'tts', 'mlx', 'apple silicon'],
  },
];

export const DEFAULT_PORTFOLIO: PortfolioItem[] = [
  {
    title: 'Supernotes',
    url: 'https://supernotes.ai',
    description: 'SaaS product site for a video meeting capture tool that cuts meetings into shareable clips.',
    tags: ['saas', 'startup', 'ai', 'product', 'landing page', 'marketing site', 'b2b', 'video'],
  },
  {
    title: '13A Law Chambers',
    url: 'https://13alawchambers.com',
    description: 'Website for a shared chambers of Supreme Court advocates in Islamabad.',
    tags: ['law firm', 'legal', 'professional services', 'corporate', 'business website', 'attorney'],
  },
  {
    title: 'New Varioum',
    url: 'https://newvarioum.com',
    description: 'Client website (add a description in Settings so it can be matched to jobs).',
    tags: ['business website'],
  },
  {
    title: '2a2i Optical Battery Sorter',
    url: 'https://2a2i.co.uk',
    description: 'Product site for an industrial battery-sorting machine built in Britain.',
    tags: ['industrial', 'manufacturing', 'product', 'b2b', 'engineering', 'technology', 'corporate', 'uk'],
  },
  {
    title: 'Raeha (demo)',
    url: 'https://raeha-demo.vercel.app/',
    description: 'Personal brand site for a speaker, coach, attorney and creator, with booking.',
    tags: ['personal brand', 'coach', 'speaker', 'portfolio', 'booking', 'consultant', 'attorney', 'next.js'],
  },
  {
    title: 'TomTom Eats',
    url: 'https://tomtom-eats.vercel.app/',
    description: 'Restaurant site for a Bangkok street food spot in Stockholm, with menu and opening hours.',
    tags: ['restaurant', 'food', 'cafe', 'menu', 'hospitality', 'local business', 'next.js'],
  },
  {
    title: 'AI Stylist demo',
    url: 'https://ai-stylist-demo-alpha.vercel.app/',
    description: 'AI web app: upload a photo, get body shape and colour-season analysis with outfit suggestions.',
    tags: ['ai', 'web app', 'fashion', 'image upload', 'saas', 'next.js', 'personalisation'],
  },
  {
    title: 'Urban Threads virtual fitting room',
    url: 'https://frontend-henna-iota-17.vercel.app/',
    description: 'Fashion e-commerce front end with a virtual fitting room.',
    tags: ['ecommerce', 'fashion', 'retail', 'virtual try-on', 'shop', 'web app', 'react'],
  },
  {
    title: 'Carry Less (Wix Studio)',
    url: 'https://hassankzr2006.wixstudio.com/carry-less',
    description: 'Wix Studio website.',
    tags: ['wix', 'wix studio', 'no-code'],
  },
  {
    title: 'Dual Occupancy Brisbane (Wix Studio)',
    url: 'https://hassankzr2006.wixstudio.com/dual-occupancy',
    description: 'Lead-generation landing page for a Brisbane dual-occupancy builder with a free block check form.',
    tags: ['wix', 'wix studio', 'real estate', 'construction', 'lead generation', 'landing page', 'property', 'australia'],
  },
];

const TECH_TAGS = new Set(['next.js', 'react', 'web app', 'no-code', 'saas', 'ai', 'product', 'b2b', 'technology']);

/**
 * Rank portfolio items for a job by tag/keyword overlap. Returns at most `limit`
 * items that actually match; never pads with irrelevant links.
 */
export function matchPortfolio<T extends PortfolioItem>(items: T[], jobText: string, limit = 3): { item: T; score: number; matched: string[] }[] {
  const text = jobText.toLowerCase();
  const scored = items.map((item) => {
    const matchedAll = item.tags.filter((tag) => {
      const t = tag.toLowerCase();
      return t.length > 2 && new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(text);
    });
    const descWords = item.description
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 5);
    const descHits = descWords.filter((w) => text.includes(w)).length;
    // Tech-stack tags (next.js, react...) say nothing about the client's industry:
    // they add a little weight but can never make a project "relevant" on their own.
    const matched = matchedAll.filter((t) => !TECH_TAGS.has(t.toLowerCase()));
    const techHits = matchedAll.length - matched.length;
    return { item, score: matched.length * 3 + techHits + descHits, matched };
  });
  return scored.filter((s) => s.matched.length > 0 && s.score >= 3).sort((a, b) => b.score - a.score).slice(0, limit);
}
