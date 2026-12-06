'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2, ChevronDown, Mail, MapPin, Phone, Search, X } from 'lucide-react';
import { cx, image, site } from '@/lib/content';
import type { Field, Section } from '@/lib/types';
import { Heading, Img, Shell } from './primitives';

export function Gallery({ s, tinted }: { s: Section; tinted?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const items = s.items?.length ? s.items : site.images.map((i) => ({ title: i.alt, image: i.key }));
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} />
      <div className="mt-12 grid grid-cols-2 gap-4 md:grid-cols-3">
        {items.slice(0, 9).map((it, i) => (
          <button
            key={it.title + i}
            type="button"
            onClick={() => setOpen(i)}
            className={cx('group relative overflow-hidden rounded-3xl text-left', i === 0 && 'md:col-span-2 md:row-span-2')}
            aria-label={`Open image: ${it.title}`}
          >
            <Img k={it.image} index={i} rounded={false} className="aspect-square h-full w-full transition duration-500 group-hover:scale-105" />
            <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 text-sm font-medium text-white opacity-0 transition group-hover:opacity-100">
              {it.title}
            </span>
          </button>
        ))}
      </div>
      {open !== null && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4" role="dialog" aria-modal="true" onClick={() => setOpen(null)}>
          <button type="button" className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white" aria-label="Close" onClick={() => setOpen(null)}>
            <X className="h-6 w-6" />
          </button>
          <figure className="max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <Img k={items[open]!.image} index={open} className="max-h-[80vh] w-full" />
            <figcaption className="mt-3 text-center text-sm text-white/80">{items[open]!.title}</figcaption>
          </figure>
        </div>
      )}
    </Shell>
  );
}

export function Faq({ s, tinted }: { s: Section; tinted?: boolean }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <Shell section={s} tinted={tinted}>
      <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
        <Heading section={s} />
        <div className="divide-y divide-line rounded-3xl border border-line bg-surface">
          {(s.items ?? []).map((it, i) => (
            <div key={it.title + i}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left font-medium"
                aria-expanded={open === i}
                onClick={() => setOpen(open === i ? null : i)}
              >
                {it.title}
                <ChevronDown className={cx('h-5 w-5 shrink-0 text-muted transition', open === i && 'rotate-180 text-brand')} />
              </button>
              {open === i && <p className="px-6 pb-6 text-muted">{it.description}</p>}
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}

export function Pricing({ s, tinted }: { s: Section; tinted?: boolean }) {
  const [yearly, setYearly] = useState(false);
  const hasPeriods = (s.items ?? []).some((i) => /mo|month/i.test(i.period ?? ''));
  const price = (p?: string) => {
    if (!yearly || !p) return p;
    const n = Number(p.replace(/[^0-9.]/g, ''));
    if (!n) return p;
    return p.replace(/[0-9.,]+/, String(Math.round(n * 10)));
  };
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      {hasPeriods && (
        <div className="mt-8 flex justify-center">
          <div className="inline-flex rounded-full border border-line bg-surface p-1 text-sm" role="group" aria-label="Billing period">
            {['Monthly', 'Yearly'].map((label, i) => (
              <button
                key={label}
                type="button"
                aria-pressed={yearly === (i === 1)}
                onClick={() => setYearly(i === 1)}
                className={cx('rounded-full px-5 py-2 font-medium transition', yearly === (i === 1) ? 'bg-brand text-brand-contrast' : 'text-muted')}
              >
                {label}
                {i === 1 && <span className="ml-1 text-xs opacity-80">2 months free</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-12 grid gap-6 lg:grid-cols-3">
        {(s.items ?? []).map((it, i) => (
          <article
            key={it.title + i}
            className={cx(
              'relative flex flex-col rounded-3xl border p-8',
              it.highlighted ? 'border-brand bg-brand text-brand-contrast shadow-2xl shadow-black/10 lg:-translate-y-3' : 'border-line bg-surface',
            )}
          >
            {it.highlighted && <span className="absolute -top-3 left-8 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-contrast">Most popular</span>}
            <h3 className="text-lg font-semibold">{it.title}</h3>
            {it.description && <p className={cx('mt-2 text-sm', it.highlighted ? 'opacity-85' : 'text-muted')}>{it.description}</p>}
            <p className="mt-6 text-4xl font-semibold">
              {price(it.price)}
              {it.period && <span className={cx('ml-1 text-sm font-normal', it.highlighted ? 'opacity-80' : 'text-muted')}>{yearly && /mo|month/i.test(it.period) ? '/year' : it.period}</span>}
            </p>
            <ul className="mt-6 flex-1 space-y-3 text-sm">
              {(it.features ?? []).map((f) => (
                <li key={f} className="flex gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" /> {f}
                </li>
              ))}
            </ul>
            <a
              href="#contact"
              className={cx('mt-8 rounded-full px-5 py-3 text-center text-sm font-semibold transition', it.highlighted ? 'bg-white text-slate-900' : 'bg-brand text-brand-contrast hover:opacity-90')}
            >
              {it.meta || 'Get started'}
            </a>
          </article>
        ))}
      </div>
    </Shell>
  );
}

export function Menu({ s, tinted }: { s: Section; tinted?: boolean }) {
  const items = s.items ?? [];
  const cats = useMemo(() => [...new Set(items.map((i) => i.tag || 'Menu'))], [items]);
  const [cat, setCat] = useState(cats[0] ?? 'Menu');
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      {cats.length > 1 && (
        <div className="mt-8 flex flex-wrap justify-center gap-2" role="tablist">
          {cats.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={cat === c}
              onClick={() => setCat(c)}
              className={cx('rounded-full border px-5 py-2 text-sm font-medium transition', cat === c ? 'border-brand bg-brand text-brand-contrast' : 'border-line hover:border-brand')}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="mx-auto mt-10 grid max-w-4xl gap-x-10 gap-y-6 md:grid-cols-2">
        {items
          .filter((i) => (i.tag || 'Menu') === cat)
          .map((it, i) => (
            <div key={it.title + i} className="flex gap-4 border-b border-dashed border-line pb-5">
              {it.image && <Img k={it.image} index={i} className="h-16 w-16 shrink-0 rounded-2xl" rounded={false} />}
              <div className="flex-1">
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="font-semibold">{it.title}</h3>
                  {it.price && <span className="shrink-0 font-semibold text-brand">{it.price}</span>}
                </div>
                {it.description && <p className="mt-1 text-sm text-muted">{it.description}</p>}
                {it.meta && <p className="mt-1 text-xs font-medium text-accent">{it.meta}</p>}
              </div>
            </div>
          ))}
      </div>
    </Shell>
  );
}

export function Listing({ s, tinted }: { s: Section; tinted?: boolean }) {
  const items = s.items ?? [];
  const tags = useMemo(() => ['All', ...new Set(items.map((i) => i.tag).filter(Boolean) as string[])], [items]);
  const [tag, setTag] = useState('All');
  const [q, setQ] = useState('');
  const shown = items.filter((i) => (tag === 'All' || i.tag === tag) && `${i.title} ${i.description ?? ''} ${i.meta ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} />
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tag === t}
              onClick={() => setTag(t)}
              className={cx('rounded-full border px-4 py-1.5 text-sm transition', tag === t ? 'border-brand bg-brand text-brand-contrast' : 'border-line hover:border-brand')}
            >
              {t}
            </button>
          ))}
        </div>
        <label className="relative block sm:w-64">
          <span className="sr-only">Search</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search..."
            className="w-full rounded-full border border-line bg-surface py-2 pl-9 pr-4 text-sm outline-none focus:border-brand"
          />
        </label>
      </div>
      <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((it, i) => (
          <article key={it.title + i} className="group overflow-hidden rounded-3xl border border-line bg-surface transition hover:shadow-xl hover:shadow-black/5">
            <div className="relative overflow-hidden">
              <Img k={it.image} index={i} rounded={false} className="aspect-[4/3] w-full transition duration-500 group-hover:scale-105" />
              {it.tag && <span className="absolute left-4 top-4 rounded-full bg-surface/90 px-3 py-1 text-xs font-medium backdrop-blur">{it.tag}</span>}
            </div>
            <div className="p-6">
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-semibold">{it.title}</h3>
                {it.price && <span className="shrink-0 font-semibold text-brand">{it.price}</span>}
              </div>
              {it.description && <p className="mt-2 text-sm text-muted">{it.description}</p>}
              {it.meta && <p className="mt-3 text-xs text-muted">{it.meta}</p>}
            </div>
          </article>
        ))}
        {!shown.length && <p className="col-span-full rounded-3xl border border-dashed border-line p-10 text-center text-muted">No results match your filters.</p>}
      </div>
    </Shell>
  );
}

const DEFAULT_FIELDS: Field[] = [
  { name: 'name', label: 'Full name', type: 'text', required: true },
  { name: 'email', label: 'Email', type: 'email', required: true },
  { name: 'message', label: 'How can we help?', type: 'textarea', required: true },
];

export function FormBlock({ s, tinted, withContact }: { s: Section; tinted?: boolean; withContact?: boolean }) {
  const fields = s.fields?.length ? s.fields : DEFAULT_FIELDS;
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    for (const f of fields) {
      const v = (values[f.name] ?? '').trim();
      if (f.required && !v) next[f.name] = `${f.label} is required`;
      else if (f.type === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) next[f.name] = 'Enter a valid email address';
    }
    setErrors(next);
    if (!Object.keys(next).length) setSent(true);
  };

  const input = 'mt-1.5 w-full rounded-xl border border-line bg-surface px-4 py-3 text-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10';

  return (
    <Shell section={s} tinted={tinted}>
      <div className={cx('grid gap-12', withContact && 'lg:grid-cols-[1fr_1.2fr]')}>
        <div>
          <Heading section={s} />
          {s.body && <p className="mt-4 text-muted">{s.body}</p>}
          {withContact && (
            <ul className="mt-8 space-y-4">
              {site.contact.phone && (
                <li className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand/10 text-brand"><Phone className="h-5 w-5" /></span>
                  {site.contact.phone}
                </li>
              )}
              {site.contact.email && (
                <li className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand/10 text-brand"><Mail className="h-5 w-5" /></span>
                  {site.contact.email}
                </li>
              )}
              {site.contact.address && (
                <li className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand/10 text-brand"><MapPin className="h-5 w-5" /></span>
                  {site.contact.address}
                </li>
              )}
            </ul>
          )}
        </div>
        <div className="rounded-3xl border border-line bg-surface p-6 shadow-xl shadow-black/5 sm:p-8">
          {sent ? (
            <div className="py-10 text-center" role="status" data-testid="form-success">
              <CheckCircle2 className="mx-auto h-12 w-12 text-brand" />
              <p className="mt-4 text-lg font-semibold">{s.success_message || 'Thanks! We will be in touch shortly.'}</p>
              <button type="button" className="mt-6 text-sm font-medium text-brand underline" onClick={() => { setSent(false); setValues({}); }}>
                Send another
              </button>
            </div>
          ) : (
            <form noValidate onSubmit={submit} className="grid gap-5 sm:grid-cols-2" aria-label={s.heading}>
              {fields.map((f) => (
                <div key={f.name} className={f.type === 'textarea' ? 'sm:col-span-2' : undefined}>
                  <label htmlFor={`${s.id}-${f.name}`} className="text-sm font-medium">
                    {f.label}
                    {f.required && <span className="text-brand"> *</span>}
                  </label>
                  {f.type === 'textarea' ? (
                    <textarea id={`${s.id}-${f.name}`} name={f.name} rows={4} placeholder={f.placeholder} className={input} value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} aria-invalid={!!errors[f.name]} />
                  ) : f.type === 'select' ? (
                    <select id={`${s.id}-${f.name}`} name={f.name} className={input} value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} aria-invalid={!!errors[f.name]}>
                      <option value="">Select...</option>
                      {(f.options ?? []).map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : (
                    <input id={`${s.id}-${f.name}`} name={f.name} type={f.type} placeholder={f.placeholder} className={input} value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} aria-invalid={!!errors[f.name]} />
                  )}
                  {errors[f.name] && <p className="mt-1 text-xs text-red-600">{errors[f.name]}</p>}
                </div>
              ))}
              <button type="submit" className="rounded-full bg-brand px-6 py-3.5 text-sm font-semibold text-brand-contrast transition hover:opacity-90 sm:col-span-2">
                {s.submit_label || 'Send message'}
              </button>
            </form>
          )}
        </div>
      </div>
    </Shell>
  );
}

export function useImage(key?: string) {
  return image(key);
}
