'use client';
// An image viewer: zoom slider, fit and actual size, rotation. Multi-page TIFF scans also get
// page navigation and thumbnails; other images have pageCount 0 and no thumbnails.
import { DocumentSurface, Thumbnail, useDocViewer, useThumbnails, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function ImageViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source, defaultZoom: 'fit-page' });
  const pages = useThumbnails(viewer);

  return (
    <div className="flex h-full flex-col text-sm">
      <header className="flex flex-wrap items-center gap-3 border-b p-2">
        <input
          type="range"
          aria-label="Zoom"
          min={0.1}
          max={4}
          step={0.05}
          value={viewer.scale}
          onChange={(e) => viewer.setZoom(Number(e.target.value))}
        />
        <span>{Math.round(viewer.scale * 100)}%</span>
        <button onClick={() => viewer.setZoom('fit-page')}>Fit</button>
        <button onClick={() => viewer.setZoom('actual')}>100%</button>
        {viewer.can.rotate && <button onClick={viewer.rotate}>Rotate</button>}
        {viewer.pageCount > 1 && (
          <span>
            Page {viewer.page} of {viewer.pageCount}
          </span>
        )}
        <button className="ml-auto" onClick={viewer.download}>Download</button>
      </header>
      <div className="flex min-h-0 flex-1">
        {pages && pages.count > 1 && (
          <nav className="w-32 shrink-0 overflow-y-auto border-r p-2">
            {Array.from({ length: pages.count }, (_, i) => (
              <button key={i} className="mb-2 block" onClick={() => viewer.goTo(i + 1)}>
                <Thumbnail viewer={viewer} index={i} width={100} />
              </button>
            ))}
          </nav>
        )}
        <DocumentSurface viewer={viewer} className="min-w-0 flex-1" />
      </div>
    </div>
  );
}
