// Citations demo: a made-up answer about the open sample, with the places it came from. Each
// citation shows its status; clicking one goes there. A quote of your own can be added to the list.
import { useState, type FormEvent } from 'react';
import type { Citation, CitationResult } from '@anypreview/react';

interface Answer {
  text: string;
  citations: Citation[];
}

/** What a citation points at, for the list. */
function describe(t: Citation['target']): string {
  switch (t.type) {
    case 'quote':
      return t.quote;
    case 'region':
      return `${t.polygon ? 'Polygon' : 'Box'} on page ${t.page} (${t.units})`;
    case 'pages':
      return t.to && t.to !== t.from ? `Pages ${t.from}–${t.to}` : `Page ${t.from}`;
    default:
      return t.type;
  }
}

/** Sample answers, by sample file. */
export const SAMPLE_ANSWERS: Record<string, Answer> = {
  'report.pdf': {
    text: 'The PDF is drawn by pdf.js in a Web Worker [1], text stays sharp when zooming [2], and DOCX support is next on the list [3].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'quote', quote: 'This PDF is drawn with pdf.js running in a Web Worker.', page: 1 } },
      { id: '2', label: '[2]', target: { type: 'quote', quote: 'Pages are re-rendred at the new scale so text stays sharp.' } },
      { id: '3', label: '[3]', target: { type: 'quote', quote: 'DOCX Own renderer Next', page: 2 } },
      { id: '4', label: '[4]', target: { type: 'quote', quote: 'Scanned pages are read with OCR.' } },
      // A layout tool's box in PDF points, from the bottom-left corner (C2).
      { id: '5', label: '[5]', target: { type: 'region', page: 1, box: [56, 560, 500, 120], units: 'pt' } },
      // A whole page (C1D).
      { id: '6', label: '[6]', target: { type: 'pages', from: 2 } },
    ],
  },
  'landscape.png': {
    text: 'The picture is a wide landscape [1], with a feature in its lower right [2].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'region', page: 1, box: [60, 40, 520, 300], units: 'px' } },
      { id: '2', label: '[2]', target: { type: 'region', page: 1, polygon: [0.62, 0.55, 0.95, 0.6, 0.9, 0.95, 0.58, 0.88], units: 'fraction' } },
    ],
  },
  'scan.tiff': {
    text: 'An OCR tool found a block of text near the top of the scan [1].',
    citations: [{ id: '1', label: '[1]', target: { type: 'region', page: 1, box: [0.08, 0.1, 0.84, 0.25], units: 'fraction' } }],
  },
  'slides.pptx': {
    text: 'The deck opens with its title [1]; its second slide is cited whole [2].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'region', page: 1, box: [0.05, 0.25, 0.9, 0.3], units: 'fraction' } },
      { id: '2', label: '[2]', target: { type: 'pages', from: 2 } },
    ],
  },
  'report.docx': {
    text: 'Delivery stayed on schedule [1], previews now open in under a second [2], and the appendix uses a landscape section [3].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'quote', quote: 'Delivery stayed on schedule through the quarter.', page: 3 } },
      { id: '2', label: '[2]', target: { type: 'quote', quote: 'the average time to open a document fell from several seconds to well under one second' } },
      { id: '3', label: '[3]', target: { type: 'quote', quote: 'Appendix: landscape section', page: 5 } },
      // A box 1 in from the top-left corner of the first laid-out page.
      { id: '4', label: '[4]', target: { type: 'region', page: 1, box: [1, 1, 6.5, 1.25], units: 'in' } },
    ],
  },
  'long.docx': {
    text: 'The document has 120 chapters [1]; chapter 100 discusses rendering only the visible pages [2].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'quote', quote: '120 chapters of text, tables and lists' } },
      { id: '2', label: '[2]', target: { type: 'quote', quote: 'Chapter 100, paragraph 2. The next milestone focuses on presentations and on very large files.' } },
    ],
  },
  'README.md': {
    text: 'AnyPreview previews documents without a server [1] and renders Markdown with markdown-it [2].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'quote', quote: 'previews documents in the browser — no server, no uploads' } },
      { id: '2', label: '[2]', target: { type: 'quote', quote: 'Markdown markdown-it Sanitized, highlighted code' } },
    ],
  },
  'notes.txt': {
    text: 'The encoding is detected automatically [1] and tabs are kept [2].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'quote', quote: 'The encoding is detected automatically' } },
      { id: '2', label: '[2]', target: { type: 'quote', quote: 'Tabs are preserved.' } },
    ],
  },
};

const STATUS: Record<CitationResult['status'], string> = {
  pending: 'Looking…',
  found: 'Found',
  approximate: 'Approximate match',
  ambiguous: 'Several matches',
  'not-found': 'Not found',
  unsupported: 'Not supported here',
};

export function CitationsPanel({
  answer,
  citations,
  results,
  active,
  onGoTo,
  onStep,
  onAdd,
}: {
  answer?: Answer;
  citations: Citation[];
  results: CitationResult[];
  active?: string;
  onGoTo: (id: string) => void;
  onStep: (dir: 'next' | 'prev') => void;
  onAdd: (citation: Citation) => void;
}) {
  const [quote, setQuote] = useState('');
  const add = (e: FormEvent) => {
    e.preventDefault();
    const q = quote.trim();
    if (!q) return;
    onAdd({ id: `own-${citations.length + 1}`, label: `[${citations.length + 1}]`, target: { type: 'quote', quote: q } });
    setQuote('');
  };
  return (
    <section className="demo__card demo__citations">
      <h2>Citations</h2>
      {answer ? <p className="demo__answer">{answer.text}</p> : <p className="demo__muted">Quote some text from the document to highlight it.</p>}
      {citations.length > 0 && (
        <>
          <ol className="demo__citelist">
            {citations.map((c) => {
              const r = results.find((x) => x.id === c.id);
              const status = r?.status ?? 'pending';
              const quoteText = describe(c.target);
              return (
                <li key={c.id}>
                  <button type="button" aria-current={active === c.id || undefined} data-status={status} onClick={() => onGoTo(c.id)}>
                    <strong>{c.label ?? c.id}</strong> <span>{quoteText}</span>
                    <small>
                      {STATUS[status]}
                      {r?.page ? ` · page ${r.page}` : ''}
                      {r?.alsoOn?.length ? ` · also on ${r.alsoOn.join(', ')}` : ''}
                      {r?.reason === 'out-of-range' || r?.reason === 'invalid' ? ` · ${r.reason}` : ''}
                    </small>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="demo__citenav">
            <button type="button" onClick={() => onStep('prev')}>
              ← Previous
            </button>
            <button type="button" onClick={() => onStep('next')}>
              Next →
            </button>
          </div>
        </>
      )}
      <form className="demo__url" onSubmit={add}>
        <input value={quote} onChange={(e) => setQuote(e.target.value)} placeholder="Quote text to cite…" aria-label="Quote to cite" />
        <button type="submit">Cite</button>
      </form>
    </section>
  );
}
