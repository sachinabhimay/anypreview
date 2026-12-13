---
'@anypreview/core': patch
'@anypreview/react': patch
---

The code behind every format is reorganised into smaller, separately tested parts, with no change to the public API or to how documents look. Opening a `.docx` no longer downloads the RTF parser, which is now fetched only for RTF files.

Fix: citations in Word 97–2003 (`.doc`) files wait for the document's own text, as they already did for `.docx`, so they no longer resolve against the page before it is laid out. Custom renderers that report `citationText` can ask for the same with the new `ownText` option of `RendererDefinition`.
