'use client';
// Markdown, code and notebooks: search with match-case and whole-word options, and a table of
// contents when the file has headings (Markdown, notebooks). Code files have no outline.
import { useState } from 'react';
import { DocumentSurface, useDocViewer, useDocumentSearch, useOutline, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function TextViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source });
  const toc = useOutline(viewer);
  const [query, setQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const results = useDocumentSearch(viewer, query, { matchCase, wholeWord });

  return (
    <div className="flex h-full text-sm">
      {toc.length > 0 && (
        <nav className="w-48 shrink-0 overflow-y-auto border-r p-3">
          {toc.map((h, i) => (
            <button key={i} className="block text-left" onClick={() => viewer.goToOutline(h)}>
              {h.title}
            </button>
          ))}
        </nav>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b p-2">
          <input className="rounded border px-2" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
          <label><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /> Aa</label>
          <label><input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /> Whole word</label>
          {query && <span>{results.count} matches</span>}
          <button className="ml-auto" onClick={viewer.zoomIn}>Larger text</button>
          <button onClick={viewer.zoomOut}>Smaller text</button>
          <button onClick={() => void viewer.print()}>Print</button>
        </header>
        <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
      </main>
    </div>
  );
}
