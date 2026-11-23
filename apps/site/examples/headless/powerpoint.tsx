'use client';
// A slide deck: one slide in view, a strip of slide thumbnails, arrow-key navigation, and a
// Present button that goes full screen.
import { DocumentSurface, Thumbnail, useDocViewer, useThumbnails, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function SlideDeck({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source, defaultZoom: 'fit-page' });
  const slides = useThumbnails(viewer);

  return (
    <div
      className="flex h-full flex-col text-sm"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') viewer.next();
        else if (e.key === 'ArrowLeft') viewer.prev();
        else viewer.onKeyDown(e); // PgUp/PgDn, Home/End, Ctrl+F, Ctrl+P…
      }}
    >
      <header className="flex items-center gap-3 border-b p-2">
        <button onClick={viewer.prev}>◀</button>
        <span>
          {viewer.pageKind === 'slide' ? 'Slide' : 'Page'} {viewer.page ?? '–'} / {viewer.pageCount}
        </span>
        <button onClick={viewer.next}>▶</button>
        <button className="ml-auto" onClick={viewer.toggleFullscreen}>Present</button>
      </header>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
      {slides && (
        <footer className="flex gap-2 overflow-x-auto border-t p-2">
          {Array.from({ length: slides.count }, (_, i) => (
            <button key={i} aria-current={viewer.page === i + 1 || undefined} className="shrink-0 aria-[current]:outline-2" onClick={() => viewer.goTo(i + 1)}>
              <Thumbnail viewer={viewer} index={i} width={112} />
            </button>
          ))}
        </footer>
      )}
    </div>
  );
}
