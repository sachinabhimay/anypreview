---
"@anypreview/core": minor
"@anypreview/react": minor
---

`extractText`: a document's text exactly as search reads it, with the offsets of each page, sheet or slide, so character offsets an AI model cites can be mapped back to the viewer.

- `@anypreview/core` exports a synchronous `extractText(bytes, { type })` for Word, ODT, RTF, PowerPoint, ODP, Excel, ODS, CSV, TSV, JSON, text, code and XML, plus `SearchText`, `slideText`, `sheetText`, `docxText` and `TextExtractionUnsupportedError`.
- `@anypreview/react` exports `extractText(source, options)` for those and for PDF (through pdf.js), Markdown, notebooks, email and HTML. Large files are read in the parse worker; nothing is drawn.
- Search no longer reads CSV row numbers, generated column names (A, B…), JSON toggle arrows, chart labels, Word page-number fields, the Endnotes heading, or the zero-width space in empty paragraphs. Search over long decks now reads bullets and line breaks as the slides draw them.
