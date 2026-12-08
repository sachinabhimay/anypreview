'use client';
import { useRef, useState } from 'react';
import type { Citation, DocViewerHandle } from '@anypreview/react';
import { Viewer } from './doc-viewer';
import { sampleUrl } from '@/lib/samples';

/** A made-up answer about report.pdf, with the places it came from. */
const ANSWER = 'The PDF is drawn by pdf.js in a Web Worker [1], text stays sharp when zooming [2], and DOCX support is next [3]. It reads scanned pages with OCR [4].';
const CITATIONS: Citation[] = [
  { id: '1', label: '[1]', target: { type: 'quote', quote: 'This PDF is drawn with pdf.js running in a Web Worker.', page: 1 } },
  // A typo: found as an approximate match.
  { id: '2', label: '[2]', target: { type: 'quote', quote: 'Pages are re-rendred at the new scale so text stays sharp.' } },
  { id: '3', label: '[3]', target: { type: 'quote', quote: 'DOCX Own renderer Next', page: 2 } },
  // Not in the document: listed as not found, skipped by next and previous.
  { id: '4', label: '[4]', target: { type: 'quote', quote: 'Scanned pages are read with OCR.' } },
];

/** The citations UX on a docs page: an answer whose markers go to their citations, and the viewer's Citations panel. */
export function CitationsExample({ height = 520 }: { height?: number }) {
  const viewer = useRef<DocViewerHandle>(null);
  const [active, setActive] = useState<string>();
  return (
    <figure className="not-prose my-6">
      <p className="mb-3 rounded-lg border bg-fd-card p-3 text-sm leading-relaxed">
        {ANSWER.split(/(\[\d\])/).map((part, i) => {
          const c = CITATIONS.find((x) => x.label === part);
          return c ? (
            <button
              key={i}
              type="button"
              aria-label={`Citation ${part}`}
              aria-current={active === c.id || undefined}
              className="mx-0.5 rounded bg-fd-accent px-1 font-semibold text-fd-accent-foreground aria-[current]:ring-2 aria-[current]:ring-fd-primary"
              onClick={() => {
                viewer.current?.citations.goTo(c.id);
                setActive(c.id);
              }}
            >
              {part}
            </button>
          ) : (
            part
          );
        })}
      </p>
      <div className="overflow-hidden rounded-xl border" style={{ height }}>
        <Viewer ref={viewer} source={sampleUrl('report.pdf')} fileName="report.pdf" citations={CITATIONS} showCitations onCitationClick={(c) => setActive(c.id)} />
      </div>
      <figcaption className="mt-2 text-sm text-fd-muted-foreground">
        Live: click a marker in the answer or an entry in the panel. With focus in the document, <kbd>]</kbd> and <kbd>[</kbd> step through the citations.
      </figcaption>
    </figure>
  );
}
