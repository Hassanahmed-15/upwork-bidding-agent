'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { cx, href, site } from '@/lib/content';

export function Navbar() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => setOpen(false), [pathname]);

  const isActive = (h: string) => {
    const target = href(h).split('#')[0];
    return target === pathname || (target !== '/' && pathname?.startsWith(target ?? ''));
  };

  return (
    <header
      className={cx(
        'sticky top-0 z-40 transition-all duration-300',
        scrolled ? 'border-b border-line bg-surface/90 shadow-sm backdrop-blur-lg' : 'bg-surface/75 backdrop-blur-md',
      )}
    >
      <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8" aria-label="Main">
        <Link href="/" className="flex items-center gap-2.5 font-semibold" data-testid="brand-link">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-brand-contrast shadow-sm">
            {site.brand.slice(0, 1)}
          </span>
          <span className="whitespace-nowrap text-lg tracking-tight" style={{ fontFamily: 'var(--font-heading-family)' }}>
            {site.brand}
          </span>
        </Link>

        <div className="hidden items-center gap-0.5 lg:flex">
          {site.nav.map((l) => (
            <Link
              key={l.href}
              href={href(l.href)}
              className={cx(
                'whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors',
                isActive(l.href) ? 'text-brand' : 'text-muted hover:text-ink',
              )}
            >
              {l.label}
            </Link>
          ))}
          {site.cta && (
            <Link
              href={href(site.cta.href)}
              className="ml-3 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-brand-contrast shadow-sm transition hover:opacity-90"
            >
              {site.cta.label}
            </Link>
          )}
        </div>

        <button
          type="button"
          className="grid h-10 w-10 place-items-center rounded-lg border border-line lg:hidden"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>

      {open && (
        <div className="border-t border-line bg-surface px-5 pb-6 pt-2 lg:hidden">
          {site.nav.map((l) => (
            <Link key={l.href} href={href(l.href)} className="block rounded-lg px-3 py-3 text-base font-medium hover:bg-surface-2">
              {l.label}
            </Link>
          ))}
          {site.cta && (
            <Link
              href={href(site.cta.href)}
              className="mt-3 block rounded-full bg-brand px-5 py-3 text-center font-semibold text-brand-contrast"
            >
              {site.cta.label}
            </Link>
          )}
        </div>
      )}
    </header>
  );
}
