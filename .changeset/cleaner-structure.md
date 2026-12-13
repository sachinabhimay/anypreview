---
'@anypreview/core': minor
'@anypreview/react': minor
---

The code behind every format is reorganised into smaller, separately tested parts, and documents look as they did. Opening a `.docx` no longer downloads the RTF parser, which is now fetched only for RTF files.

Fix: citations in Word 97–2003 (`.doc`) files wait for the document's own text, as they already did for `.docx`, so they no longer resolve against the page before it is laid out.

New: `ownText: true` on a `RendererDefinition` asks for the same wait for a custom renderer that reports `citationText`. Add it if you replaced the built-in `docx`, `json` or `email` renderer with one of the same id: those waited because of their id, and now wait only with `ownText`.

New: the message `pageNotDecoded`, shown for a damaged page of a TIFF, can be translated (it was always in English). `copyRange` in `@anypreview/core` takes the cells as shown, for sheets with edits.

More fixes:

- Excel, Editing mode: copying changed cells copies their new values, and search in large sheets finds them.
- Excel: links to a cell far outside the data scroll to it, and links to a sheet with an apostrophe in its name work.
- `.doc` and `.ppt`: pictures stored as bitmaps with the oldest header are drawn correctly.
- The parser of an `.rtf`, `.xls` or `.ppt` file is fetched together with its renderer, not after it.
