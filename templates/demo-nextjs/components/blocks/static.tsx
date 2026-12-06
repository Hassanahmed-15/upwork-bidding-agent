import { Check, Quote } from 'lucide-react';
import { cx } from '@/lib/content';
import type { Section } from '@/lib/types';
import { Icon } from '../Icon';
import { ButtonLink, Heading, Img, Shell, Stars } from './primitives';

export function Hero({ s }: { s: Section }) {
  const stats = (s.items ?? []).filter((i) => i.value).slice(0, 3);
  if (s.variant === 'image') {
    return (
      <section id={s.id} data-section="hero" className="relative isolate -mt-16 flex min-h-[88vh] items-center overflow-hidden pt-16">
        <Img k={s.image} rounded={false} className="absolute inset-0 -z-20 h-full w-full" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black/75 via-black/50 to-black/20" />
        <div className="mx-auto w-full max-w-6xl px-5 py-24 sm:px-8">
          <div className="reveal max-w-2xl text-white">
            {s.eyebrow && <p className="mb-5 inline-block rounded-full border border-white/30 bg-white/10 px-4 py-1.5 text-sm font-medium backdrop-blur">{s.eyebrow}</p>}
            <h1 className="text-4xl font-semibold leading-[1.05] sm:text-6xl">{s.heading}</h1>
            {s.subheading && <p className="mt-6 text-lg leading-relaxed text-white/85 sm:text-xl">{s.subheading}</p>}
            <div className="mt-9 flex flex-wrap gap-3">
              <ButtonLink link={s.cta} />
              <ButtonLink link={s.secondary_cta} variant="light" />
            </div>
          </div>
        </div>
      </section>
    );
  }
  if (s.variant === 'centered') {
    return (
      <section id={s.id} data-section="hero" className="brand-gradient relative overflow-hidden pb-16 pt-16 sm:pt-24">
        <div className="reveal mx-auto max-w-4xl px-5 text-center sm:px-8">
          {s.eyebrow && <p className="mb-6 inline-block rounded-full border border-line bg-surface/70 px-4 py-1.5 text-sm font-medium text-brand backdrop-blur">{s.eyebrow}</p>}
          <h1 className="text-4xl font-semibold leading-[1.05] sm:text-6xl">{s.heading}</h1>
          {s.subheading && <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-muted sm:text-xl">{s.subheading}</p>}
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <ButtonLink link={s.cta} />
            <ButtonLink link={s.secondary_cta} variant="secondary" />
          </div>
        </div>
        <div className="mx-auto mt-14 max-w-5xl px-5 sm:px-8">
          <Img k={s.image} className="aspect-[16/8] w-full shadow-2xl shadow-black/10 ring-1 ring-line" />
        </div>
      </section>
    );
  }
  return (
    <section id={s.id} data-section="hero" className="brand-gradient relative overflow-hidden">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 sm:px-8 sm:py-24 lg:grid-cols-2">
        <div className="reveal">
          {s.eyebrow && <p className="mb-5 inline-block rounded-full border border-line bg-surface/70 px-4 py-1.5 text-sm font-medium text-brand">{s.eyebrow}</p>}
          <h1 className="text-4xl font-semibold leading-[1.05] sm:text-5xl lg:text-6xl">{s.heading}</h1>
          {s.subheading && <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">{s.subheading}</p>}
          <div className="mt-9 flex flex-wrap gap-3">
            <ButtonLink link={s.cta} />
            <ButtonLink link={s.secondary_cta} variant="secondary" />
          </div>
          {stats.length > 0 && (
            <dl className="mt-12 grid max-w-md grid-cols-3 gap-6 border-t border-line pt-8">
              {stats.map((st) => (
                <div key={st.title + st.value}>
                  <dt className="text-xs text-muted">{st.label ?? st.title}</dt>
                  <dd className="mt-1 text-2xl font-semibold">{st.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="relative">
          <div className="absolute -inset-4 -z-10 rotate-2 rounded-[2rem] bg-brand/15" />
          <Img k={s.image} className="aspect-[4/5] w-full shadow-2xl shadow-black/15 sm:aspect-[5/5]" />
        </div>
      </div>
    </section>
  );
}

export function Features({ s, tinted }: { s: Section; tinted?: boolean }) {
  const items = s.items ?? [];
  if (s.variant === 'alternating') {
    return (
      <Shell section={s} tinted={tinted}>
        <Heading section={s} center />
        <div className="mt-16 space-y-20">
          {items.map((it, i) => (
            <div key={it.title} className="grid items-center gap-10 md:grid-cols-2">
              <Img k={it.image} index={i + 1} className={cx('aspect-[4/3] w-full', i % 2 === 1 && 'md:order-2')} />
              <div>
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand/10 text-brand">
                  <Icon name={it.icon} className="h-6 w-6" />
                </span>
                <h3 className="mt-5 text-2xl font-semibold">{it.title}</h3>
                {it.description && <p className="mt-3 text-lg leading-relaxed text-muted">{it.description}</p>}
                {it.features && (
                  <ul className="mt-5 space-y-2">
                    {it.features.map((f) => (
                      <li key={f} className="flex gap-2 text-sm">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand" /> {f}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
        </div>
      </Shell>
    );
  }
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} />
      <div className={cx('mt-12 grid gap-5 sm:grid-cols-2', items.length % 3 === 0 || items.length > 4 ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
        {items.map((it, i) => (
          <article key={it.title + i} className="group rounded-3xl border border-line bg-surface p-7 transition hover:-translate-y-1 hover:shadow-xl hover:shadow-black/5">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand/10 text-brand transition group-hover:bg-brand group-hover:text-brand-contrast">
              <Icon name={it.icon} className="h-6 w-6" />
            </span>
            <h3 className="mt-5 text-lg font-semibold">{it.title}</h3>
            {it.description && <p className="mt-2 text-sm leading-relaxed text-muted">{it.description}</p>}
            {(it.price || it.meta) && (
              <p className="mt-4 text-sm font-semibold text-brand">
                {it.price}
                {it.price && it.meta ? ' · ' : ''}
                <span className="font-normal text-muted">{it.meta}</span>
              </p>
            )}
          </article>
        ))}
      </div>
      {s.cta && (
        <div className="mt-10">
          <ButtonLink link={s.cta} variant="secondary" />
        </div>
      )}
    </Shell>
  );
}

export function About({ s, tinted }: { s: Section; tinted?: boolean }) {
  return (
    <Shell section={s} tinted={tinted}>
      <div className="grid items-center gap-12 lg:grid-cols-2">
        <div className="relative">
          <Img k={s.image} index={1} className="aspect-[4/3] w-full shadow-xl shadow-black/10" />
          {s.items?.[0]?.value && (
            <div className="absolute -bottom-6 right-6 rounded-2xl border border-line bg-surface px-6 py-4 shadow-xl">
              <p className="text-3xl font-semibold text-brand">{s.items[0].value}</p>
              <p className="text-xs text-muted">{s.items[0].label ?? s.items[0].title}</p>
            </div>
          )}
        </div>
        <div>
          <Heading section={s} />
          {s.body && <p className="mt-5 leading-relaxed text-muted">{s.body}</p>}
          <ul className="mt-7 grid gap-3 sm:grid-cols-2">
            {(s.items ?? [])
              .filter((i) => !i.value)
              .map((it) => (
                <li key={it.title} className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand text-brand-contrast">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span>
                    <span className="font-medium">{it.title}</span>
                    {it.description && <span className="block text-sm text-muted">{it.description}</span>}
                  </span>
                </li>
              ))}
          </ul>
          {s.cta && (
            <div className="mt-8">
              <ButtonLink link={s.cta} />
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export function Testimonials({ s, tinted }: { s: Section; tinted?: boolean }) {
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      <p className="mt-3 text-center text-xs font-medium uppercase tracking-wider text-muted" data-testid="sample-testimonials">
        Sample testimonials for this concept demo
      </p>
      <div className="mt-10 grid gap-5 md:grid-cols-3">
        {(s.items ?? []).map((it, i) => (
          <figure key={it.title + i} className="flex flex-col rounded-3xl border border-line bg-surface p-7 shadow-sm">
            <Quote className="h-7 w-7 text-brand/40" aria-hidden="true" />
            <blockquote className="mt-4 flex-1 leading-relaxed">“{it.description}”</blockquote>
            <figcaption className="mt-6 flex items-center gap-3 border-t border-line pt-5">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-brand/15 font-semibold text-brand">{it.title.slice(0, 1)}</span>
              <span className="flex-1">
                <span className="block text-sm font-semibold">{it.title}</span>
                {it.meta && <span className="block text-xs text-muted">{it.meta}</span>}
              </span>
              <Stars rating={it.rating ?? 5} />
            </figcaption>
          </figure>
        ))}
      </div>
    </Shell>
  );
}

export function Cta({ s }: { s: Section }) {
  return (
    <section id={s.id} data-section="cta" className="px-5 py-16 sm:px-8">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2rem] bg-brand px-8 py-16 text-center text-brand-contrast sm:px-16">
        <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/10" aria-hidden="true" />
        <div className="absolute -bottom-32 -left-20 h-80 w-80 rounded-full bg-black/10" aria-hidden="true" />
        <div className="relative mx-auto max-w-2xl">
          <h2 className="text-3xl font-semibold sm:text-4xl">{s.heading}</h2>
          {s.subheading && <p className="mt-4 text-lg opacity-90">{s.subheading}</p>}
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <ButtonLink link={s.cta} variant="light" />
            {s.secondary_cta && (
              <a href={s.secondary_cta.href} className="inline-flex items-center rounded-full border border-current/30 px-6 py-3 text-sm font-semibold">
                {s.secondary_cta.label}
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function Stats({ s, tinted }: { s: Section; tinted?: boolean }) {
  return (
    <Shell section={s} tinted={tinted}>
      {s.heading && <Heading section={s} center />}
      <dl className="mt-10 grid grid-cols-2 gap-5 lg:grid-cols-4">
        {(s.items ?? []).map((it, i) => (
          <div key={it.title + i} className="rounded-3xl border border-line bg-surface p-7 text-center">
            <dd className="text-4xl font-semibold text-brand">{it.value ?? it.title}</dd>
            <dt className="mt-2 text-sm text-muted">{it.label ?? it.description ?? it.title}</dt>
          </div>
        ))}
      </dl>
    </Shell>
  );
}

export function Team({ s, tinted }: { s: Section; tinted?: boolean }) {
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} />
      <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {(s.items ?? []).map((it, i) => (
          <article key={it.title + i} className="group">
            <div className="overflow-hidden rounded-3xl">
              <Img k={it.image} index={i + 2} className="aspect-[4/5] w-full transition duration-500 group-hover:scale-105" rounded={false} />
            </div>
            <h3 className="mt-4 font-semibold">{it.title}</h3>
            {it.meta && <p className="text-sm text-brand">{it.meta}</p>}
            {it.description && <p className="mt-2 text-sm text-muted">{it.description}</p>}
          </article>
        ))}
      </div>
    </Shell>
  );
}

export function Timeline({ s, tinted }: { s: Section; tinted?: boolean }) {
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} center />
      <ol className="relative mx-auto mt-14 max-w-3xl space-y-10 border-l-2 border-brand/20 pl-8">
        {(s.items ?? []).map((it, i) => (
          <li key={it.title + i} className="relative">
            <span className="absolute -left-[2.6rem] grid h-9 w-9 place-items-center rounded-full bg-brand text-sm font-bold text-brand-contrast ring-4 ring-surface">
              {i + 1}
            </span>
            {it.meta && <p className="text-xs font-semibold uppercase tracking-wider text-brand">{it.meta}</p>}
            <h3 className="mt-1 text-lg font-semibold">{it.title}</h3>
            {it.description && <p className="mt-2 text-muted">{it.description}</p>}
          </li>
        ))}
      </ol>
    </Shell>
  );
}

export function Dashboard({ s, tinted }: { s: Section; tinted?: boolean }) {
  const items = s.items ?? [];
  const values = items.map((it) => Number(String(it.value ?? '').replace(/[^0-9.]/g, '')) || 0);
  const max = Math.max(1, ...values);
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} />
      <div className="mt-10 overflow-hidden rounded-3xl border border-line bg-surface shadow-xl shadow-black/5">
        <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-5 py-3">
          <span className="h-3 w-3 rounded-full bg-red-400" />
          <span className="h-3 w-3 rounded-full bg-amber-400" />
          <span className="h-3 w-3 rounded-full bg-emerald-400" />
          <span className="ml-3 text-xs text-muted">{s.eyebrow ?? 'Overview'}</span>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
          {items.slice(0, 4).map((it, i) => (
            <div key={it.title + i} className="rounded-2xl border border-line p-5">
              <div className="flex items-center justify-between text-muted">
                <span className="text-xs font-medium">{it.title}</span>
                <Icon name={it.icon} className="h-4 w-4" />
              </div>
              <p className="mt-3 text-2xl font-semibold">{it.value}</p>
              {it.meta && <p className="mt-1 text-xs text-emerald-600">{it.meta}</p>}
            </div>
          ))}
        </div>
        <div className="px-5 pb-6">
          <div className="flex h-48 items-end gap-3 rounded-2xl bg-surface-2 p-5" role="img" aria-label="Chart">
            {items.map((it, i) => (
              <div key={it.title + i} className="flex flex-1 flex-col items-center gap-2">
                <div className="w-full rounded-t-lg bg-brand/80" style={{ height: `${Math.max(8, (values[i]! / max) * 100)}%` }} />
                <span className="truncate text-[10px] text-muted">{it.label ?? it.title}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Shell>
  );
}
