// Parsers for the Word renderer: DOCX and ODT read into the Word document model.
import { parseDocx } from '@anypreview/core/internal/docx/parse';
import { parseOdt } from '@anypreview/core/internal/odf/odt';

export const wordParsers = {
  docx: (bytes: Uint8Array, args?: { sources?: boolean }) => parseDocx(bytes, { sources: args?.sources, revisions: true }),
  odt: (bytes: Uint8Array) => parseOdt(bytes),
};
