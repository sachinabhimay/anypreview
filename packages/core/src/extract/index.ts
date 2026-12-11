/**
 * `extractText`: a document's text exactly as in-viewer search reads it, with the offsets where
 * each page, sheet or slide starts. Character offsets an AI model returns over this text (Claude's
 * `char_location`, for instance) can then be mapped back to a place in the viewer.
 */
import type { DocKind } from '../types';
import { decodeText } from '../text/decode';
import { parseCsv } from '../csv/parse';
import { parseJsonTree } from '../json/tree';
import { parseXlsx } from '../xlsx/parse';
import { parseOds } from '../odf/ods';
import { parseOdt } from '../odf/odt';
import { parseOdp } from '../odf/odp';
import { parseDocx } from '../docx/parse';
import { revisionView } from '../docx/revisions';
import { parsePptx } from '../pptx/parse';
import { parsePpt } from '../ppt/parse';
import { isRtf, parseRtf } from '../rtf/parse';
import { docxText } from './docx';
import { presentationTexts } from './slides';
import { workbookTexts } from './sheets';
import { csvText, jsonText } from './data';

export { SearchText } from './sink';
export { docxBlocks, docxText } from './docx';
export { slideText } from './slides';
export { sheetCharts, sheetText } from './sheets';
export { csvText, jsonText } from './data';

/** What a unit of the text is: a page (PDF), sheet, slide, or the whole document when it has no fixed pages. */
export type TextUnitKind = 'page' | 'sheet' | 'slide' | 'document';

export interface TextUnit {
  kind: TextUnitKind;
  /** 0-based: page index, workbook sheet index (hidden sheets are skipped, so indexes can jump), slide index. */
  index: number;
  /** Offsets into `text`: the unit is `text.slice(start, end)`. */
  start: number;
  end: number;
  /** The sheet's name, for sheets. */
  name?: string;
}

export interface ExtractedText {
  /** The units' texts joined with "\n". Inside a unit, "\n" separates blocks and lines. */
  text: string;
  units: TextUnit[];
}

export interface ExtractTextOptions {
  /** The document's kind, as `detect()` reports it. */
  type: DocKind;
  /** Text encoding for text formats (default: detected from the bytes). */
  encoding?: string;
  /** CSV delimiter (default: detected; tab for `tsv`). */
  delimiter?: string;
  /**
   * Word tracked changes: which text to read, as the viewer's markup modes show it. `final` (the
   * default, as No Markup and Simple Markup show it): every change accepted. `original`: every change
   * rejected. `all` (All Markup): inserted and deleted text both.
   */
  markup?: 'final' | 'original' | 'all';
}

/** Formats whose text `@anypreview/core` reads itself. The others need `extractText` from `@anypreview/react`. */
export const CORE_TEXT_KINDS: readonly DocKind[] = ['docx', 'odt', 'rtf', 'pptx', 'ppt', 'odp', 'xlsx', 'ods', 'csv', 'tsv', 'json', 'text', 'code', 'xml'];

/** Thrown for a format whose text needs the browser (PDF, Markdown, HTML…) or has no text (images, media). */
export class TextExtractionUnsupportedError extends Error {
  constructor(readonly kind: DocKind) {
    super(`Text extraction for ${kind} documents needs extractText from @anypreview/react, or is not available.`);
    this.name = 'TextExtractionUnsupportedError';
  }
}

/** Put unit texts together: joined with "\n", each with its offsets. */
export function joinUnits(parts: Array<{ kind: TextUnitKind; index: number; text: string; name?: string }>): ExtractedText {
  let text = '';
  const units: TextUnit[] = [];
  parts.forEach((p, i) => {
    if (i > 0) text += '\n';
    const start = text.length;
    text += p.text;
    units.push({ kind: p.kind, index: p.index, start, end: text.length, ...(p.name !== undefined ? { name: p.name } : {}) });
  });
  return { text, units };
}

const whole = (text: string): ExtractedText => joinUnits([{ kind: 'document', index: 0, text }]);

/**
 * The document's text as in-viewer search reads it, without drawing anything. Synchronous; for
 * large files call it in a worker (`extractText` from `@anypreview/react` does).
 *
 * - Word, ODT, RTF: one `document` unit (pages depend on the layout). Headers and footers are left
 *   out; footnotes and endnotes follow the body.
 * - PowerPoint (.pptx and .ppt), ODP: one `slide` unit per slide. Speaker notes are left out.
 * - Excel, ODS: one `sheet` unit per visible sheet; CSV and TSV: one `sheet`.
 * - JSON: the fully expanded tree, one row per line. Text, code, XML: the decoded text.
 *
 * @throws TextExtractionUnsupportedError for other kinds (PDF, Markdown, HTML, notebooks, email:
 * use `extractText` from `@anypreview/react`).
 */
export function extractText(bytes: Uint8Array, options: ExtractTextOptions): ExtractedText {
  const { type } = options;
  switch (type) {
    case 'docx':
      if (isRtf(bytes)) return whole(docxText(parseRtf(bytes)));
      if (!options.markup || options.markup === 'final') return whole(docxText(parseDocx(bytes)));
      return whole(docxText(revisionView(parseDocx(bytes, { revisions: true }), options.markup)));
    case 'odt':
      return whole(docxText(parseOdt(bytes)));
    case 'rtf':
      return whole(docxText(parseRtf(bytes)));
    case 'pptx':
    case 'ppt':
    case 'odp': {
      const pres = type === 'pptx' ? parsePptx(bytes) : type === 'ppt' ? parsePpt(bytes) : parseOdp(bytes);
      return joinUnits(presentationTexts(pres).map((text, index) => ({ kind: 'slide', index, text })));
    }
    case 'xlsx':
    case 'ods': {
      const wb = type === 'xlsx' ? parseXlsx(bytes) : parseOds(bytes);
      return joinUnits(workbookTexts(wb).map((s) => ({ kind: 'sheet', ...s })));
    }
    case 'csv':
    case 'tsv': {
      const source = decodeText(bytes, options.encoding).text;
      const parsed = parseCsv(source, { delimiter: options.delimiter ?? (type === 'tsv' ? '\t' : undefined) });
      return joinUnits([{ kind: 'sheet', index: 0, text: csvText(parsed.rows) }]);
    }
    case 'json': {
      const source = decodeText(bytes, options.encoding).text;
      try {
        return whole(jsonText(parseJsonTree(source)));
      } catch {
        // Invalid JSON is shown as its source text.
        return whole(source);
      }
    }
    case 'text':
    case 'code':
    case 'xml':
      return whole(decodeText(bytes, options.encoding).text);
    default:
      throw new TextExtractionUnsupportedError(type);
  }
}
