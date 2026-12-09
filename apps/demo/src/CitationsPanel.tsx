// Citations demo: a made-up answer about the open sample, with the places it came from. The viewer's
// own Citations panel (`showCitations`) lists them with their statuses. This card shows the answer,
// whose [n] markers go to their citations, and a playground to edit the citations as JSON.
import { useEffect, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Citation } from '@anypreview/react';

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
    text: 'The deck opens with its title [1]; its second slide is cited whole [2]; the third slide draws a star [3] and a callout [4].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'region', page: 1, box: [0.05, 0.25, 0.9, 0.3], units: 'fraction' } },
      { id: '2', label: '[2]', target: { type: 'pages', from: 2 } },
      // A shape by name, and by its id in the file (C3).
      { id: '3', label: '[3]', target: { type: 'slide', slide: 3, shape: 'Star' } },
      { id: '4', label: '[4]', target: { type: 'slide', slide: 3, shape: '14' } },
    ],
  },
  'budget.xlsx': {
    text: 'January’s revenue and costs [1] explain the margin; a note on the sheet covers March [2]; the Data sheet lists every order total [3].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'cells', sheet: 'Summary', range: 'B4:C4' } },
      // G4 is merged down to G7: the whole note is marked.
      { id: '2', label: '[2]', target: { type: 'cells', sheet: 'Summary', range: 'G4' } },
      { id: '3', label: '[3]', target: { type: 'cells', sheet: 'Data', range: 'E:E' } },
    ],
  },
  'people.csv': {
    text: 'The first three people in the file [1] and where they lived [2].',
    citations: [
      { id: '1', label: '[1]', target: { type: 'cells', sheet: 1, range: 'B2:B4' } },
      { id: '2', label: '[2]', target: { type: 'cells', sheet: 1, range: 'D2:D4' } },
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

/** The answer's text with each `[n]` marker as a button that goes to the citation labelled `[n]`. */
function AnswerText({ text, citations, active, onGoTo }: { text: string; citations: Citation[]; active?: string; onGoTo: (id: string) => void }) {
  return (
    <p className="demo__answer">
      {text.split(/(\[\d+\])/).map((part, i) => {
        const c = citations.find((x) => x.label === part);
        return c ? (
          <button key={i} type="button" className="demo__cite" aria-current={active === c.id || undefined} aria-label={`Citation ${part}`} onClick={() => onGoTo(c.id)}>
            {part}
          </button>
        ) : (
          part
        );
      })}
    </p>
  );
}

type Tab = 'answer' | 'playground';

export function CitationsPanel({
  answer,
  citations,
  active,
  onGoTo,
  onStep,
  onSet,
}: {
  answer?: Answer;
  citations: Citation[];
  active?: string;
  onGoTo: (id: string) => void;
  onStep: (dir: 'next' | 'prev') => void;
  onSet: (list: Citation[]) => void;
}) {
  const [tab, setTab] = useState<Tab>('answer');
  const [quote, setQuote] = useState('');
  const [json, setJson] = useState(() => JSON.stringify(citations, null, 2));
  const [error, setError] = useState<string>();
  const ids = useId();
  // A new sample, or a quote added: show its citations in the editor.
  useEffect(() => {
    setJson(JSON.stringify(citations, null, 2));
    setError(undefined);
  }, [citations]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const q = quote.trim();
    if (!q) return;
    onSet([...citations, { id: `own-${citations.length + 1}`, label: `[${citations.length + 1}]`, target: { type: 'quote', quote: q } }]);
    setQuote('');
  };
  const apply = (e: FormEvent) => {
    e.preventDefault();
    try {
      const list = JSON.parse(json) as unknown;
      if (!Array.isArray(list) || !list.every((c) => c && typeof c === 'object' && typeof c.id === 'string' && c.target && typeof c.target.type === 'string'))
        throw new Error('Expected an array of { id, label?, target: { type, … } }.');
      setError(undefined);
      onSet(list as Citation[]);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const tabs: Array<[Tab, string]> = [
    ['answer', 'Answer'],
    ['playground', 'Playground'],
  ];
  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = tab === 'answer' ? 'playground' : 'answer';
    setTab(next);
    document.getElementById(`${ids}-${next}`)?.focus();
  };

  return (
    <section className="demo__card demo__citations">
      <h2>Citations</h2>
      <div className="demo__seg demo__tabs" role="tablist" aria-label="Citations demo">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            id={`${ids}-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`${ids}-${id}-panel`}
            tabIndex={tab === id ? 0 : -1}
            onKeyDown={onTabKey}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'answer' ? (
        <div role="tabpanel" id={`${ids}-answer-panel`} aria-labelledby={`${ids}-answer`}>
          {answer ? (
            <AnswerText text={answer.text} citations={citations} active={active} onGoTo={onGoTo} />
          ) : (
            <p className="demo__muted">No sample answer for this file. Quote some text from it below, or use the playground.</p>
          )}
          {citations.length > 0 && (
            <div className="demo__citenav">
              <button type="button" onClick={() => onStep('prev')}>
                ← Previous
              </button>
              <button type="button" onClick={() => onStep('next')}>
                Next →
              </button>
            </div>
          )}
          <p className="demo__fineprint">
            The viewer's side panel lists every citation and its status. In the document, <kbd>]</kbd> and <kbd>[</kbd> go to the next and previous citation, and Tab reaches each highlight.
          </p>
          <form className="demo__url" onSubmit={add}>
            <input value={quote} onChange={(e) => setQuote(e.target.value)} placeholder="Quote text to cite…" aria-label="Quote to cite" />
            <button type="submit">Cite</button>
          </form>
        </div>
      ) : (
        <form role="tabpanel" id={`${ids}-playground-panel`} aria-labelledby={`${ids}-playground`} className="demo__playground" onSubmit={apply}>
          <label htmlFor={`${ids}-json`}>Citations (JSON)</label>
          <textarea id={`${ids}-json`} value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} rows={14} aria-invalid={!!error || undefined} aria-describedby={error ? `${ids}-error` : undefined} />
          {error && (
            <p id={`${ids}-error`} className="demo__error" role="alert">
              {error}
            </p>
          )}
          <button type="submit">Apply</button>
        </form>
      )}
    </section>
  );
}
