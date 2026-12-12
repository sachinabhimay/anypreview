# @anypreview/core

File type detection, parsing and lossless editing for Office, OpenDocument, PDF, images, email and more, in plain TypeScript with no framework. Runs in the browser, in Web Workers and in Node. It is the engine behind [@anypreview/react](https://www.npmjs.com/package/@anypreview/react), the React document viewer and editor, and can be used on its own.

**[Docs](https://anypreview.pages.dev/docs) · [Playground](https://anypreview.pages.dev/playground) · [GitHub](https://github.com/sachinabhimay/anypreview)**

```bash
npm i @anypreview/core
```

## Detect a file type from its bytes

```ts
import { detect } from '@anypreview/core';

const result = detect({ bytes, fileName: 'upload.bin' });
// { kind: 'docx', ext: 'docx', mime: '…', confidence: 'certain', source: 'container' }
```

Detection reads magic numbers, ZIP and compound-file (OLE) structure and the text itself, so a renamed or extension-less file is still recognised: Word, Excel and PowerPoint (including macro-enabled and template files), OpenDocument, RTF, PDF, images, email, archives, notebooks, CSV and TSV, JSON, XML, Markdown, code and plain text.

## Parsers

| Input | Functions |
| --- | --- |
| Word (DOCX) | `parseDocx`: paragraphs, runs, styles, numbering, tables, sections, headers and footers, footnotes, comments, images, charts |
| Excel (XLSX) | `parseXlsx`, `openXlsx`: cells, shared strings, styles and number formats (`formatValue`), merges, conditional formatting, formulas (`evaluateFormula`) |
| PowerPoint (PPTX) | `parsePptx`: slides, masters and layouts, DrawingML shapes (`presetGeometry`), tables, charts (`parseChartXml`), notes |
| Office 97–2003 | `parseDoc` (into the `parseDocx` model), `parseXls` and `openXls` (the `parseXlsx` / `openXlsx` model), `parsePpt` (the `parsePptx` model) |
| OpenDocument | `parseOdt`, `parseOds`, `parseOdp` |
| Rich Text Format | `parseRtf` (into the same model as `parseDocx`), `isRtf` |
| CSV and TSV | `parseCsv` with delimiter detection (`detectDelimiter`), and `decodeText` for encodings and byte-order marks |
| Email | `parseEml`, `parseMsg`: headers, HTML and text bodies, attachments |
| Archives | `readZip`, `readZipEntry`, with zip-bomb limits |
| Images | `readTiff` / `decodeTiffPage` (including CCITT fax), `parseHeif`, `metafileToSvg` for EMF and WMF |
| Text | `extractText(bytes, { type })`: a document's text as search reads it, with where each page, sheet or slide starts |
| Notebooks | `parseNotebook`, `parseAnsi` for Jupyter outputs |
| Protected Office files | `isEncryptedOffice`, `decryptOffice` (Agile and Standard encryption) |

Every parser is exported from the package root, so a static `import { … } from '@anypreview/core'` brings all of them into the importing chunk, even if only one is used. Load the ones you need with `import()` where it matters (each parser is its own module, so bundlers split them). `@anypreview/core/internal/*` is used by `@anypreview/react` to import single modules; it is not public API and changes with every release.

## Editing that keeps the file intact (experimental)

`@anypreview/core/edit` opens a document as a model, applies edits as plain-JSON operations with undo and redo, and writes the file back in its own format. Only what changed is rewritten: CSV keeps untouched rows byte for byte, and XLSX and DOCX are patched in place inside the original ZIP package.

```ts
import { createEditSession, openCsv } from '@anypreview/core/edit';

const { model, driver } = openCsv(bytes);
const session = createEditSession(driver, bytes, model);
session.dispatch({ type: 'csv.setCells', cells: [[1, 0, 'Paris']] });
session.undo();
session.redo();
const saved = await session.save(); // a Uint8Array, same delimiter, quoting, line endings and encoding
```

| Format | Opens with | Edits |
| --- | --- | --- |
| CSV, TSV | `openCsv` | Cells, rows and columns |
| Excel (XLSX) | `openXlsxForEditing` | Cell values and formulas |
| Word (DOCX) | `openDocxForEditing` | Paragraph text and formatting, splitting and joining paragraphs |

Sessions also export their changes (`exportChanges`) to keep as drafts or send elsewhere. See [Editing](https://anypreview.pages.dev/docs/guides/editing).

## Licence

MIT
