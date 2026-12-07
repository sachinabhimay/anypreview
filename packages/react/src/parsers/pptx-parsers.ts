// Parsers for the PowerPoint renderer.
import { parseOdp, parsePptx } from '@anypreview/core';

export const slideParsers = {
  pptx: (bytes: Uint8Array) => parsePptx(bytes),
  odp: (bytes: Uint8Array) => parseOdp(bytes),
};
