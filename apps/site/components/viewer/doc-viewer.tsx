'use client';
/**
 * The library's viewer, loaded only in the browser (it reads files, canvases and workers, none of
 * which exist while the page is prerendered). The placeholder keeps the layout from jumping.
 */
import dynamic from 'next/dynamic';
import { forwardRef, useMemo } from 'react';
import type { DocViewerHandle, DocViewerProps } from '@openpreview/react';
import '@openpreview/react/styles.css';

const Inner = dynamic(() => import('./inner'), {
  ssr: false,
  loading: () => <div className="size-full animate-pulse rounded-lg border bg-card" aria-hidden="true" />,
});

export type ViewerProps = DocViewerProps;

export const Viewer = forwardRef<DocViewerHandle, ViewerProps>(function Viewer(props, ref) {
  const pdf = useMemo(() => ({ assetsUrl: '/pdfjs/', ...props.pdf }), [props.pdf]);
  return <Inner {...props} pdf={pdf} viewerRef={ref} />;
});
