// Content model rendered by the blocks. Generated into content/*.json by the agent.

export type SectionKind =
  | 'hero'
  | 'features'
  | 'services'
  | 'about'
  | 'gallery'
  | 'testimonials'
  | 'pricing'
  | 'faq'
  | 'cta'
  | 'contact'
  | 'stats'
  | 'team'
  | 'menu'
  | 'listing'
  | 'dashboard'
  | 'form'
  | 'timeline'
  | 'ai_chat'
  | 'ai_generator'
  | 'ai_voice'
  | 'app'
  | 'custom';

export interface Link {
  label: string;
  href: string;
}

export interface Item {
  title: string;
  description?: string;
  icon?: string;
  image?: string;
  price?: string;
  period?: string;
  meta?: string;
  tag?: string;
  rating?: number;
  value?: string;
  label?: string;
  features?: string[];
  highlighted?: boolean;
}

export interface Field {
  name: string;
  label: string;
  type: 'text' | 'email' | 'tel' | 'textarea' | 'select' | 'date' | 'number' | 'time';
  options?: string[];
  required?: boolean;
  placeholder?: string;
}

export interface Section {
  id: string;
  kind: SectionKind;
  variant?: string;
  eyebrow?: string;
  heading: string;
  subheading?: string;
  body?: string;
  image?: string;
  cta?: Link;
  secondary_cta?: Link;
  items?: Item[];
  fields?: Field[];
  submit_label?: string;
  success_message?: string;
  custom_component?: string;
}

export interface Page {
  path: string;
  title: string;
  description: string;
  sections: Section[];
}

export interface ImageAsset {
  key: string;
  src: string;
  alt: string;
  credit?: string;
  license?: string;
  source_url?: string;
}

export interface Site {
  brand: string;
  tagline: string;
  description: string;
  theme: 'light' | 'dark';
  colors: { brand: string; brandContrast: string; accent: string; accentContrast: string };
  fonts: { heading: string; body: string; googleFontsHref: string };
  nav: Link[];
  cta?: Link;
  contact: { email?: string; phone?: string; address?: string; hours?: string };
  footer: { blurb: string; note: string };
  images: ImageAsset[];
}

export type AiFeature = 'chat_assistant' | 'generator' | 'voice_assistant' | 'app';
export type AiMode = 'chat' | 'voice' | 'copilot' | 'generate';

export interface QA {
  q: string;
  a: string;
}

/** Content for the AI blocks (content/ai.json). System prompts are written by the agent and used by the /api/ai function. */
export interface AiContent {
  enabled: boolean;
  features: AiFeature[];
  assistant_name: string;
  role: string;
  greeting: string;
  suggested_prompts: string[];
  /** Answers pre-generated at build time, used when live AI is unavailable. */
  answers: QA[];
  offline_reply: string;
  prompts: Partial<Record<AiMode, string>>;
  generator?: {
    title: string;
    input_label: string;
    input_placeholder: string;
    option_label?: string;
    options?: string[];
    output_label: string;
    cta_label: string;
    examples: { input: string; option?: string; output: string }[];
  };
  app?: {
    name: string;
    nav: string[];
    kpis: { label: string; value: string; trend: string }[];
    table: { title: string; columns: string[]; rows: string[][] };
    copilot_prompts: string[];
    copilot_answers: QA[];
  };
}
