---
'@anypreview/core': minor
'@anypreview/react': minor
---

Groundwork for editing, with no change for existing apps:

- PDF: links on the page are clickable. Web links open in a new tab and go through `onLinkClick`; links within the document jump to their target; notes show their text when clicked.
- `toolbar` accepts a layout: choose and order the built-in items, add separators and your own items (`DEFAULT_TOOLBAR`, `ToolbarLayout`).
- `shortcuts` rebinds or turns off keyboard shortcuts; the controller lists them in `commands` (both experimental).
- Core: `ZipEntry` reports `flags`, `crc32`, `centralOffset` and `zip64`, and `ZipArchive` the central directory and end record offsets (for the ZIP patcher editing will use).
- Core: `parseCsv(text, { sources: true })` records each row's position and the file's line endings and quoting.
- `RendererInfo` no longer accepts unknown keys (custom renderers that sent extra fields get a type error).
