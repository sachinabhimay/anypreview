import type { Metadata } from 'next';
import Link from 'next/link';
import { DynamicCodeBlock } from 'fumadocs-ui/components/dynamic-codeblock';
import { CopyCommand } from '@/components/copy-command';
import { LiveViewer } from '@/components/home/live-viewer';
import { buttonVariants } from '@/components/ui/button';
import { appName, pkg, releaseUrl, repoUrl, siteUrl, tagline, version } from '@/lib/shared';

export const metadata: Metadata = {
  title: { absolute: `${appName}: React document viewer and editor for Word, Excel, PDF and more` },
  description:
    'A React document viewer and editor: open Word, Excel, PowerPoint, PDF and dozens more file types in the browser, then annotate and fill in PDFs and edit Word, Excel and CSV files, saving back to the same format. Nothing is uploaded.',
  alternates: { canonical: '/' },
};

const FORMATS: { name: string; types: string; href: string; detail: string }[] = [
  { name: 'Word', types: 'DOCX, DOCM, DOTX', href: '/docs/formats/word', detail: 'Paged layout, styles, tables, headers and footers, footnotes, comments, tracked changes, charts. Edit paragraphs in place' },
  { name: 'Excel', types: 'XLSX, XLSM, XLTX', href: '/docs/formats/excel', detail: 'Sheet tabs, formulas shown, merges, frozen panes, charts, conditional formatting. Edit cells, formulas, rows and columns' },
  { name: 'PowerPoint', types: 'PPTX, PPSX, POTX', href: '/docs/formats/powerpoint', detail: 'Masters and layouts, 187 preset shapes, tables, charts, notes, presenter mode' },
  { name: 'PDF', types: 'PDF', href: '/docs/formats/pdf', detail: 'pdf.js in a worker, text selection, passwords, 1,000-page files stay smooth. Annotate and fill in forms' },
  { name: 'OpenDocument', types: 'ODT, ODS, ODP', href: '/docs/formats/opendocument', detail: 'LibreOffice files through the same Word, Excel and PowerPoint renderers' },
  { name: 'Office 97–2003', types: 'DOC, XLS, PPT', href: '/docs/formats/office-97-2003', detail: 'Legacy binary Office files, read by our own parsers into the same Word, Excel and PowerPoint renderers' },
  { name: 'Rich Text', types: 'RTF', href: '/docs/formats/rtf', detail: 'Our own RTF reader, drawn by the Word page layout: lists, tables, pictures, links' },
  { name: 'Spreadsheets and data', types: 'CSV, TSV, JSON, XML', href: '/docs/formats/data', detail: 'Delimiter detection, a million rows windowed, collapsible JSON tree. Edit CSV and TSV like a spreadsheet' },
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

/** What editing does, per format (also the page's structured data). */
const EDITING: { name: string; href: string; detail: string }[] = [
  { name: 'PDF', href: '/docs/guides/editing#pdf', detail: 'Highlight, add text, draw and place images, and fill in forms. Saved as an incremental update, so the original bytes stay as they were.' },
  { name: 'Word', href: '/docs/guides/editing#word', detail: 'Click a paragraph to edit it in place: type, split and join paragraphs, and switch bold, italic and underline. Only the edited paragraphs change.' },
  { name: 'Excel', href: '/docs/guides/editing#excel', detail: 'Excel’s keys, a formula bar and formulas that follow your edits. Only the edited cells change; Excel recalculates on open.' },
  { name: 'CSV and TSV', href: '/docs/guides/editing#csv-and-tsv', detail: 'Cells, rows and columns, copy and paste. Saved in the file’s own delimiter, quoting, line endings and encoding.' },
];

const CITE = `import { DocViewer } from '${pkg.react}';
import { fromClaude } from '${pkg.react}/citations';

const { citations } = fromClaude(message, { documentIndex: 0 });

<DocViewer source={file} citations={citations} showCitations />`;

/** What a citation can point at. */
const CITATIONS: { name: string; detail: string }[] = [
  { name: 'Quotes', detail: 'Found even with different line breaks, hyphenation, curly quotes or a few typos, and highlighted in place.' },
  { name: 'Character ranges', detail: 'Offsets into the text extractText returns, so text you sent the model maps back exactly.' },
  { name: 'Pages and boxes', detail: 'Whole pages, or boxes from Textract, Azure Document Intelligence or a PDF library, drawn on the page.' },
  { name: 'Cells and slides', detail: 'Cell ranges in A1 notation or by defined name on a sheet, and whole slides or one shape on a slide, outlined in place.' },
  { name: 'From any provider', detail: 'Adapters for Claude, OpenAI, Gemini, Azure and Textract turn their output into citations, and say what they skipped.' },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareSourceCode',
  name: appName,
  description: tagline,
  keywords: 'react document viewer, react document editor, docx, xlsx, pptx, pdf, pdf annotation, pdf form filling, csv editor, ai citations, citation highlighting',
  featureList: [
    'View Word, Excel, PowerPoint, PDF, OpenDocument, CSV, Markdown, code, images, email and archives',
    ...EDITING.map((e) => `Edit ${e.name}: ${e.detail}`),
    'Undo and redo, save status, autosave and draft recovery',
    'Citations: highlight the quotes, pages, boxes, cells and slides an AI answer came from, with adapters for Claude, OpenAI, Gemini, Azure Document Intelligence and AWS Textract',
  ],
  softwareVersion: version,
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
            Word, Excel, PowerPoint, PDF and dozens more file types, drawn in the browser, and editable when you turn it on. Files never leave the reader&apos;s device, and there is no server to run.
          </p>
          <CopyCommand command={`npm i ${pkg.react}`} />
          <p className="-mt-2 text-sm text-muted-foreground">
            Latest version <span className="font-medium text-foreground tabular-nums">{version}</span> ·{' '}
            <a href={releaseUrl} className="underline underline-offset-4 hover:text-foreground">
              What&apos;s new
            </a>
          </p>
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

      <section className="mt-24 grid gap-10 md:grid-cols-[1fr_2fr]" aria-labelledby="editing">
        <div>
          <h2 id="editing" className="text-2xl font-semibold tracking-tight">
            Edit and save back
          </h2>
          <p className="mt-3 max-w-[34ch] text-muted-foreground">
            Turn on <code className="text-[0.9em]">edit</code> and readers can change the file in place, with undo and redo, a save status, autosave and drafts that survive a reload. Saving writes the same format back and keeps everything they did not touch, byte for byte. Your app decides where the file goes.
          </p>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium">
            <Link href="/docs/guides/editing" className="text-primary underline-offset-4 hover:underline">
              Read about editing
            </Link>
            <Link href="/playground" className="text-primary underline-offset-4 hover:underline">
              Try it in the playground
            </Link>
          </div>
        </div>
        <dl className="divide-y border-y">
          {EDITING.map((e) => (
            <div key={e.name} className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:gap-6">
              <dt>
                <Link href={e.href} className="font-medium underline-offset-4 hover:underline">
                  {e.name}
                </Link>
              </dt>
              <dd className="text-[0.95rem] leading-relaxed">{e.detail}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-24 grid gap-10 md:grid-cols-[1fr_2fr]" aria-labelledby="citations">
        <div>
          <h2 id="citations" className="text-2xl font-semibold tracking-tight">
            Show where an answer came from
          </h2>
          <p className="mt-3 max-w-[34ch] text-muted-foreground">
            Your app asks an AI model about a document and gets citations back. Pass them to the viewer: it finds each one, highlights it, and lists them in a panel so readers can check the answer against the source.
          </p>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium">
            <Link href="/docs/guides/citations" className="text-primary underline-offset-4 hover:underline">
              Read about citations
            </Link>
            <Link href="/playground?sample=report.pdf&citations=examples" className="text-primary underline-offset-4 hover:underline">
              Try citations in the playground
            </Link>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <dl className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
            {CITATIONS.map((c) => (
              <div key={c.name}>
                <dt className="font-medium">{c.name}</dt>
                <dd className="mt-1 text-[0.95rem] leading-relaxed text-muted-foreground">{c.detail}</dd>
              </div>
            ))}
          </dl>
          <DynamicCodeBlock lang="tsx" code={CITE} />
        </div>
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
