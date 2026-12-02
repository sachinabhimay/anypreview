# @anypreview/core

## 0.3.0

### Minor Changes

- [#7](https://github.com/sachinabhimay/anypreview/pull/7) [`3a422f0`](https://github.com/sachinabhimay/anypreview/commit/3a422f085508d7c00f4c737d499f31c4f4c8f6e4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Groundwork for editing, with no change for existing apps:
  
  - PDF: links on the page are clickable. Web links open in a new tab and go through `onLinkClick`; links within the document jump to their target; notes show their text when clicked.
  - `toolbar` accepts a layout: choose and order the built-in items, add separators and your own items (`DEFAULT_TOOLBAR`, `ToolbarLayout`).
  - `shortcuts` rebinds or turns off keyboard shortcuts; the controller lists them in `commands` (both experimental).
  - Core: `ZipEntry` reports `flags`, `crc32`, `centralOffset` and `zip64`, and `ZipArchive` the central directory and end record offsets (for the ZIP patcher editing will use).
  - Core: `parseCsv(text, { sources: true })` records each row's position and the file's line endings and quoting.
  - `RendererInfo` no longer accepts unknown keys (custom renderers that sent extra fields get a type error).

## 0.2.0

### Minor Changes

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`3b8b61a`](https://github.com/sachinabhimay/anypreview/commit/3b8b61a113a82f041153b10b240568f5c11ebcf7) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Spreadsheets open faster and use less memory.
  
  - Large workbooks open on their first sheet; other sheets are read in the parse worker when their tab is first opened. New `openXlsx(bytes)` returns a reader that reads one sheet at a time; sheets not read yet have `pending: true`.
  - **Breaking (core):** `Sheet.cells` is now a packed `CellStore` instead of a `Map` of `Map`s. Read cells with `cellAt(sheet.cells, row, col)`, `textAt(...)` or `allCells(...)`. A 100,000-row sheet copies from the worker in 28 ms instead of 148 ms, and the page heap after opening it is 41 MB instead of 96 MB.
  - Office files are unzipped part by part, on demand, instead of all at once.

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`0d31e31`](https://github.com/sachinabhimay/anypreview/commit/0d31e31b2ba64b4a919d40d9c4d5d0677679c67e) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Security hardening for untrusted files.
  
  - Hyperlinks read from Word, Excel, PowerPoint and OpenDocument files keep only `http`, `https`, `mailto` and `tel` links, links within the document and relative links; `javascript:`, `data:`, `vbscript:`, `file:` and other schemes are dropped, also when disguised with tabs, newlines or leading control characters. With React 18, which does not block `javascript:` URLs, a crafted file could otherwise run script in the host page when a link was clicked. New `safeHref` in core applies the same rule.
  - ZIP limits against "zip bombs": an entry over 16 MB that would expand more than 200:1 is refused (real files reach about 75:1), an Office package may unpack to at most 64 MB or 200 × its size, whichever is larger, and detection no longer unpacks an oversized `[Content_Types].xml` or `mimetype`. These raise the new `ZipBombError`.

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`b9595d7`](https://github.com/sachinabhimay/anypreview/commit/b9595d7a0678302899a0b3574ebc3a82dbe09be6) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Long decks and large JSON files.
  
  - PowerPoint decks of more than 30 slides draw only the slides near the view; the others keep their size. Thumbnails and printing render slides from the model, and search uses each slide's text, so all three still cover every slide. A 200-slide deck has 765 elements in the page instead of 6,841, and its heap is 8 MB instead of 23 MB.
  - JSON files of 512 KB and up are parsed in the parse worker into a flat tree (new `parseJsonTree`, `jsonTree`, `jsonTreeToText`, `jsonKey` and `jsonText` in core), and the tree view lists rows, mounting only those near the view. Every node can be expanded and searched (before, each node showed 200 children behind "Show more", and search saw only drawn rows); memory is lower (a 43 MB file: 34 MB heap instead of 47 MB), and first rows appear a little later (0.4 s on that file). The raw view is windowed for long documents.
  - Search re-checks shortly after bringing an undrawn part into view, so it no longer misses the match when that part draws before the re-run starts watching (seen in WebKit).

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`8eca502`](https://github.com/sachinabhimay/anypreview/commit/8eca5024e1a5e296a0146293c80ce2a3fa9519c1) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Refactor audit (see docs/REFACTOR-AUDIT.md).
  
  - Saved reading positions move to the storage key `anypreview:positions`; positions saved under the old `doc-preview:positions` key are carried over on first read.
  - All viewer messages in the console use the `[anypreview]` prefix.
  - The JSON tree's "N items" / "N keys" summaries are translatable (`jsonItems`, `jsonKeys` messages).
  - `SearchIndex` is exported for custom renderers; `escapeHtml` is exported from core.
  - Node 22 or later is required for tooling (`engines`); Node 18 and 20 are past end of life.
  - Internal helpers that were exported but unused outside their own module are no longer exported from their modules (none were part of the public entry points).

## 0.1.0

### Minor Changes

- First public release: a React document viewer for Word, Excel, PowerPoint, PDF, OpenDocument, CSV, Markdown, code, images, email and ZIP files, drawn entirely in the browser.
