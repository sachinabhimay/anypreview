'use client';
// HTML pages and media. HTML runs in a sandbox, so its text is not searchable from outside
// (can.search is false); it can be zoomed and printed. Audio and video use the browser's own
// player controls, so there is nothing to zoom, search or page through.
import { DocumentSurface, useDocViewer, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function WebAndMediaViewer({ source, allowScripts = false }: { source: DocSource; allowScripts?: boolean }) {
  const viewer = useDocViewer({ source, html: { allowScripts } });

  return (
    <div className="flex h-full flex-col text-sm">
      <header className="flex items-center gap-3 border-b p-2">
        <strong>{viewer.fileName}</strong>
        {viewer.can.zoom && (
          <>
            <button onClick={viewer.zoomOut}>−</button>
            <span>{Math.round(viewer.scale * 100)}%</span>
            <button onClick={viewer.zoomIn}>+</button>
          </>
        )}
        {viewer.can.print && viewer.detection?.kind === 'html' && <button onClick={() => void viewer.print()}>Print page</button>}
        <button className="ml-auto" onClick={viewer.download}>Download</button>
      </header>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
    </div>
  );
}
