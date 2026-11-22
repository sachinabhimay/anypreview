'use client';
import { useState } from 'react';
import { Viewer } from '@/components/viewer/doc-viewer';
import { sampleUrl } from '@/lib/samples';

const PICKS = [
  { id: 'docx', label: 'Word', file: 'report.docx' },
  { id: 'xlsx', label: 'Excel', file: 'budget.xlsx' },
  { id: 'pptx', label: 'PowerPoint', file: 'slides.pptx' },
  { id: 'pdf', label: 'PDF', file: 'report.pdf' },
  { id: 'odt', label: 'OpenDocument', file: 'open.odt' },
  { id: 'csv', label: 'CSV', file: 'people.csv' },
  { id: 'md', label: 'Markdown', file: 'README.md' },
  { id: 'code', label: 'Code', file: 'app.ts' },
  { id: 'eml', label: 'Email', file: 'message.eml' },
  { id: 'tiff', label: 'TIFF', file: 'scan.tiff' },
] as const;

/** The first thing on the page: the real viewer, with a strip to switch the file it shows. */
export function LiveViewer() {
  const [pick, setPick] = useState<(typeof PICKS)[number]>(PICKS[0]);
  return (
    <figure className="flex flex-col gap-3">
      <div role="radiogroup" aria-label="File to show" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
        {PICKS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={p.id === pick.id}
            onClick={() => setPick(p)}
            className="shrink-0 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-checked:bg-highlighter aria-checked:font-medium aria-checked:text-[#172033]"
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="h-[min(72vh,640px)] min-h-[420px] overflow-hidden rounded-xl border bg-card shadow-[0_1px_0_var(--rule),0_12px_32px_-12px_rgb(23_32_51/0.18)]">
        <Viewer key={pick.file} source={sampleUrl(pick.file)} fileName={pick.file} />
      </div>
      <figcaption className="text-sm text-muted-foreground">
        This is the library itself, running in your browser on <span className="font-mono text-foreground">{pick.file}</span>. Press Ctrl+F (⌘F on a Mac) inside it to search.
      </figcaption>
    </figure>
  );
}
