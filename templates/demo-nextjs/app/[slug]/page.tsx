import type { Metadata } from 'next';
import { PageRenderer } from '@/components/PageRenderer';
import { getPage, pages } from '@/lib/content';

export const dynamicParams = false;

export function generateStaticParams() {
  return pages.filter((p) => p.path !== '/').map((p) => ({ slug: p.path.slice(1) }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = getPage(`/${slug}`);
  return { title: page?.title, description: page?.description };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <PageRenderer path={`/${slug}`} />;
}
