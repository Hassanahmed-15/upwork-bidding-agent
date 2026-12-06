import type { Metadata, Viewport } from 'next';
import { Providers } from '@/components/app-shell';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Bidding Agent', template: '%s · Bidding Agent' },
  description: 'Personal AI Upwork bidding agent: job discovery, approvals, demos and proposals.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f7f9' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0f17' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
