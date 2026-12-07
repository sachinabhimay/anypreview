/** The shared pdf.js worker and asset URLs, used by the renderer and by text extraction. */
import { PDFWorker } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api';
import type { PdfOptions } from '../../types';

let sharedWorker: PDFWorker | undefined;

/**
 * One pdf.js worker for every document. Passing it to `getDocument` explicitly means destroying
 * a document (e.g. on unmount, or React StrictMode's double effect) never tears the worker down.
 */
export function getWorker(opts: PdfOptions | undefined): PDFWorker {
  if (!sharedWorker || sharedWorker.destroyed) {
    const port = opts?.createWorker
      ? opts.createWorker()
      : new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' });
    sharedWorker = PDFWorker.create({ port: port as never });
  }
  return sharedWorker;
}

export function assetUrls(base: string | undefined) {
  if (!base) return {};
  const root = base.endsWith('/') ? base : `${base}/`;
  return {
    cMapUrl: `${root}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${root}standard_fonts/`,
    wasmUrl: `${root}wasm/`,
    iccUrl: `${root}iccs/`,
  };
}

/** A page's search text: the same text, in the same order and line breaks, as pdf.js's text layer draws. */
export function pageSearchText(content: TextContent): string {
  return content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join('');
}
