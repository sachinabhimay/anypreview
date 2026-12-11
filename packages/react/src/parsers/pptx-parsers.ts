// Parsers for the PowerPoint renderer.
import { parseOdp } from '@anypreview/core/internal/odf/odp';
import { parsePptx } from '@anypreview/core/internal/pptx/parse';

export const slideParsers = {
  pptx: (bytes: Uint8Array) => parsePptx(bytes),
  odp: (bytes: Uint8Array) => parseOdp(bytes),
};
