// The PowerPoint 97–2003 parser: its own chunk, loaded only when a .ppt opens.
import { parsePpt } from '@anypreview/core';

export const legacySlideParsers = {
  ppt: (bytes: Uint8Array) => parsePpt(bytes),
};
