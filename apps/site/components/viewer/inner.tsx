'use client';
import { DocViewer, type DocViewerHandle, type DocViewerProps } from '@openpreview/react';
import type { ForwardedRef } from 'react';

export default function Inner({ viewerRef, ...props }: DocViewerProps & { viewerRef?: ForwardedRef<DocViewerHandle> }) {
  return <DocViewer ref={viewerRef} {...props} />;
}
