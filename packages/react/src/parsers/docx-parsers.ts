// Parsers for the Word renderer: DOCX, ODT and RTF all read into the Word document model.
import { parseDocx } from '@anypreview/core/internal/docx/parse';
import { parseOdt } from '@anypreview/core/internal/odf/odt';
import { isRtf, parseRtf } from '@anypreview/core/internal/rtf/parse';

export const wordParsers = {
  // RTF opens in the Word renderer, which asks for the 'docx' model: RTF bytes are read as RTF.
  docx: (bytes: Uint8Array, args?: { sources?: boolean }) => (isRtf(bytes) ? parseRtf(bytes) : parseDocx(bytes, { sources: args?.sources, revisions: true })),
  odt: (bytes: Uint8Array) => parseOdt(bytes),
  rtf: (bytes: Uint8Array) => parseRtf(bytes),
};
