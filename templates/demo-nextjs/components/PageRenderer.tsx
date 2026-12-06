import { notFound } from 'next/navigation';
import { getPage } from '@/lib/content';
import type { Section } from '@/lib/types';
import { customComponents } from './custom/registry';
import { About, Cta, Dashboard, Features, Hero, Stats, Team, Testimonials, Timeline } from './blocks/static';
import { Faq, FormBlock, Gallery, Listing, Menu, Pricing } from './blocks/interactive';
import { Heading, Shell } from './blocks/primitives';

function Custom({ s, tinted }: { s: Section; tinted: boolean }) {
  const Cmp = s.custom_component ? customComponents[s.custom_component] : undefined;
  if (!Cmp) return <Features s={s} tinted={tinted} />;
  return (
    <Shell section={s} tinted={tinted}>
      <Heading section={s} />
      <div className="mt-10" data-custom-component={s.custom_component}>
        <Cmp />
      </div>
    </Shell>
  );
}

function Block({ s, tinted }: { s: Section; tinted: boolean }) {
  switch (s.kind) {
    case 'hero':
      return <Hero s={s} />;
    case 'features':
    case 'services':
      return <Features s={s} tinted={tinted} />;
    case 'about':
      return <About s={s} tinted={tinted} />;
    case 'gallery':
      return <Gallery s={s} tinted={tinted} />;
    case 'testimonials':
      return <Testimonials s={s} tinted={tinted} />;
    case 'pricing':
      return <Pricing s={s} tinted={tinted} />;
    case 'faq':
      return <Faq s={s} tinted={tinted} />;
    case 'cta':
      return <Cta s={s} />;
    case 'contact':
      return <FormBlock s={s} tinted={tinted} withContact />;
    case 'form':
      return <FormBlock s={s} tinted={tinted} />;
    case 'stats':
      return <Stats s={s} tinted={tinted} />;
    case 'team':
      return <Team s={s} tinted={tinted} />;
    case 'menu':
      return <Menu s={s} tinted={tinted} />;
    case 'listing':
      return <Listing s={s} tinted={tinted} />;
    case 'dashboard':
      return <Dashboard s={s} tinted={tinted} />;
    case 'timeline':
      return <Timeline s={s} tinted={tinted} />;
    case 'custom':
      return <Custom s={s} tinted={tinted} />;
    default:
      return <Features s={s} tinted={tinted} />;
  }
}

export function PageRenderer({ path }: { path: string }) {
  const page = getPage(path);
  if (!page) notFound();
  let band = 0;
  return (
    <>
      {page.sections.map((s) => {
        // Alternate tinted bands between non-hero sections for rhythm.
        const tinted = s.kind !== 'hero' && s.kind !== 'cta' && band++ % 2 === 1;
        return <Block key={s.id} s={s} tinted={tinted} />;
      })}
    </>
  );
}
