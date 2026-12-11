// Search text for extractText: the formats core reads from the model (Office, OpenDocument, RTF, CSV, JSON, text).
import type { ExtractTextOptions } from '@anypreview/core';
import { extractText } from '@anypreview/core/internal/extract/index';

export const extractParsers = {
  extract: (bytes: Uint8Array, args: ExtractTextOptions) => extractText(bytes, args),
};
