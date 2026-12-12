import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Public_Sans } from 'next/font/google';
import { Provider } from '@/components/provider';
import { appName, siteImage, siteUrl, tagline } from '@/lib/shared';
import './global.css';

const sans = Public_Sans({ subsets: ['latin'], variable: '--font-public-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: document viewer and editor for React`, template: `%s | ${appName}` },
  description: tagline,
  applicationName: appName,
  keywords: [
    'react document viewer',
    'react document editor',
    'docx viewer',
    'docx editor react',
    'xlsx viewer',
    'excel editor react',
    'pptx viewer',
    'pdf viewer',
    'pdf annotation react',
    'pdf form filling',
    'csv editor react',
    'office viewer',
    'file preview',
    'react',
  ],
  openGraph: { type: 'website', siteName: appName, url: siteUrl, images: siteImage },
  twitter: { card: 'summary_large_image', images: siteImage.url },
  // The tab icon (public/icon.svg, light and dark), and a PNG for iOS home screens (a route, so it keeps its .png name in the static export).
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }], apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }] },
  alternates: { canonical: '/' },
  // Google Search Console ownership check for anypreview.pages.dev (HTML tag method: a pages.dev
  // subdomain has no DNS of its own for a TXT record). Keep it while the property is verified.
  verification: { google: 'oxBf5pslGOQi5Vmu20i0ED32xhZ9olxVtM7LgmY3QCw' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f7f9' },
    { media: '(prefers-color-scheme: dark)', color: '#121826' },
  ],
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
