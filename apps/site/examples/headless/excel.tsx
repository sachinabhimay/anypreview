'use client';
// A workbook viewer. For spreadsheets a "page" is a sheet: pageCount is the number of visible
// sheets and goTo(n) switches sheet. The grid, formula bar and sheet tabs are part of the surface.
import { useState } from 'react';
import { DocumentSurface, useDocViewer, useDocumentSearch, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function WorkbookViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source });
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query);

  return (
    <div className="flex h-full flex-col text-sm">
      <header className="flex flex-wrap items-center gap-3 border-b p-2">
        <span>
          Sheet {viewer.page ?? '–'} of {viewer.pageCount}
        </span>
        <button onClick={viewer.prev} disabled={(viewer.page ?? 1) <= 1}>Previous sheet</button>
        <button onClick={viewer.next} disabled={(viewer.page ?? 1) >= viewer.pageCount}>Next sheet</button>
        <select aria-label="Zoom" value={viewer.scale} onChange={(e) => viewer.setZoom(Number(e.target.value))}>
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => (
            <option key={z} value={z}>{z * 100}%</option>
          ))}
        </select>
        {/* Search covers every cell of every row, including rows not drawn yet in large sheets. */}
        <input className="rounded border px-2" placeholder="Find in sheet" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <span>
            {results.count ? `${results.current + 1} / ${results.count}` : 'Not found'} <button onClick={results.next}>Next</button>
          </span>
        )}
        <button className="ml-auto" onClick={() => void viewer.print()}>Print sheet</button>
        <button onClick={viewer.download}>Download</button>
      </header>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
    </div>
  );
}
