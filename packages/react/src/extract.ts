/**
 * `extractText` for every format the viewer can search: the document's text exactly as search
 * reads it, with the offsets of each page, sheet or slide. Nothing is drawn.
 *
 * Office, OpenDocument, CSV, JSON and plain text are read from the model by `@anypreview/core`
 * (in the parse worker for large files). PDF goes through pdf.js; Markdown, notebooks, email and
 * HTML through the same HTML their renderers draw, in an inert document.
 */
import type { DocKind, ExtractedText } from '@anypreview/core';
import { detect } from '@anypreview/core/internal/detect/index';
import { CORE_TEXT_KINDS, joinUnits, TextExtractionUnsupportedError } from '@anypreview/core/internal/extract/units';
import { parseDocument } from './parse';
import type { PdfOptions } from './types';

export type { ExtractedText, TextUnit, TextUnitKind } from '@anypreview/core';

export interface ExtractTextOptions {
  /** The document's kind (default: detected from the bytes, `fileName` and `mimeType`). */
  type?: DocKind;
  fileName?: string;
  mimeType?: string;
  /** Text encoding for text formats (default: detected). */
  encoding?: string;
  /** CSV delimiter (default: detected; tab for TSV). */
  delimiter?: string;
  /**
   * Word tracked changes: `final` (default) reads the text with every change accepted, as the
   * viewer's Simple Markup and No Markup modes show it; `original` with every change rejected;
   * `all` with inserted and deleted text both, as All Markup shows it.
   */
  markup?: 'final' | 'original' | 'all';
  /** Password of an encrypted PDF. */
  password?: string;
  /** pdf.js assets and worker, as passed to the viewer. */
  pdf?: PdfOptions;
  /** Read large files in the parse worker (default true). */
  workers?: boolean;
  createParseWorker?: () => Worker;
}

async function toBytes(source: Uint8Array | ArrayBuffer | Blob): Promise<Uint8Array> {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  return new Uint8Array(await source.arrayBuffer());
}

/**
 * The document's text as in-viewer search reads it, and where each unit (page, sheet, slide, or
 * the whole document) starts and ends in it. Units are joined with "\n"; inside a unit "\n" marks
 * block and line breaks.
 *
 * @throws TextExtractionUnsupportedError for formats without searchable text (images, media, archives).
 */
export async function extractText(source: Uint8Array | ArrayBuffer | Blob, options: ExtractTextOptions = {}): Promise<ExtractedText> {
  const bytes = await toBytes(source);
  const detection = options.type ? undefined : detect({ bytes, fileName: options.fileName, mimeType: options.mimeType });
  const type = options.type ?? detection!.kind;
  const encoding = options.encoding ?? detection?.encoding;

  if (CORE_TEXT_KINDS.includes(type)) {
    return parseDocument('extract', bytes, { type, encoding, delimiter: options.delimiter, markup: options.markup }, { workers: options.workers, createParseWorker: options.createParseWorker });
  }
  const whole = (text: string) => joinUnits([{ kind: 'document', index: 0, text }]);
  switch (type) {
    case 'pdf': {
      const { pdfPageTexts } = await import('./extract-pdf');
      const pages = await pdfPageTexts(bytes, options.pdf, options.password);
      return joinUnits(pages.map((text, index) => ({ kind: 'page', index, text })));
    }
    case 'markdown':
      return whole((await import('./extract-html')).markdownText(bytes, encoding));
    case 'notebook':
      return whole((await import('./extract-html')).notebookText(bytes, encoding));
    case 'email':
      return whole((await import('./extract-html')).emailText(bytes));
    case 'html':
      return whole((await import('./extract-html')).htmlText(bytes, encoding));
    default:
      throw new TextExtractionUnsupportedError(type);
  }
}
