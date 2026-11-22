import type { Metadata } from 'next';
import Link from 'next/link';
import { DynamicCodeBlock } from 'fumadocs-ui/components/dynamic-codeblock';
import { CopyCommand } from '@/components/copy-command';
import { LiveViewer } from '@/components/home/live-viewer';
import { buttonVariants } from '@/components/ui/button';
import { appName, pkg, repoUrl, siteUrl, tagline } from '@/lib/shared';

export const metadata: Metadata = {
  title: { absolute: `${appName}: open Word, Excel, PowerPoint and PDF files in React` },
  alternates: { canonical: '/' },
};

const FORMATS: { name: string; types: string; href: string; detail: string }[] = [
  { name: 'Word', types: 'DOCX, DOCM, DOTX', href: '/docs/formats/word', detail: 'Paged layout, styles, tables, headers and footers, footnotes, comments, charts' },
  { name: 'Excel', types: 'XLSX, XLSM, XLTX', href: '/docs/formats/excel', detail: 'Sheet tabs, formulas shown, merges, frozen panes, charts, conditional formatting' },
  { name: 'PowerPoint', types: 'PPTX, PPSX, POTX', href: '/docs/formats/powerpoint', detail: 'Masters and layouts, 187 preset shapes, tables, charts, notes, presenter mode' },
  { name: 'PDF', types: 'PDF', href: '/docs/formats/pdf', detail: 'pdf.js in a worker, text selection, passwords, 1,000-page files stay smooth' },
  { name: 'OpenDocument', types: 'ODT, ODS, ODP', href: '/docs/formats/opendocument', detail: 'LibreOffice files through the same Word, Excel and PowerPoint renderers' },
  { name: 'Spreadsheets and data', types: 'CSV, TSV, JSON, XML', href: '/docs/formats/data', detail: 'Delimiter detection, a million rows windowed, collapsible JSON tree' },
  { name: 'Text and code', types: 'Markdown, 200+ languages, notebooks', href: '/docs/formats/text-and-code', detail: 'Shiki highlighting, sanitised Markdown, Jupyter outputs, huge logs' },
  { name: 'Images', types: 'PNG, JPEG, TIFF, HEIC, SVG, EMF and more', href: '/docs/formats/images', detail: 'Own TIFF and metafile decoders, multi-page scans, scripts in SVG never run' },
  { name: 'Email and archives', types: 'EML, MSG, ZIP', href: '/docs/formats/email-and-archives', detail: 'Messages with attachments, archives with a file tree; each opens in a nested viewer' },
  { name: 'Web and media', types: 'HTML, audio, video', href: '/docs/formats/web-and-media', detail: 'Pages in a locked-down sandbox; native players for media' },
];

const QUICK = `import { DocViewer } from '${pkg.react}';
import '${pkg.react}/styles.css';

export function Preview({ file }: { file: File }) {
  return <DocViewer source={file} />;
}`;

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareSourceCode',
  name: appName,
  description: tagline,
  codeRepository: repoUrl,
  programmingLanguage: ['TypeScript', 'React'],
  license: 'https://opensource.org/licenses/MIT',
  url: siteUrl,
};

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="grid gap-8 pb-10 pt-14 md:grid-cols-[1.15fr_1fr] md:items-end md:pt-20">
        <h1 className="max-w-[16ch] text-4xl font-bold leading-[1.05] tracking-[-0.025em] text-balance sm:text-5xl md:text-[3.6rem]">
          Show any document in your React app.
        </h1>
        <div className="flex flex-col gap-5">
          <p className="max-w-[46ch] text-lg leading-relaxed text-muted-foreground">
            Word, Excel, PowerPoint, PDF and dozens more file types, drawn in the browser. Files never leave the reader&apos;s device, and there is no server to run.
          </p>
          <CopyCommand command={`npm i ${pkg.react}`} />
          <div className="flex flex-wrap gap-2">
            <Link href="/docs" className={buttonVariants({ size: 'lg', className: 'px-4' })}>
              Get started
            </Link>
            <Link href="/playground" className={buttonVariants({ size: 'lg', variant: 'outline', className: 'bg-card px-4' })}>
              Try your own file
            </Link>
          </div>
        </div>
      </section>

      <LiveViewer />

      <section className="mt-24 grid gap-10 md:grid-cols-[1fr_2fr]" aria-labelledby="formats">
        <div>
          <h2 id="formats" className="text-2xl font-semibold tracking-tight">
            What it opens
          </h2>
          <p className="mt-3 max-w-[34ch] text-muted-foreground">
            Detected from the file&apos;s bytes, not its name, so a mislabelled upload still opens with the right renderer.
          </p>
        </div>
        <dl className="divide-y border-y">
          {FORMATS.map((f) => (
            <div key={f.name} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:gap-6">
              <dt>
                <Link href={f.href} className="font-medium underline-offset-4 hover:underline">
                  {f.name}
                </Link>
                <div className="text-sm text-muted-foreground">{f.types}</div>
              </dt>
              <dd className="text-[0.95rem] leading-relaxed">{f.detail}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-24 grid gap-10 md:grid-cols-[1fr_2fr]" aria-labelledby="start">
        <div>
          <h2 id="start" className="text-2xl font-semibold tracking-tight">
            One component to start
          </h2>
          <p className="mt-3 max-w-[34ch] text-muted-foreground">
            Pass a File, a Blob, bytes or a URL. Toolbar, search, thumbnails, printing and keyboard support come with it. Build your own UI with the hooks when you need to.
          </p>
          <Link href="/docs/headless" className="mt-4 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">
            Read about the headless hooks
          </Link>
        </div>
        <DynamicCodeBlock lang="tsx" code={QUICK} />
      </section>

      <section className="mt-24 grid gap-10 md:grid-cols-[1fr_2fr]" aria-labelledby="why">
        <h2 id="why" className="text-2xl font-semibold tracking-tight">
          Why in the browser
        </h2>
        <ul className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          <li>
            <h3 className="font-medium">Private by default</h3>
            <p className="mt-1 text-muted-foreground">Contracts, payslips and medical records are read on the device. Nothing is sent to a conversion service.</p>
          </li>
          <li>
            <h3 className="font-medium">No server to pay for</h3>
            <p className="mt-1 text-muted-foreground">No LibreOffice farm, no per-page API pricing. Static hosting is enough.</p>
          </li>
          <li>
            <h3 className="font-medium">Fast on big files</h3>
            <p className="mt-1 text-muted-foreground">Parsing runs in workers, and long PDFs, sheets and logs draw only what is on screen.</p>
          </li>
          <li>
            <h3 className="font-medium">Accessible and translatable</h3>
            <p className="mt-1 text-muted-foreground">Keyboard and screen-reader support, WCAG AA colours, every label translatable, right-to-left ready.</p>
          </li>
        </ul>
      </section>
    </main>
  );
}
