// Parser for the JSON renderer.
import { decodeText, parseJsonTree } from '@anypreview/core';

export const jsonParsers = {
  json: (bytes: Uint8Array, args: { encoding?: string }) => parseJsonTree(decodeText(bytes, args.encoding).text),
};
