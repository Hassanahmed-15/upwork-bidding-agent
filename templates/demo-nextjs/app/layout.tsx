import type { Metadata, Viewport } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import './globals.css';
import { aiOn, site } from '@/lib/content';
import { ChatLauncher } from '@/components/blocks/ai';
import { Navbar } from '@/components/site/Navbar';
import { Footer } from '@/components/site/Footer';

export const metadata: Metadata = {
  title: { default: `${site.brand} | ${site.tagline}`, template: `%s | ${site.brand}` },
  description: site.description,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: site.colors.brand };

const themeVars = {
  '--brand': site.colors.brand,
  '--brand-contrast': site.colors.brandContrast,
  '--accent': site.colors.accent,
  '--accent-contrast': site.colors.accentContrast,
  '--font-heading-family': site.fonts.heading,
  '--font-body-family': site.fonts.body,
} as CSSProperties;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme={site.theme} style={themeVars}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href={site.fonts.googleFontsHref} />
      </head>
      <body className="min-h-screen flex flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-brand focus:px-3 focus:py-2 focus:text-brand-contrast">
          Skip to content
        </a>
        <Navbar />
        <main id="main" className="flex-1">
          {children}
        </main>
        <Footer />
        {aiOn('chat_assistant') && <ChatLauncher />}
      </body>
    </html>
  );
}
