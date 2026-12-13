# @anypreview/core

## 0.6.0

### Minor Changes

- [#102](https://github.com/sachinabhimay/anypreview/pull/102) [`9ed6b20`](https://github.com/sachinabhimay/anypreview/commit/9ed6b20d86a83a9ad282516b744a6936de60a964) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - The code behind every format is reorganised into smaller, separately tested parts, and documents look as they did. Opening a `.docx` no longer downloads the RTF parser, which is now fetched only for RTF files.
  
  Fix: citations in Word 97–2003 (`.doc`) files wait for the document's own text, as they already did for `.docx`, so they no longer resolve against the page before it is laid out.
  
  New: `ownText: true` on a `RendererDefinition` asks for the same wait for a custom renderer that reports `citationText`. Add it if you replaced the built-in `docx`, `json` or `email` renderer with one of the same id: those waited because of their id, and now wait only with `ownText`.
  
  New: the message `pageNotDecoded`, shown for a damaged page of a TIFF, can be translated (it was always in English). `copyRange` in `@anypreview/core` takes the cells as shown, for sheets with edits.
  
  More fixes:
  
  - Excel, Editing mode: copying changed cells copies their new values, and search in large sheets finds them.
  - Excel: links to a cell far outside the data scroll to it, and links to a sheet with an apostrophe in its name work.
  - `.doc` and `.ppt`: pictures stored as bitmaps with the oldest header are drawn correctly.
  - The parser of an `.rtf`, `.xls` or `.ppt` file is fetched together with its renderer, not after it.

### Patch Changes

- [#101](https://github.com/sachinabhimay/anypreview/pull/101) [`899ca23`](https://github.com/sachinabhimay/anypreview/commit/899ca23c94efeda1e4b3b267c2ed364a01518d13) Thanks [@dependabot](https://github.com/apps/dependabot)! - Code highlighting is several times faster with Shiki 4.6.1, for about 7 kB more (gzip) when a code file opens. Also updates fflate to 0.8.4.

## 0.5.1

No changes in this release.

## 0.5.0

### Minor Changes

- [#52](https://github.com/sachinabhimay/anypreview/pull/52) [`8fa3b39`](https://github.com/sachinabhimay/anypreview/commit/8fa3b39d47477428cec058a73c584c061af38366) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations of spreadsheet cells and of slides and shapes.
  
  - `{ type: 'cells', sheet, range }` marks cells in Excel, ODS, CSV and TSV files: `B2`, `A1:C5`, whole columns `C:E` and rows `3:5`, several areas, sheet-qualified references (`'Q1 data'!B2:B9`) and defined names, workbook- or sheet-scoped. `sheet` is a name or the 1-based place among the sheet tabs. Ranges are clipped to the used range and widened to the merged cells they touch; results carry the cells as `cells`. `goTo` opens the sheet and scrolls the range into view, also in large windowed sheets, where cells get their highlight as they scroll in. An unknown sheet or name resolves as `not-found` (`no-match`), cells outside the sheet or an empty file as `not-found` (`out-of-range`), and a bad reference as `not-found` (`invalid`).
  - `{ type: 'slide', slide, shape? }` outlines a slide, or a shape on it found by name, id or place (master and layout decorations are not counted), in PowerPoint and ODP decks. While the slideshow is on, `goTo` shows the cited slide in it.
  - The Citations panel names these targets `Summary!B2:D4` and `Slide 3, Title 1`. `toW3C` / `fromW3C` map cells on the first sheet to RFC 7111 CSV fragments (`cell=2,2-4,4`, exported as `CSV_FRAGMENT`).
  - Renderers report sheets and slides through `RendererInfo.citationCells` and `citationSlides`. Core's slide elements carry `shapeId`, `shapeName` and `inherited` (from the master or layout).
  - Cell and shape citations take their place in document order on their sheet or slide: cells by their top-left cell, shapes by their top edge.
  - Fix: quote and character citations in PowerPoint and ODP decks report the slide they are on (they reported slide 1).

- [#57](https://github.com/sachinabhimay/anypreview/pull/57) [`affb499`](https://github.com/sachinabhimay/anypreview/commit/affb499caf1160aaf953e8b328434446e97a94c6) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Cell, slide and chart citations across sheets and diagrams.
  
  - A defined name whose ranges are on several sheets resolves to one part a sheet: `CitationResult.sheets` lists them (`{ page, name, cells }`), each sheet's cells are marked, `goTo` opens the first and `next()` / `prev()` step through the others. The Citations panel names the sheets, e.g. "Totals (Summary, Detail)". Core's `resolveGoTo` takes `{ manySheets: true }` for this (C3D).
  - SmartArt shapes can be cited by their `modelId` (braces and case don't matter); their ids no longer come from the drawing's `cNvPr`, which are all 0 (C3E).
  - Excel chart titles, axis titles and data labels are searchable and part of `extractText`: after the sheet's cells, or as a chart sheet's text. Core exports `sheetCharts` (C0G).

- [#54](https://github.com/sachinabhimay/anypreview/pull/54) [`0b9a59f`](https://github.com/sachinabhimay/anypreview/commit/0b9a59f77296ac21c69a3b82a84cc30e8757fd2c) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Smaller citation improvements.
  
  - Highlights meet WCAG 2.2 AA contrast in light, dark and forced colors, with dark-theme colours for text highlights and region boxes (C1C).
  - Regions in inches or points on pictures use the picture's own DPI (PNG pHYs, JPEG JFIF or EXIF). Small PDF pages and Word pages that grow past their set height place region boxes correctly (C2B).
  - `toW3C` writes polygons as an `SvgSelector`, and takes a `pageHeight` option for regions measured from the bottom left (C4D).
  - The Claude, OpenAI and Gemini adapters take a `sources` table that maps web and search-result citations to the documents you showed (C4C).
  - Search and `extractText` read the HTML body of emails, and citations quoting it are found and highlighted inside the body (C0B).
  - Chart titles, axis titles and data labels in Word and PowerPoint are searchable and part of `extractText` (C0C).
  - `createMatchWorker` lets the app start the citation matching worker itself, for strict Content Security Policies and custom bundlers (C1E).
  - Shapes in a turned or flipped group are outlined turned with their group, and `goTo` a hidden slide while presenting shows it (C3B).

- [#36](https://github.com/sachinabhimay/anypreview/pull/36) [`2331617`](https://github.com/sachinabhimay/anypreview/commit/23316173824388930365bfb8e9500328926ff612) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations: show where an answer came from.
  
  - `@anypreview/react`: a `citations` prop (and `viewer.citations` / the handle's `citations`) takes quotes, character offsets into `extractText`'s text, or page ranges. Each resolves to `found`, `approximate`, `ambiguous`, `not-found` or `unsupported` (`onCitationsResolved`), is highlighted with the CSS Custom Highlight API (overlay boxes where it is missing), and `goTo`, `next` and `prev` bring it into view, also in long PDF and Word documents whose pages are drawn as they scroll in. Quotes match after normalising whitespace, case, quotes, dashes and hyphenation, with prefix/suffix and page hints, and approximately (up to 10% different), in slices that keep the page responsive. `onCitationClick` reports clicks on a highlight. The matcher is a separate chunk that only viewers with citations load.
  - `@anypreview/core`: `docxTextMap(doc)` gives `docxText` with where each body block, table row and note lies in it, so Word text offsets can be mapped to laid-out pages.

- [#42](https://github.com/sachinabhimay/anypreview/pull/42) [`c0d04a2`](https://github.com/sachinabhimay/anypreview/commit/c0d04a247d28cd97d884486f5fbcd6ea0eca2aba) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel editing: insert, delete, hide and unhide rows and columns.
  
  - `@anypreview/react`: in Editing mode, the row and column headers have a menu (right-click, Shift+F10 or the Menu key) to insert above/below or left/right, delete, hide and unhide; Ctrl/⌘+Shift+= inserts and Ctrl/⌘+− deletes. Each change is one undo step, and changes Excel refuses show its reason.
  - `@anypreview/core`: the XLSX driver takes `xlsx.insert`, `xlsx.delete`, `xlsx.hide` and `xlsx.unhide` operations. Every reference moves as in Excel (formulas on every sheet, defined names and print areas, merges, conditional formatting and data validation, hyperlinks, tables and AutoFilter, notes, threaded comments, drawings, charts and pivot sources); references to deleted cells become `#REF!`. Only the affected parts are rewritten on save. `openXlsxForEditing(...).viewBytes(model)` gives the restructured file to show.

- [#44](https://github.com/sachinabhimay/anypreview/pull/44) [`3963977`](https://github.com/sachinabhimay/anypreview/commit/3963977baed5480a40a2ba3409f1065ce4c99fb8) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel: a status bar with the selection's figures, and a name box with Go To.
  
  - The status bar shows Average, Count and Sum, as Excel does, once two or more filled cells are selected, across every range of a multi-range selection. Values use the cells' number formats; text and booleans are counted but not added; an error leaves only Count. A menu (⋯ button or right-click) adds Numerical Count, Min and Max. Figures are computed over the packed cells only, so whole columns of large sheets stay fast. Screen readers hear them through a polite live region once the selection rests.
  - The name box (a labelled combobox) shows the active cell, or the defined name the selection matches. Typing `B3`, `A1:C4`, `C:E`, `2:5`, `Sheet2!A1`, `'Q1 data'!B2`, `A1,C3:D4` or a defined name selects it and scrolls there, on another sheet or beyond the used range; its list offers the workbook's names. A reference it can't go to is explained.
  - Ctrl+click (Cmd+click on a Mac) adds ranges to the selection. Delete in editing mode clears every selected range.
  - The parser reads `<definedNames>` (workbook and sheet scope) into `workbook.definedNames`, with the cells each name refers to.
  - New exports: `resolveGoTo`, `parseReference`, `parseAreaRef`, `splitSheetPrefix`, `formatReference`, `quoteSheetName`, `findDefinedName`, `definedNameLabel`, `definedNameAreas`, `readDefinedNames`, `sheetIndexByName`, `selectionStats`, `forEachCellIn`, `MAX_ROWS`, `MAX_COLS`, and the types `DefinedName`, `SheetArea`, `SelectionStats`, `GoToResult`.

- [#38](https://github.com/sachinabhimay/anypreview/pull/38) [`69a7d4c`](https://github.com/sachinabhimay/anypreview/commit/69a7d4c5e9cc56b2aeea4ae00b718d2e756541f0) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel: tables (ListObjects) are drawn with their table styles.
  
  - The parser reads `xl/tables/tableN.xml` (name, range, header and totals rows, columns, AutoFilter, style name and options) into `sheet.tables`, and custom table styles from `styles.xml` into `workbook.tableStyles`.
  - All 60 built-in styles (`TableStyleLight1–21`, `Medium1–28`, `Dark1–11`) are generated from the workbook's theme colours, so a table follows its theme. Banded rows and columns, first and last column, header and totals rows, stripe sizes and the corner cells of custom styles are honoured.
  - Formatting set on a cell (its fill, a border edge, a font colour or weight) wins over the table style, as in Excel.
  - Header cells of tables with an AutoFilter show filter buttons. They are drawn only: filtering is not offered yet.
  - New exports: `tableCellFormat`, `tableAt`, `builtinTableStyle`, `BUILTIN_TABLE_STYLES`, `TABLE_STYLE_ELEMENTS`.

- [#30](https://github.com/sachinabhimay/anypreview/pull/30) [`1b22865`](https://github.com/sachinabhimay/anypreview/commit/1b228653ea06e6c2d603b7bbad9974b70efed2e4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - `extractText`: a document's text exactly as search reads it, with the offsets of each page, sheet or slide, so character offsets an AI model cites can be mapped back to the viewer.
  
  - `@anypreview/core` exports a synchronous `extractText(bytes, { type })` for Word, ODT, RTF, PowerPoint, ODP, Excel, ODS, CSV, TSV, JSON, text, code and XML, plus `SearchText`, `slideText`, `sheetText`, `docxText` and `TextExtractionUnsupportedError`.
  - `@anypreview/react` exports `extractText(source, options)` for those and for PDF (through pdf.js), Markdown, notebooks, email and HTML. Large files are read in the parse worker; nothing is drawn.
  - Search no longer reads CSV row numbers, generated column names (A, B…), JSON toggle arrows, chart labels, Word page-number fields, the Endnotes heading, or the zero-width space in empty paragraphs. Search over long decks now reads bullets and line breaks as the slides draw them.

- [#93](https://github.com/sachinabhimay/anypreview/pull/93) [`39fb4af`](https://github.com/sachinabhimay/anypreview/commit/39fb4af84c0bb6c0acb648a87dfcbd3ceb57764c) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word 97–2003 (.doc) files open as Word pages: `parseDoc` reads text through the piece table, styles and direct formatting, sections, tables (merges, nested), lists, headers and footers, footnotes, endnotes, comments, hyperlinks and pictures into the Word model. `extractText` reads .doc text. Word 6/95 and password-protected .doc files say why they can't be shown.

- [#24](https://github.com/sachinabhimay/anypreview/pull/24) [`2a199df`](https://github.com/sachinabhimay/anypreview/commit/2a199dfc8b0eb2b877ec7834376cd73ea1c79351) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Open RTF documents. `parseRtf` in `@anypreview/core` reads Rich Text Format with our own parser (fonts, colours, character and paragraph formatting, lists, tables with merged cells, pictures, links, footnotes, headers and footers, Unicode and code-page text) into the Word document model, and the viewer draws `.rtf` files with the Word page layout.

- [#46](https://github.com/sachinabhimay/anypreview/pull/46) [`4415ec9`](https://github.com/sachinabhimay/anypreview/commit/4415ec94d230b575cb7adf56d3d4f2e0e8be0f9f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word tracked changes. `parseDocx(bytes, { revisions: true })` reads insertions, deletions, moves, formatting changes, paragraph marks and table rows with their author and date (`DocxDocument.revisions`), and `revisionView(doc, mode)` gives the document as Word's All Markup, Simple Markup, No Markup or Original shows it. The viewer has a markup selector, draws insertions, deletions, moves and change bars in a colour per author, and lays pages out for the mode. With `edit` on, changes can be accepted or rejected one at a time or all at once (undoable); saving rewrites only what holds them (`docx.resolveRevision` operations, `resolveRevisions` in `@anypreview/core/edit`). `extractText` takes `markup: 'final' | 'original' | 'all'` (default `final`).

### Patch Changes

- [#89](https://github.com/sachinabhimay/anypreview/pull/89) [`8f839d5`](https://github.com/sachinabhimay/anypreview/commit/8f839d57d12ed50d1f667a2d3d00c8d7d694c3d3) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word, Excel and PowerPoint 97–2003 files: `detect()` now reports `unsupportedVersion` for Word 6/95, Excel 5/95 and PowerPoint 95 files and `encrypted` for password-protected .doc/.xls/.ppt files, and the viewer names the old version or says the file is protected instead of "coming soon". The compound-file reader is hardened against hostile files: sector chains stop at the end of the file and at the stream's size, claimed sizes never allocate more than the chain holds, the mini-stream cutoff is fixed at 4096, and the directory tree is walked without recursion.

- [#91](https://github.com/sachinabhimay/anypreview/pull/91) [`14458c5`](https://github.com/sachinabhimay/anypreview/commit/14458c575956f715e1460c66cf9e2e16bdc63b57) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - PowerPoint 97–2003 presentations (.ppt) open in the PowerPoint viewer. `parsePpt` reads them into the same slide model as .pptx, following the newest saved edit. It reads masters and title masters with their text styles, text with its paragraph and character runs, OfficeArt shapes mapped to the preset geometries, freeforms, fills, lines, rotation, flips and groups, pictures from the Pictures stream (EMF and WMF as SVG), tables, hyperlinks, backgrounds, hidden slides and speaker notes. The slideshow, search, `extractText` (`type: 'ppt'`) and slide and shape citations work as they do for .pptx. A .ppt's parser is its own lazy chunk. Password-protected and PowerPoint 95 files throw `PptUnsupportedError`.

- [#94](https://github.com/sachinabhimay/anypreview/pull/94) [`8eed101`](https://github.com/sachinabhimay/anypreview/commit/8eed101a9353254471406fb191e1876df85b5fe1) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel 97–2003 workbooks (.xls) open in the Excel viewer. `openXls` and `parseXls` read BIFF8 into the same workbook model as .xlsx: sheets with their hidden and very hidden states, shared strings with rich text, fonts, number formats, cell formats (alignment, wrap, indent, rotation, borders, fills) and the palette, 1904 dates, defined names, numbers, text, booleans, errors and formulas with their cached results (and their text in the formula bar, shared formulas included), column widths, row heights, hidden rows and columns, merged cells, frozen panes, gridlines, tab colours, hyperlinks and notes. Selection figures, Go To, search, `extractText` (`type: 'xls'`) and cell citations work as they do for .xlsx. Sheets are read when first shown; an .xls's parser is its own lazy chunk. Password-protected and Excel 5/95 workbooks throw `XlsUnsupportedError`, and the viewer names them.

- [#84](https://github.com/sachinabhimay/anypreview/pull/84) [`e2dbd32`](https://github.com/sachinabhimay/anypreview/commit/e2dbd32ad8cb5f81b2726da1ca8172d6baba2cc0) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word: a table row taller than a page now breaks across pages between its lines, as Word does, instead of being cut off at the page edge. Rows marked "Allow row to break across pages" off (`w:cantSplit`, now read as `TableRow.cantSplit`) stay whole. A paragraph holding a drawing or a text box is drawn as a `<div role="paragraph">`, so the markup is valid HTML and React no longer warns. Security: the remaining XML element scans in Excel and Word editing, and the HTML and email viewers' `<head>` insertion, are linear on crafted files.

- [#87](https://github.com/sachinabhimay/anypreview/pull/87) [`f92b645`](https://github.com/sachinabhimay/anypreview/commit/f92b64527d449c9d86ca0e756cb6774530731061) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Smaller start-up download: `<DocViewer>` no longer loads every parser before a document opens. The viewer's entry is down from 128 kB to 62 kB (gzip), and each format loads its own parsers when it opens, so every format is smaller to open in total (Word 192 → 168 kB, PowerPoint 154 → 129 kB, Excel 169 → 163 kB, CSV 134 → 68 kB). `@anypreview/react` imports single core modules through `@anypreview/core/internal/*`, which is not public API.

- [#77](https://github.com/sachinabhimay/anypreview/pull/77) [`18f90b8`](https://github.com/sachinabhimay/anypreview/commit/18f90b8b737fe8091006732d25c67149cc1b8205) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Security: email parsing no longer slows down on crafted Content-Type headers (a linear scanner replaces a regex that could backtrack), and the parse worker only runs parsers from an explicit list.

- [#78](https://github.com/sachinabhimay/anypreview/pull/78) [`255da0d`](https://github.com/sachinabhimay/anypreview/commit/255da0dd041b57aca277b449a92d9beefb46f560) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Security: reading and editing Excel worksheets no longer slows down on crafted XML. Tag scans stop at the next tag instead of rescanning to the end of the part. Moving a cell when rows or columns are inserted or deleted now sets its reference correctly when the cell has no attributes (`<c>`).

- [#27](https://github.com/sachinabhimay/anypreview/pull/27) [`8a6febf`](https://github.com/sachinabhimay/anypreview/commit/8a6febfd71a26ebff1298982e8c8a4d22ab536d4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Smaller downloads per format. Each renderer now loads only its own parsers, and `@anypreview/core` ships one file per module, so an app's bundler puts each format's code in the chunk that uses it. Measured gzip, on top of the shared viewer: CSV 102 → 5 kB, JSON 102 → 6 kB, Word 127 → 56 kB, Excel 125 → 32 kB, PowerPoint 114 → 24 kB. The viewer itself, loaded before any document, drops from about 158 to 112 kB. The parse worker, which starts only for files of 512 KB and up, still holds every parser.

- [#63](https://github.com/sachinabhimay/anypreview/pull/63) [`c795d9e`](https://github.com/sachinabhimay/anypreview/commit/c795d9eab426450a61cc51dfa6b23d12e2dd058a) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel row and column editing no longer leaves wrong references in saved workbooks:
  - frozen panes grow and shrink with the rows and columns inside them;
  - sparklines and other `extLst` ranges move, and so do form control and OLE object anchors and their linked cells;
  - PivotTables move whole, and changes that would cut through one are refused, as in Excel;
  - hyperlinks into deleted cells are removed.
  
  Tables now behave as in Excel:
  - deleting all of a table's rows or columns removes the table;
  - deleting the total row turns totals off;
  - a table left without data keeps one row;
  - structured references to a deleted column or table (`Table1[Qty]`, `[@Qty]`) become `#REF!`.
  
  `SUM`, `AVERAGE`, `MAX` and `MIN` now return an error found in their arguments, as Excel does.

- [#62](https://github.com/sachinabhimay/anypreview/pull/62) [`11404d1`](https://github.com/sachinabhimay/anypreview/commit/11404d1b55ac422e7137103809b92025f64fd805) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel editing: typing into a table's header cell now renames the table column too, as Excel does (a blank header becomes "ColumnN", a name another column has gets a number, and a number is stored as text). Before, the saved header and the column name disagreed and Excel offered to repair the file. A formula in a header cell is refused with a message.
  
  Excel editing: deleting a row or column that a formula refers to no longer writes a second cached value into the formula's cell when the file stored an empty one (`<v/>`, as Apache POI writes); the file was invalid and Excel offered to repair it.

## 0.4.1

### Patch Changes

- [#13](https://github.com/sachinabhimay/anypreview/pull/13) [`a649458`](https://github.com/sachinabhimay/anypreview/commit/a64945844951eac95c7572a562f66206f763d63c) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Package pages on npm: the core README now covers file type detection, every parser and the lossless editing API (`@anypreview/core/edit`), and the React README opens with what it views and edits.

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

- [#9](https://github.com/sachinabhimay/anypreview/pull/9) [`3497f7a`](https://github.com/sachinabhimay/anypreview/commit/3497f7ab19cc9ecfffc329064add866cdee5c95f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel editing (experimental): with `edit` on, XLSX cells can be edited like in Excel (type to replace, F2 or Enter to edit, the formula bar, Delete to clear), with values read as Excel reads them and formulas computed in the view so totals follow. Saving patches only the edited cells into the original package (inline strings, recalculation on open, calculation chain dropped); cells holding shared, array or data-table formulas are refused with a message. Core: `openXlsxForEditing`, `parseCellInput` and `patchSheetXml` in `@anypreview/core/edit`.

### Patch Changes

- [#11](https://github.com/sachinabhimay/anypreview/pull/11) [`eebeabf`](https://github.com/sachinabhimay/anypreview/commit/eebeabf18a36ce76b74bfe84403b0a80fce7e082) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel editing: after F2, the arrow keys move the caret and Ctrl+A selects the cell's text, instead of moving the grid selection. Text detection and spreadsheet parsing avoid regular expressions that slow down on long, unusual input. Empty corner and spacer cells in CSV and Excel tables are plain cells, so screen readers no longer meet hidden header cells.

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
