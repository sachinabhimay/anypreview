// The extracted-text shapes and helpers, apart from the extractors (which reach every parser).
import type { DocKind } from '../types';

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

/** Formats whose text `@anypreview/core` reads itself. The others need `extractText` from `@anypreview/react`. */
export const CORE_TEXT_KINDS: readonly DocKind[] = ['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'odp', 'xlsx', 'xls', 'ods', 'csv', 'tsv', 'json', 'text', 'code', 'xml'];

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
