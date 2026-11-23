'use client';
// Every state a document goes through, with your own UI for each. The surface still draws the
// password prompt for protected files (status 'locked'); pass `password` to skip it.
import { DocumentSurface, formatBytes, useDocViewer, type DocSource } from '@openpreview/react';
import '@openpreview/react/styles.css';

export default function StatefulViewer({ source }: { source: DocSource }) {
  const viewer = useDocViewer({
    source,
    onLoad: ({ detection, byteLength }) => console.log(`opened ${detection.ext}, ${byteLength} bytes`),
    onError: (error) => console.warn('could not open', error),
  });

  let banner: string | undefined;
  switch (viewer.status) {
    case 'loading':
      banner = viewer.progress.total
        ? `Downloading… ${Math.round((viewer.progress.loaded / viewer.progress.total) * 100)}%`
        : `Downloading… ${formatBytes(viewer.progress.loaded)}`;
      break;
    case 'locked':
      banner = 'This file is protected. Enter its password below.';
      break;
    case 'error':
      banner = `Could not open this file: ${viewer.error?.message}`;
      break;
    case 'ready':
      banner = `${viewer.fileName ?? 'Document'}: ${viewer.detection?.mime} (${viewer.detection?.confidence} match)`;
      break;
  }

  return (
    <div className="flex h-full flex-col text-sm">
      <p role="status" className="border-b p-2">{banner}</p>
      <DocumentSurface viewer={viewer} className="min-h-0 flex-1" />
    </div>
  );
}
