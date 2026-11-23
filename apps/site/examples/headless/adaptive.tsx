'use client';
// One toolbar for every format: each control appears only when the open file supports it,
// read from `viewer.can`, `pageCount`, `pageKind`, `outline` and `thumbnails`.
import { useState } from 'react';
import { DocumentSurface, useDocViewer, useDocumentSearch, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function AdaptiveViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source });
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query);
  const { can } = viewer;

  return (
    <div className="flex h-full flex-col text-sm" onKeyDown={viewer.onKeyDown}>
      <header className="flex flex-wrap items-center gap-2 border-b p-2">
        {viewer.pageCount > 1 && (
          <span>
            <button onClick={viewer.prev}>‹</button> {viewer.pageKind} {viewer.page} / {viewer.pageCount} <button onClick={viewer.next}>›</button>
          </span>
        )}
        {can.zoom && (
          <span>
            <button onClick={viewer.zoomOut}>−</button> {Math.round(viewer.scale * 100)}% <button onClick={viewer.zoomIn}>+</button>
          </span>
        )}
        {can.fit && <button onClick={() => viewer.setZoom('fit-width')}>Fit width</button>}
        {can.rotate && <button onClick={viewer.rotate}>Rotate</button>}
        {can.search && <input className="rounded border px-2" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />}
        {query && <span>{results.count} found</span>}
        {can.sidebar && <button onClick={() => viewer.toggleSidebar()}>{viewer.sidebar.open ? 'Hide' : 'Show'} panel</button>}
        <span className="ml-auto" />
        {can.print && <button onClick={() => void viewer.print()}>Print</button>}
        {can.download && <button onClick={viewer.download}>Download</button>}
      </header>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
    </div>
  );
}
