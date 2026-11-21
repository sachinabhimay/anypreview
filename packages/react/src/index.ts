export { DocViewer } from './DocViewer';
export type { DocViewerProps, DocViewerHandle } from './DocViewer';
export { resolveScale } from './fit';
export { defaultRenderers, fallbackRenderer, pickRenderer } from './registry';
export type {
  RendererDefinition,
  RendererProps,
  RendererInfo,
  ViewerOptions,
  PdfOptions,
  HtmlOptions,
  ThemeMode,
  ResolvedTheme,
  Zoom,
  ZoomMode,
  NavigationHandle,
} from './types';
export { formatBytes } from './util';
export { detect } from '@doc-preview/core';
export type { DetectionResult, DocKind, DocSource } from '@doc-preview/core';
