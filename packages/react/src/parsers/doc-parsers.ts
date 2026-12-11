// The .doc (Word 97–2003) parser: its own chunk, loaded by the Word renderer only for .doc files.
import { parseDoc } from '@anypreview/core/internal/doc/parse';

export const docParsers = {
  doc: (bytes: Uint8Array) => parseDoc(bytes),
};
