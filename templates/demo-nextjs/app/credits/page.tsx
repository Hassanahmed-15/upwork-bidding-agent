import { site } from '@/lib/content';

export const metadata = { title: 'Image credits' };

export default function Credits() {
  return (
    <section className="mx-auto max-w-3xl px-5 py-20 sm:px-8">
      <h1 className="text-3xl font-semibold">Image credits</h1>
      <p className="mt-3 text-muted">Photos used in this concept demo and their licences.</p>
      <ul className="mt-8 divide-y divide-line rounded-2xl border border-line">
        {site.images.map((img) => (
          <li key={img.key} className="flex gap-4 p-4 text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img.src} alt="" className="h-14 w-20 shrink-0 rounded-lg object-cover" />
            <div>
              <p className="font-medium">{img.alt}</p>
              <p className="text-muted">
                {img.credit ?? 'Generated artwork'}
                {img.license ? ` · ${img.license}` : ''}
              </p>
              {img.source_url && (
                <a href={img.source_url} className="text-brand underline" target="_blank" rel="noopener noreferrer">
                  Source
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
