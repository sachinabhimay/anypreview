// The RTF parser: its own chunk, loaded by the Word renderer only for RTF files.
import { parseRtf } from '@anypreview/core/internal/rtf/parse';

export const rtfParsers = {
  rtf: (bytes: Uint8Array) => parseRtf(bytes),
};
