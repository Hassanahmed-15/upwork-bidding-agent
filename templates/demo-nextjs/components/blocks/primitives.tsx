import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { cx, href, image } from '@/lib/content';
import type { Link as LinkT, Section } from '@/lib/types';

export function Shell({ section, children, className, tinted }: { section: Section; children: ReactNode; className?: string; tinted?: boolean }) {
  return (
    <section id={section.id} data-section={section.kind} className={cx('scroll-mt-20 py-16 sm:py-24', tinted && 'bg-surface-2', className)}>
      <div className="mx-auto max-w-6xl px-5 sm:px-8">{children}</div>
    </section>
  );
}

export function Heading({ section, center, light }: { section: Section; center?: boolean; light?: boolean }) {
  return (
    <div className={cx('max-w-2xl', center && 'mx-auto text-center')}>
      {section.eyebrow && (
        <p className={cx('mb-3 text-sm font-semibold uppercase tracking-[0.14em]', light ? 'text-white/80' : 'text-brand')}>{section.eyebrow}</p>
      )}
      <h2 className={cx('text-3xl font-semibold leading-tight sm:text-4xl', light && 'text-white')}>{section.heading}</h2>
      {section.subheading && <p className={cx('mt-4 text-lg leading-relaxed', light ? 'text-white/85' : 'text-muted')}>{section.subheading}</p>}
    </div>
  );
}

export function ButtonLink({ link, variant = 'primary', className }: { link?: LinkT; variant?: 'primary' | 'secondary' | 'light'; className?: string }) {
  if (!link?.label) return null;
  const styles = {
    primary: 'bg-brand text-brand-contrast shadow-lg shadow-black/5 hover:opacity-90',
    secondary: 'border border-line bg-surface text-ink hover:bg-surface-2',
    light: 'bg-white text-slate-900 hover:bg-white/90',
  }[variant];
  return (
    <Link href={href(link.href)} className={cx('inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold transition', styles, className)}>
      {link.label}
      {variant !== 'secondary' && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
    </Link>
  );
}

export function Img({ k, index = 0, className, rounded = true }: { k?: string; index?: number; className?: string; rounded?: boolean }) {
  const img = image(k, index);
  if (!img) {
    return <div className={cx('brand-tint bg-gradient-to-br from-brand/30 to-accent/30', rounded && 'rounded-3xl', className)} role="img" aria-label="Decorative" />;
  }
  return (
    // Static export: plain <img> with lazy loading.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={img.src} alt={img.alt} loading="lazy" decoding="async" className={cx('object-cover', rounded && 'rounded-3xl', className)} />
  );
}

export function Stars({ rating = 5 }: { rating?: number }) {
  const full = Math.round(Math.max(0, Math.min(5, rating)));
  return (
    <div className="flex gap-0.5 text-accent" aria-label={`${full} out of 5 stars`}>
      {Array.from({ length: 5 }, (_, i) => (
        <svg key={i} viewBox="0 0 20 20" className={cx('h-4 w-4', i < full ? 'fill-current' : 'fill-current opacity-25')} aria-hidden="true">
          <path d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.9l-5.2 2.7 1-5.8L1.5 7.7l5.9-.9L10 1.5z" />
        </svg>
      ))}
    </div>
  );
}
