// Search text for extractText: the formats core reads from the model (Office, OpenDocument, RTF, CSV, JSON, text).
import { extractText, type ExtractTextOptions } from '@anypreview/core';

export const extractParsers = {
  extract: (bytes: Uint8Array, args: ExtractTextOptions) => extractText(bytes, args),
};
