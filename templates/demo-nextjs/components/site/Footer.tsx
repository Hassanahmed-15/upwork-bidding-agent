import Link from 'next/link';
import { Clock, Mail, MapPin, Phone } from 'lucide-react';
import { href, site } from '@/lib/content';

export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="mt-24 border-t border-line bg-surface-2">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:px-8 md:grid-cols-4">
        <div className="md:col-span-2">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand text-sm font-bold text-brand-contrast">{site.brand.slice(0, 1)}</span>
            <span className="text-lg font-semibold">{site.brand}</span>
          </div>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">{site.footer.blurb}</p>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Explore</h3>
          <ul className="mt-4 space-y-2.5 text-sm text-muted">
            {site.nav.map((l) => (
              <li key={l.href}>
                <Link href={href(l.href)} className="hover:text-ink">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Contact</h3>
          <ul className="mt-4 space-y-3 text-sm text-muted">
            {site.contact.phone && (
              <li className="flex items-start gap-2">
                <Phone className="mt-0.5 h-4 w-4 shrink-0" /> {site.contact.phone}
              </li>
            )}
            {site.contact.email && (
              <li className="flex items-start gap-2">
                <Mail className="mt-0.5 h-4 w-4 shrink-0" /> {site.contact.email}
              </li>
            )}
            {site.contact.address && (
              <li className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {site.contact.address}
              </li>
            )}
            {site.contact.hours && (
              <li className="flex items-start gap-2">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" /> {site.contact.hours}
              </li>
            )}
          </ul>
        </div>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>
            © {year} {site.brand}. {site.footer.note}
          </p>
          {site.images.some((i) => i.credit) && (
            <Link href="/credits/" className="hover:text-ink">
              Image credits
            </Link>
          )}
        </div>
      </div>
    </footer>
  );
}
