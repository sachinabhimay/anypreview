import type { ComponentType } from 'react';
import type { DetectionResult, DocKind } from '@doc-preview/core';

export type ThemeMode = 'light' | 'dark' | 'auto';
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
  /** 1 = 100%. Renderers with `zoom: 'native'` apply it themselves. */
  zoom: number;
  /** Degrees clockwise: 0, 90, 180 or 270. */
  rotation: number;
  theme: ResolvedTheme;
  options: ViewerOptions;
  /** Report facts back to the shell (page count, etc.). */
  onInfo?: (info: RendererInfo) => void;
}

export interface RendererInfo {
  pageCount?: number;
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
  /** Higher wins when several renderers match. Defaults to 0. */
  priority?: number;
}
