// Parser for the JSON renderer.
import { parseJsonTree } from '@anypreview/core/internal/json/tree';
import { decodeText } from '@anypreview/core/internal/text/decode';

export const jsonParsers = {
  json: (bytes: Uint8Array, args: { encoding?: string }) => parseJsonTree(decodeText(bytes, args.encoding).text),
};
