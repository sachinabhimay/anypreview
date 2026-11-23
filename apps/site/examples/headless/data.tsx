'use client';
// A CSV / TSV / JSON viewer: a loading bar while the file downloads, search with match
// navigation, zoom, and download. Tables have no pages, so pageCount is 0.
import { useState } from 'react';
import { DocumentSurface, formatBytes, useDocViewer, useDocumentSearch, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function DataViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source });
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query);
  const { loaded, total } = viewer.progress;

  return (
    <div className="flex h-full flex-col text-sm">
      <header className="flex flex-wrap items-center gap-3 border-b p-2">
        <strong>{viewer.fileName}</strong>
        {viewer.detection && <span className="uppercase opacity-70">{viewer.detection.ext}</span>}
        {viewer.status === 'loading' && (
          <progress max={total ?? 1} value={total ? loaded : undefined}>
            {formatBytes(loaded)}
          </progress>
        )}
        <input className="rounded border px-2" placeholder="Search all rows" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <span>
            {results.current + 1} / {results.count} <button onClick={results.prev}>↑</button> <button onClick={results.next}>↓</button>
          </span>
        )}
        <span className="ml-auto">
          <button onClick={viewer.zoomOut}>A−</button> <button onClick={viewer.zoomIn}>A+</button>
        </span>
        <button onClick={viewer.download}>Download</button>
      </header>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
    </div>
  );
}
