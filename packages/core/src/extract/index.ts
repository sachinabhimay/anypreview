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
import { parseXls } from '../xls/parse';
import { parseRtf } from '../rtf/parse';
import { isRtf } from '../rtf/signature';
import { parseDoc } from '../doc/parse';
import { docxText } from './docx';
import { presentationTexts } from './slides';
import { workbookTexts } from './sheets';
import { csvText, jsonText } from './data';

export { SearchText } from './sink';
export { CORE_TEXT_KINDS, joinUnits, TextExtractionUnsupportedError } from './units';
export type { ExtractedText, TextUnit, TextUnitKind } from './units';
import { joinUnits, TextExtractionUnsupportedError, type ExtractedText } from './units';
export { docxBlocks, docxText } from './docx';
export { slideText } from './slides';
export { sheetCharts, sheetText } from './sheets';
export { csvText, jsonText } from './data';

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

const whole = (text: string): ExtractedText => joinUnits([{ kind: 'document', index: 0, text }]);

/**
 * The document's text as in-viewer search reads it, without drawing anything. Synchronous; for
 * large files call it in a worker (`extractText` from `@anypreview/react` does).
 *
 * - Word (.docx and .doc), ODT, RTF: one `document` unit (pages depend on the layout). Headers and footers are left
 *   out; footnotes and endnotes follow the body.
 * - PowerPoint (.pptx and .ppt), ODP: one `slide` unit per slide. Speaker notes are left out.
 * - Excel (.xlsx and .xls), ODS: one `sheet` unit per visible sheet; CSV and TSV: one `sheet`.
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
    case 'doc':
      return whole(docxText(parseDoc(bytes)));
    case 'pptx':
    case 'ppt':
    case 'odp': {
      const pres = type === 'pptx' ? parsePptx(bytes) : type === 'ppt' ? parsePpt(bytes) : parseOdp(bytes);
      return joinUnits(presentationTexts(pres).map((text, index) => ({ kind: 'slide', index, text })));
    }
    case 'xlsx':
    case 'xls':
    case 'ods': {
      const wb = type === 'xlsx' ? parseXlsx(bytes) : type === 'xls' ? parseXls(bytes) : parseOds(bytes);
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
