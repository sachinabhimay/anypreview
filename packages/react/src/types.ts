import type { ComponentType } from 'react';
import type { DetectionResult, DocKind } from '@doc-preview/core';

export type ThemeMode = 'light' | 'dark' | 'auto';

/**
 * Zoom: a fit mode, or an exact scale (1 = 100%).
 * - `auto`: fit the width but never enlarge past 100% (the default)
 * - `fit-width`, `fit-page`: fit the first page's width / whole page into the view
 * - `actual`: 100%
 */
export type ZoomMode = 'auto' | 'fit-width' | 'fit-page' | 'actual';
export type Zoom = ZoomMode | number;

/** What the shell can ask a renderer to do. */
export interface NavigationHandle {
  /** Go to a page, slide or sheet (1-based). */
  goTo: (page: number) => void;
}
export type ResolvedTheme = 'light' | 'dark';

export interface PdfOptions {
  /**
   * Base URL where pdf.js assets are served (`cmaps/`, `standard_fonts/`, `wasm/`, `iccs/`
   * copied from `pdfjs-dist`). Without it most PDFs still render, but ones relying on
   * non-embedded fonts, CJK CMaps or JBIG2/JPX images may not.
   */
  assetsUrl?: string;
  /** Supply your own pdf.js worker (for strict CSPs or custom bundlers). */
  createWorker?: () => Worker;
}

export interface HtmlOptions {
  /** Run scripts inside the sandboxed iframe. Off by default. */
  allowScripts?: boolean;
  /** Let the document load images, styles and fonts from the network. Off by default. */
  allowExternalResources?: boolean;
}

export interface ViewerOptions {
  pdf?: PdfOptions;
  html?: HtmlOptions;
}

/** Everything a renderer receives from the viewer shell. */
export interface RendererProps {
  data: Uint8Array;
  detection: DetectionResult;
  fileName?: string;
  /**
   * Requested zoom. Renderers with `zoom: 'native'` resolve fit modes themselves and report the
   * resulting scale through `onInfo({ scale })`; `css` renderers always get a number.
   */
  zoom: Zoom;
  /** Degrees clockwise: 0, 90, 180 or 270. */
  rotation: number;
  theme: ResolvedTheme;
  options: ViewerOptions;
  /** Report facts back to the shell (page count, current page, effective scale...). */
  onInfo?: (info: RendererInfo) => void;
  /** Paged renderers register how to jump to a page. */
  registerNavigation?: (handle: NavigationHandle | null) => void;
}

export interface RendererInfo {
  pageCount?: number;
  /** 1-based page / slide / sheet in view. */
  currentPage?: number;
  /** What a "page" is called in this document. */
  pageLabel?: 'page' | 'slide' | 'sheet';
  /** Effective scale after resolving fit modes (1 = 100%). */
  scale?: number;
  [key: string]: unknown;
}

export interface RendererDefinition {
  id: string;
  /** Document kinds this renderer handles. */
  kinds: DocKind[];
  /** Optional finer check, e.g. only some image MIME types. */
  test?: (detection: DetectionResult) => boolean;
  /** Lazy loader so each renderer becomes its own chunk. */
  load: () => Promise<{ default: ComponentType<RendererProps> }>;
  /** `native`: renderer handles zoom; `css`: the shell scales its output; `none`: no zoom controls. */
  zoom?: 'native' | 'css' | 'none';
  rotate?: boolean;
  /** Supports fit-width / fit-page / actual-size zoom modes. */
  fit?: boolean;
  /** Text can be found with the search bar (default true). */
  search?: boolean;
  /** Higher wins when several renderers match. Defaults to 0. */
  priority?: number;
}
