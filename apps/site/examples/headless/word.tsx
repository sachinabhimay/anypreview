'use client';
// A Word reader: a table of contents built from the document's headings, "Page 3 of 12",
// fit-to-width by default, search and print.
import { useState } from 'react';
import { DocumentSurface, useDocViewer, useDocumentSearch, useOutline, type DocSource, type OutlineItem } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function WordReader({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source, defaultZoom: 'fit-width' });
  const headings = useOutline(viewer); // Heading 1, 2, 3… nested, each with the page it is on
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query, { wholeWord: true });

  return (
    <div className="flex h-full text-sm">
      <aside className="w-52 shrink-0 overflow-y-auto border-r p-3">
        <h4 className="mb-2 font-semibold">Contents</h4>
        <Toc items={headings} current={viewer.page} onPick={viewer.goToOutline} />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b p-2">
          <span>{viewer.page ? `Page ${viewer.page} of ${viewer.pageCount}` : 'Loading…'}</span>
          <input className="rounded border px-2" placeholder="Find whole words" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <span>{results.count} found</span>}
          <button className="ml-auto" onClick={() => viewer.setZoom(viewer.zoom === 'fit-page' ? 'fit-width' : 'fit-page')}>
            {viewer.zoom === 'fit-page' ? 'Fit width' : 'Whole page'}
          </button>
          <button onClick={() => void viewer.print()}>Print</button>
          <button onClick={viewer.download}>Download .docx</button>
        </header>
        <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
      </main>
    </div>
  );
}

function Toc({ items, current, onPick }: { items: OutlineItem[]; current?: number; onPick: (item: OutlineItem) => void }) {
  return (
    <ol className="space-y-1 pl-2">
      {items.map((h, i) => (
        <li key={i}>
          <button className={`text-left ${h.page === current ? 'font-semibold' : ''}`} onClick={() => onPick(h)}>
            {h.title} <span className="opacity-60">{h.page}</span>
          </button>
          {h.items?.length ? <Toc items={h.items} current={current} onPick={onPick} /> : null}
        </li>
      ))}
    </ol>
  );
}
