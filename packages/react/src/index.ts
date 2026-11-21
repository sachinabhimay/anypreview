export { DocViewer } from './DocViewer';
export type { DocViewerProps } from './DocViewer';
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
} from './types';
export { formatBytes } from './util';
export { detect } from '@doc-preview/core';
export type { DetectionResult, DocKind, DocSource } from '@doc-preview/core';
