import type { Metadata } from 'next';
import { Playground } from '@/components/playground/playground';
import { appName, siteImage } from '@/lib/shared';

export const metadata: Metadata = {
  title: 'Playground',
  description:
    'Open a Word, Excel, PowerPoint, PDF or other file in the AnyPreview React viewer, turn on editing to annotate PDFs, fill in forms and edit Word, Excel and CSV files, try citations from AI answers, then copy the code. Files stay in your browser.',
  alternates: { canonical: '/playground' },
  openGraph: { type: 'website', siteName: appName, url: '/playground', images: siteImage },
};

export default function PlaygroundPage() {
  return (
    <main className="flex h-[calc(100dvh-var(--fd-nav-height,56px))] min-h-[480px] flex-col lg:min-h-[640px]">
      <h1 className="sr-only">Playground</h1>
      <Playground />
    </main>
  );
}
