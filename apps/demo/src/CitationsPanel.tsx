// Citations demo: a made-up answer about the open sample, with the places it came from. Each
// citation shows its status; clicking one goes there. A quote of your own can be added to the list.
import { useState, type FormEvent } from 'react';
import type { Citation, CitationResult } from '@anypreview/react';

interface Answer {
  text: string;
  citations: Citation[];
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
    ],
  },
  'report.docx': {
    text: 'Delivery stayed on schedule [1], previews now open in under a second [2], and the appendix uses a landscape section [3].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'quote', quote: 'Delivery stayed on schedule through the quarter.', page: 3 } },
      { id: '2', label: '[2]', target: { type: 'quote', quote: 'the average time to open a document fell from several seconds to well under one second' } },
      { id: '3', label: '[3]', target: { type: 'quote', quote: 'Appendix: landscape section', page: 5 } },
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
              const quoteText = c.target.type === 'quote' ? c.target.quote : c.target.type;
              return (
                <li key={c.id}>
                  <button type="button" aria-current={active === c.id || undefined} data-status={status} onClick={() => onGoTo(c.id)}>
                    <strong>{c.label ?? c.id}</strong> <span>{quoteText}</span>
                    <small>
                      {STATUS[status]}
                      {r?.page ? ` · page ${r.page}` : ''}
                      {r?.alsoOn?.length ? ` · also on ${r.alsoOn.join(', ')}` : ''}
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
