# @anypreview/react

## 0.4.1

### Patch Changes

- [#13](https://github.com/sachinabhimay/anypreview/pull/13) [`a649458`](https://github.com/sachinabhimay/anypreview/commit/a64945844951eac95c7572a562f66206f763d63c) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Package pages on npm: the core README now covers file type detection, every parser and the lossless editing API (`@anypreview/core/edit`), and the React README opens with what it views and edits.
- Updated dependencies [[`a649458`](https://github.com/sachinabhimay/anypreview/commit/a64945844951eac95c7572a562f66206f763d63c)]:
  - @anypreview/core@0.4.1

## 0.4.0

### Minor Changes

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - CSV and TSV editing (experimental): with `edit` on, tables become a spreadsheet-style grid: select cells and ranges, type to replace or F2 to edit, Enter/Tab to commit and move, Alt+Enter for a line break, Delete to clear, copy, cut and paste (TSV and HTML), and insert or delete rows and columns. Saving copies untouched rows and line breaks byte for byte and writes edited rows in the file's delimiter, quoting, line ending, encoding and byte-order mark. New `enterBehavior` option. Core: `openCsv` and `csvFromParsed` in `@anypreview/core/edit`, `encodeText`, and `parseCsv`'s row positions are used for saving.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word editing: Enter splits a paragraph at the caret, Backspace at its start joins it to the paragraph before and Delete at its end joins the next; Ctrl/⌘+B, I and U (or the small formatting bar over the paragraph) make text bold, italic or underlined. New paragraphs keep the paragraph's style and numbering; a section break stays with the last part and is never joined away. Saving still rewrites only the edited paragraphs: runs keep their own formatting XML with only the switched properties changed. Core: `DocxModel` now holds each edited paragraph as parts of runs (`DocxPart`, `DocxRun`), and `setRunFormat` switches bold, italic and underline in a `<w:rPr>`.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word editing (experimental): with `edit` on, click a paragraph to edit its text in place, keeping each run's formatting (Shift+Enter for a line break, paste as plain text). Saving rewrites only the edited paragraphs in `word/document.xml`; every run keeps its formatting XML and everything else is kept byte for byte. Paragraphs with links, fields, pictures, notes, comment ranges or tracked changes are not editable yet. Core: `parseDocx(bytes, { sources: true })`, `parseXml(xml, { positions: true })`, and `openDocxForEditing`, `paragraphPart`, `readParagraphXml`, `writeParagraphParts` in `@anypreview/core/edit`.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Drafts (experimental): with `edit.drafts: { store }`, unsaved changes are kept so they survive a reload or a crash, and offered back with Restore and Discard when the same file opens again. Never on by default and never applied without asking; keyed by `documentId` and a fingerprint of the file; removed after save, discard or undoing everything; expire after `ttl`. Stores: `indexedDbDraftStore` from the new `@anypreview/react/drafts-indexeddb` entry, `memoryDraftStore` from `@anypreview/core/edit`, or your own.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Editing API (experimental), the base for editing formats:
  
  - `edit` turns editing on: a Viewing/Editing mode menu, Undo and Redo, Save and a save status next to the file name (Unsaved changes, Saving…, Saved, Couldn't save), with a Retry banner when saving fails. Ctrl/⌘+Z, Ctrl+Y or Ctrl/⌘+Shift+Z, and Ctrl/⌘+S while editing.
  - `onSave` receives the edited file (without it, Save downloads it); `onChange` and `onSaveStateChange` report edits and status. Options: `author`, `initialMode`, `autoSave` (`'debounced'` or `'immediate'`, with retries), `confirmLeave`, `historyLimit`.
  - The controller has `can.edit` and `editing` (mode, undo/redo, save, discard, exportChanges/applyChanges).
  - Core: `@anypreview/core/edit` with `createEditSession` and the `FormatDriver` interface for editable renderers, and `patchZip`.
  
  No built-in format is editable yet; CSV and PDF forms come next.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - PDF annotation tools (experimental): with `edit` on, every PDF can be annotated in Editing mode with pdf.js's own editors: highlight, free text, drawing and images, plus select to move, resize and delete. Annotations and form changes share one undo history and are saved as an incremental update. The editors' code and stylesheet load only when editing is on. New `tools`, `tool` and `setTool` on `controller.editing`, and a `tools` toolbar item.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - PDF forms (experimental): with `edit` on, PDFs with fillable fields (AcroForm) show them as inputs that can be filled in, in Viewing mode too. Each change is one undo step; Save writes the values as an incremental update with pdf.js, so the original bytes stay unchanged (and saving with every change undone returns the original file). XFA-only forms and PDFs read in pieces from a URL are not editable.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel editing (experimental): with `edit` on, XLSX cells can be edited like in Excel (type to replace, F2 or Enter to edit, the formula bar, Delete to clear), with values read as Excel reads them and formulas computed in the view so totals follow. Saving patches only the edited cells into the original package (inline strings, recalculation on open, calculation chain dropped); cells holding shared, array or data-table formulas are refused with a message. Core: `openXlsxForEditing`, `parseCellInput` and `patchSheetXml` in `@anypreview/core/edit`.

### Patch Changes

- [#11](https://github.com/sachinabhimay/anypreview/pull/11) [`eebeabf`](https://github.com/sachinabhimay/anypreview/commit/eebeabf18a36ce76b74bfe84403b0a80fce7e082) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel editing: after F2, the arrow keys move the caret and Ctrl+A selects the cell's text, instead of moving the grid selection. Text detection and spreadsheet parsing avoid regular expressions that slow down on long, unusual input. Empty corner and spacer cells in CSV and Excel tables are plain cells, so screen readers no longer meet hidden header cells.

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - The toolbar stays on one line at any width: items that do not fit move into a More menu (full screen, rotate, download, print, search, zoom, page box, editing tools, redo, undo, in that order), while the file name, side panel button, mode menu, Save and custom items stay. The menu works from the keyboard. Previously, narrow viewers lost the actions that wrapped onto a hidden second line.
- Updated dependencies [[`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f), [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f), [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f), [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f), [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f), [`eebeabf`](https://github.com/sachinabhimay/anypreview/commit/eebeabf18a36ce76b74bfe84403b0a80fce7e082), [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f)]:
  - @anypreview/core@0.4.0

## 0.3.0

### Minor Changes

- [#7](https://github.com/sachinabhimay/anypreview/pull/7) [`3a422f0`](https://github.com/sachinabhimay/anypreview/commit/3a422f085508d7c00f4c737d499f31c4f4c8f6e4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Groundwork for editing, with no change for existing apps:
  
  - PDF: links on the page are clickable. Web links open in a new tab and go through `onLinkClick`; links within the document jump to their target; notes show their text when clicked.
  - `toolbar` accepts a layout: choose and order the built-in items, add separators and your own items (`DEFAULT_TOOLBAR`, `ToolbarLayout`).
  - `shortcuts` rebinds or turns off keyboard shortcuts; the controller lists them in `commands` (both experimental).
  - Core: `ZipEntry` reports `flags`, `crc32`, `centralOffset` and `zip64`, and `ZipArchive` the central directory and end record offsets (for the ZIP patcher editing will use).
  - Core: `parseCsv(text, { sources: true })` records each row's position and the file's line endings and quoting.
  - `RendererInfo` no longer accepts unknown keys (custom renderers that sent extra fields get a type error).

### Patch Changes

- Updated dependencies [[`3a422f0`](https://github.com/sachinabhimay/anypreview/commit/3a422f085508d7c00f4c737d499f31c4f4c8f6e4)]:
  - @anypreview/core@0.3.0

## 0.2.0

### Minor Changes

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`1f29261`](https://github.com/sachinabhimay/anypreview/commit/1f29261d288181b81804204be77e81f12fe30c0d) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Large code files are highlighted. Files over 64 KB are highlighted in a Web Worker, 500 lines at a time, carrying the grammar state from block to block (a 250 KB file shows its colours in 0.6 s instead of 1.4 s, with no main-thread freeze over 50 ms instead of 0.4 s); the 300 KB "highlighting off" limit is gone. Without workers they are highlighted on the main thread in short slices. New option `createHighlightWorker` supplies the worker yourself. Also fixed: long unwrapped code files laid their lines side by side in windowed blocks, and turning on line wrapping added a blank line between lines.

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`3b8b61a`](https://github.com/sachinabhimay/anypreview/commit/3b8b61a113a82f041153b10b240568f5c11ebcf7) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Spreadsheets open faster and use less memory.
  
  - Large workbooks open on their first sheet; other sheets are read in the parse worker when their tab is first opened. New `openXlsx(bytes)` returns a reader that reads one sheet at a time; sheets not read yet have `pending: true`.
  - **Breaking (core):** `Sheet.cells` is now a packed `CellStore` instead of a `Map` of `Map`s. Read cells with `cellAt(sheet.cells, row, col)`, `textAt(...)` or `allCells(...)`. A 100,000-row sheet copies from the worker in 28 ms instead of 148 ms, and the page heap after opening it is 41 MB instead of 96 MB.
  - Office files are unzipped part by part, on demand, instead of all at once.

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

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`81dad58`](https://github.com/sachinabhimay/anypreview/commit/81dad588163389d973bd0cfa9a550af0fa89ead3) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Very wide spreadsheets show every column. Sheets with more than 64 unfrozen columns mount only the columns near the view (frozen columns always), so a 3,000-column sheet stays fast; scrolling, keyboard moves, links and search reach the columns that are not mounted. The 200-column limit and its notice are gone. Frozen column headers no longer slide under the other headers when scrolling sideways.

### Patch Changes

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`0d31e31`](https://github.com/sachinabhimay/anypreview/commit/0d31e31b2ba64b4a919d40d9c4d5d0677679c67e) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Security hardening for untrusted files.
  
  - Hyperlinks read from Word, Excel, PowerPoint and OpenDocument files keep only `http`, `https`, `mailto` and `tel` links, links within the document and relative links; `javascript:`, `data:`, `vbscript:`, `file:` and other schemes are dropped, also when disguised with tabs, newlines or leading control characters. With React 18, which does not block `javascript:` URLs, a crafted file could otherwise run script in the host page when a link was clicked. New `safeHref` in core applies the same rule.
  - ZIP limits against "zip bombs": an entry over 16 MB that would expand more than 200:1 is refused (real files reach about 75:1), an Office package may unpack to at most 64 MB or 200 × its size, whichever is larger, and detection no longer unpacks an oversized `[Content_Types].xml` or `mimetype`. These raise the new `ZipBombError`.

- [#1](https://github.com/sachinabhimay/anypreview/pull/1) [`2af4360`](https://github.com/sachinabhimay/anypreview/commit/2af43601c4fdc299c1c80e92bdc2528fee46211a) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - `@anypreview/react` no longer contains its own copy of `@anypreview/core`: it imports the `@anypreview/core` package it depends on, so apps using both ship core once. The package's JavaScript is 344 KB without core (its `dist` shrinks from 8.6 MB to 7.3 MB). The parse worker still includes what it needs.
- Updated dependencies [[`3b8b61a`](https://github.com/sachinabhimay/anypreview/commit/3b8b61a113a82f041153b10b240568f5c11ebcf7), [`0d31e31`](https://github.com/sachinabhimay/anypreview/commit/0d31e31b2ba64b4a919d40d9c4d5d0677679c67e), [`b9595d7`](https://github.com/sachinabhimay/anypreview/commit/b9595d7a0678302899a0b3574ebc3a82dbe09be6), [`8eca502`](https://github.com/sachinabhimay/anypreview/commit/8eca5024e1a5e296a0146293c80ce2a3fa9519c1)]:
  - @anypreview/core@0.2.0

## 0.1.0

### Minor Changes

- First public release: a React document viewer for Word, Excel, PowerPoint, PDF, OpenDocument, CSV, Markdown, code, images, email and ZIP files, drawn entirely in the browser.

### Patch Changes

- Updated dependencies [`3b9403f`]:
  - @anypreview/core@0.1.0
