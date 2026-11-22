# @openpreview/core

Framework-agnostic building blocks behind [@openpreview/react](https://www.npmjs.com/package/@openpreview/react): file type detection from bytes (magic numbers, ZIP and compound-file structure, text sniffing), loading, text decoding, CSV parsing, and parsers for Office and OpenDocument files. Safe to run in a Web Worker or Node.

```ts
import { detect } from '@openpreview/core';

const result = detect({ bytes, fileName: 'upload.bin' });
// { kind: 'docx', ext: 'docx', mime: '…', confidence: 'certain', source: 'container' }
```

Docs: https://openpreview.pages.dev/docs

## Licence

MIT
