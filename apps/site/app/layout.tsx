import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Public_Sans } from 'next/font/google';
import { Provider } from '@/components/provider';
import { appName, siteUrl, tagline } from '@/lib/shared';
import './global.css';

const sans = Public_Sans({ subsets: ['latin'], variable: '--font-public-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: document viewer for React`, template: `%s | ${appName}` },
  description: tagline,
  applicationName: appName,
  keywords: ['react document viewer', 'docx viewer', 'xlsx viewer', 'pptx viewer', 'pdf viewer', 'office viewer', 'file preview', 'react'],
  openGraph: { type: 'website', siteName: appName, url: siteUrl },
  twitter: { card: 'summary_large_image' },
  alternates: { canonical: '/' },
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
