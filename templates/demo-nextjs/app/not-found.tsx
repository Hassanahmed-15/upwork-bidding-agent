import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="mx-auto max-w-xl px-5 py-32 text-center">
      <p className="text-sm font-semibold text-brand">404</p>
      <h1 className="mt-2 text-3xl font-semibold">Page not found</h1>
      <Link href="/" className="mt-8 inline-block rounded-full bg-brand px-6 py-3 text-sm font-semibold text-brand-contrast">
        Back home
      </Link>
    </section>
  );
}
