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
