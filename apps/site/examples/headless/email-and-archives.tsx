'use client';
// Emails and ZIP archives: the message (headers, body, attachments) or the archive's file tree
// is drawn inside the surface, and each attachment or entry opens in a nested viewer there.
// The controller adds what wraps them: status, file name, search, print (email) and download.
import { DocumentSurface, useDocViewer, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function MessageViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({ source });
  const kind = viewer.detection?.kind;

  return (
    <div className="flex h-full flex-col text-sm">
      <header className="flex items-center gap-3 border-b p-2">
        <strong>{viewer.fileName}</strong>
        <span className="opacity-70">{kind === 'email' ? 'Email' : kind === 'zip' ? 'Archive' : kind}</span>
        {viewer.can.search && <button onClick={() => viewer.setSearchOpen(true)}>Search</button>}
        {kind === 'email' && <button onClick={() => void viewer.print()}>Print message</button>}
        <button className="ml-auto" onClick={viewer.download}>
          Download {kind === 'zip' ? 'archive' : 'original'}
        </button>
      </header>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
    </div>
  );
}
