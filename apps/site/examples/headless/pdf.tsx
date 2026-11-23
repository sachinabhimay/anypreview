'use client';
// A PDF reader: page box, zoom and fit, rotation, search, print, and a side panel with page
// thumbnails and the PDF's bookmarks.
import { useState } from 'react';
import { DocumentSurface, Thumbnail, useDocViewer, useDocumentSearch, useOutline, useThumbnails, type DocSource, type OutlineItem } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function PdfReader({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source, defaultZoom: 'fit-width', pdf: { assetsUrl: '/pdfjs/' } });
  const thumbs = useThumbnails(viewer);
  const bookmarks = useOutline(viewer);
  const [panel, setPanel] = useState<'pages' | 'bookmarks'>('pages');
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query);

  return (
    <div className="flex h-full flex-col text-sm" onKeyDown={viewer.onKeyDown}>
      <header className="flex flex-wrap items-center gap-2 border-b p-2">
        <button onClick={viewer.prev} disabled={(viewer.page ?? 1) <= 1}>Previous</button>
        <input
          aria-label="Page"
          className="w-12 rounded border px-1 text-center"
          value={viewer.page ?? ''}
          onChange={(e) => viewer.goTo(Number(e.target.value))}
        />
        <span>of {viewer.pageCount}</span>
        <button onClick={viewer.next} disabled={(viewer.page ?? 1) >= viewer.pageCount}>Next</button>
        <span className="mx-2">|</span>
        <button onClick={viewer.zoomOut}>−</button>
        <span>{Math.round(viewer.scale * 100)}%</span>
        <button onClick={viewer.zoomIn}>+</button>
        <button onClick={() => viewer.setZoom('fit-width')}>Fit width</button>
        <button onClick={() => viewer.setZoom('fit-page')}>Fit page</button>
        <button onClick={viewer.rotate}>Rotate ({viewer.rotation}°)</button>
        <input className="ml-auto rounded border px-2" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <span>
            {results.count ? `${results.current + 1} of ${results.count}` : 'No matches'}
            <button onClick={results.prev}>↑</button>
            <button onClick={results.next}>↓</button>
          </span>
        )}
        <button onClick={() => void viewer.print()} disabled={viewer.printing}>Print</button>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-44 shrink-0 overflow-y-auto border-r p-2">
          <div className="mb-2 flex gap-2">
            <button aria-pressed={panel === 'pages'} onClick={() => setPanel('pages')}>Pages</button>
            {bookmarks.length > 0 && <button aria-pressed={panel === 'bookmarks'} onClick={() => setPanel('bookmarks')}>Bookmarks</button>}
          </div>
          {panel === 'pages' && thumbs
            ? Array.from({ length: thumbs.count }, (_, i) => (
                <button key={i} className="mb-2 block" aria-current={viewer.page === i + 1 || undefined} onClick={() => viewer.goTo(i + 1)}>
                  <Thumbnail viewer={viewer} index={i} width={120} />
                  {i + 1}
                </button>
              ))
            : <Bookmarks items={bookmarks} onPick={viewer.goToOutline} />}
        </nav>
        <DocumentSurface viewer={viewer} className="min-w-0 flex-1" />
      </div>
    </div>
  );
}

function Bookmarks({ items, onPick }: { items: OutlineItem[]; onPick: (item: OutlineItem) => void }) {
  return (
    <ul className="pl-2">
      {items.map((item, i) => (
        <li key={i}>
          <button className="text-left" onClick={() => onPick(item)}>{item.title}</button>
          {item.items?.length ? <Bookmarks items={item.items} onPick={onPick} /> : null}
        </li>
      ))}
    </ul>
  );
}
