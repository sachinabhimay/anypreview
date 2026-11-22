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
  OutlineItem,
  ThumbnailProvider,
} from './types';
export type { SidebarTab } from './Sidebar';
export { domOutline, domThumbnails } from './outline';
export { formatBytes } from './util';
export { loadPosition, savePosition } from './position';
export { en as englishMessages, localeDirection, pseudoMessages, useI18n } from './messages';
export type { I18n, Messages, PageKind } from './messages';
export type { PositionStorage, RememberPositionOptions, SavedPosition } from './position';
export { detect } from '@doc-preview/core';
export type { DetectionResult, DocKind, DocSource } from '@doc-preview/core';
