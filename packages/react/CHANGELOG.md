# @anypreview/react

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
- Updated dependencies [[`9ed6b20`](https://github.com/sachinabhimay/anypreview/commit/9ed6b20d86a83a9ad282516b744a6936de60a964), [`899ca23`](https://github.com/sachinabhimay/anypreview/commit/899ca23c94efeda1e4b3b267c2ed364a01518d13)]:
  - @anypreview/core@0.6.0

## 0.5.1

### Patch Changes

- [#98](https://github.com/sachinabhimay/anypreview/pull/98) [`dc69c22`](https://github.com/sachinabhimay/anypreview/commit/dc69c22a235440d598036f0b328ce9c5948115c7) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Fix: an email with attachments no longer re-renders the viewer in a loop when the app passes `pdf` (or `workers`) as a new object on every render, as `useDocViewer({ source, pdf: { assetsUrl } })` in a component does. The loop kept the page busy and blocked app navigation, such as Next.js links. Renderer reports that change nothing no longer re-render the viewer, and the citation loaders' failures are reported as warnings.
- Updated dependencies []:
  - @anypreview/core@0.5.1

## 0.5.0

### Minor Changes

- [#40](https://github.com/sachinabhimay/anypreview/pull/40) [`129fc12`](https://github.com/sachinabhimay/anypreview/commit/129fc124699a1bd71b552275435610298acd2c59) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citation adapters in a new entry point, `@anypreview/react/citations`: `fromClaude`, `fromOpenAI`, `fromGemini`, `fromAzureLayout` and `fromTextract` turn each provider's citation output into `citations` for the viewer, and `toW3C` / `fromW3C` convert targets to and from W3C Web Annotation selectors. Quotes are built from the retrieved text, never from OpenAI's `index` or Gemini's byte offsets, and anything that can't be shown is returned in `skipped` with a reason.

- [#52](https://github.com/sachinabhimay/anypreview/pull/52) [`8fa3b39`](https://github.com/sachinabhimay/anypreview/commit/8fa3b39d47477428cec058a73c584c061af38366) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations of spreadsheet cells and of slides and shapes.
  
  - `{ type: 'cells', sheet, range }` marks cells in Excel, ODS, CSV and TSV files: `B2`, `A1:C5`, whole columns `C:E` and rows `3:5`, several areas, sheet-qualified references (`'Q1 data'!B2:B9`) and defined names, workbook- or sheet-scoped. `sheet` is a name or the 1-based place among the sheet tabs. Ranges are clipped to the used range and widened to the merged cells they touch; results carry the cells as `cells`. `goTo` opens the sheet and scrolls the range into view, also in large windowed sheets, where cells get their highlight as they scroll in. An unknown sheet or name resolves as `not-found` (`no-match`), cells outside the sheet or an empty file as `not-found` (`out-of-range`), and a bad reference as `not-found` (`invalid`).
  - `{ type: 'slide', slide, shape? }` outlines a slide, or a shape on it found by name, id or place (master and layout decorations are not counted), in PowerPoint and ODP decks. While the slideshow is on, `goTo` shows the cited slide in it.
  - The Citations panel names these targets `Summary!B2:D4` and `Slide 3, Title 1`. `toW3C` / `fromW3C` map cells on the first sheet to RFC 7111 CSV fragments (`cell=2,2-4,4`, exported as `CSV_FRAGMENT`).
  - Renderers report sheets and slides through `RendererInfo.citationCells` and `citationSlides`. Core's slide elements carry `shapeId`, `shapeName` and `inherited` (from the master or layout).
  - Cell and shape citations take their place in document order on their sheet or slide: cells by their top-left cell, shapes by their top edge.
  - Fix: quote and character citations in PowerPoint and ODP decks report the slide they are on (they reported slide 1).

- [#41](https://github.com/sachinabhimay/anypreview/pull/41) [`b3026ff`](https://github.com/sachinabhimay/anypreview/commit/b3026ff4dcd6af8569ed06fe8687ffec4b240b54) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations: region targets and cited pages.
  
  - `{ type: 'region', page, box | polygon, units, origin? }` draws a box or polygon on a PDF, Word or PowerPoint page, a picture or a TIFF page, in fractions, points, inches or pixels. On PDF, points default to PDF coordinates (bottom-left origin), with the page's `/Rotate`, CropBox and `UserUnit` allowed for. The shape is drawn in a layer on its page that follows zoom, scrolling and rotation; `goTo` scrolls it into view, the active one is drawn more strongly, and clicking it calls `onCitationClick`. A page that does not exist or a box off the page resolves as `not-found` (`reason: 'out-of-range'`), bad numbers as `not-found` (`reason: 'invalid'`), and a box partly off the page is clipped. Results carry the drawn shape as `region`.
  - `{ type: 'pages' }` citations now outline each cited page, the active one more strongly.
  - Renderers with pages report them through `RendererInfo.regionPages`.

- [#58](https://github.com/sachinabhimay/anypreview/pull/58) [`bd8b6a2`](https://github.com/sachinabhimay/anypreview/commit/bd8b6a2f613fd6b25089bbf0ecf59da135147b05) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations in the remaining formats: code, XML, JSON, notebooks, email and HTML pages.
  
  - Results in formats without pages carry `location` (lines, an XML element path, a JSON path, a notebook cell or output, the email subject or body), and the Citations panel shows it.
  - JSON opens collapsed rows to reach a citation; large code files draw the cited lines first.
  - Email: a new `attachment` target cites text inside an attachment, resolved without opening it; going to it opens the attachment in the email's preview. Clicking a highlight inside an HTML email body goes to its citation (not yet in WebKit).
  - HTML pages: without `html.allowScripts` the page is now searchable and citable (read in its same-origin, script-less frame). With `html.allowScripts` the page runs in an opaque-origin frame; search stays off and text citations resolve as `unsupported` (`no-text`).
  - `extractText` for HTML now keeps `noscript` content, matching what the viewer shows.
  - Quotes as models write them: leading, trailing or middle ellipses (`...`, `[…]`) and surrounding quote marks are matched part by part.

- [#45](https://github.com/sachinabhimay/anypreview/pull/45) [`b1206f6`](https://github.com/sachinabhimay/anypreview/commit/b1206f677bf9c0107855bf49ce396c178589d704) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations panel, keyboard and screen-reader support, and `useCitations`.
  
  - `showCitations` adds a Citations tab to the side panel: every citation with its label, quote (or what it points at), page and status in words, shown ones in document order. Clicking an entry goes to it, and the active citation stays in sync with the document, the keys and the app. The panel is a chunk of its own, loaded only when used; `<DocViewerCitations viewer>` is the list on its own for custom layouts.
  - `]` and `[` go to the next and previous citation (commands `nextCitation` and `previousCitation`, rebindable through `shortcuts`). Tab reaches each highlighted citation in document order, through an invisible focusable mark over it named "Citation 2 of 5: [2]"; Enter calls `onCitationClick`. A polite live region announces each citation that becomes active, with its quote or why it is not shown.
  - `useCitations(viewer)` gives the panel's state and actions for a list of your own: entries in document order with `text`, `statusText`, `alsoOn`, `place` and `name`, the active entry, the count, and `goTo` / `next` / `prev` / `set`.
  - New messages for translation: `citationsTab`, `noCitations`, `citationPosition`, `citationStatus`, `citationAlsoOn`, `citationTarget`, `nextCitation`, `previousCitation`. `SidebarTab` and `defaultSidebar` accept `'citations'`.

- [#51](https://github.com/sachinabhimay/anypreview/pull/51) [`1e0122d`](https://github.com/sachinabhimay/anypreview/commit/1e0122d71ec0cb3a77bb3bd40b13d7ae03ad9755) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations: offsets checked against their quote, matching in a worker, and better order and announcements.
  
  - A `chars` target can carry the text expected there: `{ type: 'chars', start, end, quote }`. The offsets are used when the text there matches the quote (after normalising), and the quote is matched otherwise, nearest the offsets; the result's `via` says which (`'chars'` or `'quote'`). `fromClaude` now maps `char_location` to this by default (`charLocation: 'both'`); `'quote'` and `'chars'` give the quote or the bare offsets as before. `fromW3C` reads a `TextPositionSelector` and a `TextQuoteSelector` together as offsets with their quote.
  - Texts over 1 MB are matched in a Web Worker (with `workers: false`, or where a worker cannot start, on the main thread in slices). The approximate-match step for long quotes is much cheaper and yields as it goes, so resolving never holds the page for long.
  - Region and page citations are ordered among the text of their page by how far down the page they start (results carry `top`), in the Citations panel, `next()` / `prev()` and Tab order.
  - Going to the same citation twice in a row is announced to screen readers again.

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

- [#31](https://github.com/sachinabhimay/anypreview/pull/31) [`e7ef03e`](https://github.com/sachinabhimay/anypreview/commit/e7ef03e741c31cec16098c7e73bb99bdad1d19b8) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel: text overflows into neighbouring cells as Excel draws it. Report titles are no longer squeezed into one cell.
  
  - Left-aligned and General text spills right, right-aligned text spills left, and centred text spills both ways, centred on its cell. Center Across Selection (`centerContinuous`) is centred across its run of empty cells.
  - Overflow stops, and the text is clipped, at the next cell with a value (including a formula that returns `""`), at a merged cell and at the frozen-pane edge. Before, left-aligned text ran over the value next to it.
  - Text formula results overflow too. Numbers, dates, booleans, errors, and wrapped, shrunk or rotated text never do.
  - Overflow is computed from the sheet, not from the drawn cells, so it is the same at every zoom and in wide sheets whose columns are drawn only near the view: text from a column that isn't drawn still shows where it spills. Right-to-left sheets are mirrored.
  - The active cell's frame is drawn above overflowing text, and clicks on a covered cell select that cell.

- [#30](https://github.com/sachinabhimay/anypreview/pull/30) [`1b22865`](https://github.com/sachinabhimay/anypreview/commit/1b228653ea06e6c2d603b7bbad9974b70efed2e4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - `extractText`: a document's text exactly as search reads it, with the offsets of each page, sheet or slide, so character offsets an AI model cites can be mapped back to the viewer.
  
  - `@anypreview/core` exports a synchronous `extractText(bytes, { type })` for Word, ODT, RTF, PowerPoint, ODP, Excel, ODS, CSV, TSV, JSON, text, code and XML, plus `SearchText`, `slideText`, `sheetText`, `docxText` and `TextExtractionUnsupportedError`.
  - `@anypreview/react` exports `extractText(source, options)` for those and for PDF (through pdf.js), Markdown, notebooks, email and HTML. Large files are read in the parse worker; nothing is drawn.
  - Search no longer reads CSV row numbers, generated column names (A, B…), JSON toggle arrows, chart labels, Word page-number fields, the Endnotes heading, or the zero-width space in empty paragraphs. Search over long decks now reads bullets and line breaks as the slides draw them.

- [#93](https://github.com/sachinabhimay/anypreview/pull/93) [`39fb4af`](https://github.com/sachinabhimay/anypreview/commit/39fb4af84c0bb6c0acb648a87dfcbd3ceb57764c) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word 97–2003 (.doc) files open as Word pages: `parseDoc` reads text through the piece table, styles and direct formatting, sections, tables (merges, nested), lists, headers and footers, footnotes, endnotes, comments, hyperlinks and pictures into the Word model. `extractText` reads .doc text. Word 6/95 and password-protected .doc files say why they can't be shown.

- [#17](https://github.com/sachinabhimay/anypreview/pull/17) [`1234ba4`](https://github.com/sachinabhimay/anypreview/commit/1234ba4b0ae101edbd4d0e6ce5a7d4ef239113c4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Long Word documents draw only the pages near the view.
  
  - Documents of more than 30 pages keep every page's frame (its size and label) but draw only the pages within two screens of the view. The outline, search, links and the page number box reach every page, and thumbnails and printing draw pages from the layout. A 181-page document has 705 elements in the page instead of 19,660 and a 44 MB heap instead of 78 MB; at 721 pages, 1,785 elements instead of 78,520.
  - In those documents, search leaves out headers, footers and comment cards, which repeat on every page.

- [#23](https://github.com/sachinabhimay/anypreview/pull/23) [`e6d4359`](https://github.com/sachinabhimay/anypreview/commit/e6d435985787909a827d94ce5a475cd7f0d7f827) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - PDF signatures: in Editing mode the new **Signature** tool opens a dialog to draw, type or upload a signature, with a description that is saved as its alternative text. The signature is placed on the page in view like an image stamp (move, resize, delete, undo) and saved as a Stamp annotation in the incremental update. The **Image** tool now places the chosen picture on the page too (it used to arm a mode that placed nothing).
  
  The editors' floating toolbar shows its delete icon again (pdf.js's light/dark colours were not resolved), and its alt-text button, which opened nothing, is hidden.
  
  New messages for translations: `signatureTitle`, `signatureDraw`, `signatureType`, `signatureUpload`, `signatureDrawArea`, `signatureClear`, `signatureName`, `signatureChooseImage`, `signatureDescription`, `signatureDescriptionHint`, `signatureDefaultDescription`, `signatureAdd` and `cancel`.

- [#24](https://github.com/sachinabhimay/anypreview/pull/24) [`2a199df`](https://github.com/sachinabhimay/anypreview/commit/2a199dfc8b0eb2b877ec7834376cd73ea1c79351) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Open RTF documents. `parseRtf` in `@anypreview/core` reads Rich Text Format with our own parser (fonts, colours, character and paragraph formatting, lists, tables with merged cells, pictures, links, footnotes, headers and footers, Unicode and code-page text) into the Word document model, and the viewer draws `.rtf` files with the Word page layout.

- [#46](https://github.com/sachinabhimay/anypreview/pull/46) [`4415ec9`](https://github.com/sachinabhimay/anypreview/commit/4415ec94d230b575cb7adf56d3d4f2e0e8be0f9f) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word tracked changes. `parseDocx(bytes, { revisions: true })` reads insertions, deletions, moves, formatting changes, paragraph marks and table rows with their author and date (`DocxDocument.revisions`), and `revisionView(doc, mode)` gives the document as Word's All Markup, Simple Markup, No Markup or Original shows it. The viewer has a markup selector, draws insertions, deletions, moves and change bars in a colour per author, and lays pages out for the mode. With `edit` on, changes can be accepted or rejected one at a time or all at once (undoable); saving rewrites only what holds them (`docx.resolveRevision` operations, `resolveRevisions` in `@anypreview/core/edit`). `extractText` takes `markup: 'final' | 'original' | 'all'` (default `final`).

### Patch Changes

- [#70](https://github.com/sachinabhimay/anypreview/pull/70) [`5906b46`](https://github.com/sachinabhimay/anypreview/commit/5906b467e2a7aa246c4c4274d9988e7c714a3686) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - `getState().citations.active` now shows the citation that `citations.next()`, `prev()` or `goTo()` went to straight away. Before, it kept the previous id until React had rendered the move, so a caller that read the state right after `next()` could get the old citation, or `undefined` the first time.

- [#79](https://github.com/sachinabhimay/anypreview/pull/79) [`955fffa`](https://github.com/sachinabhimay/anypreview/commit/955fffabbe7e6b91c8832732776fc0c82fd23936) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Opening a large CSV, code or log file no longer joins the whole text of the document when there are no citations. A 1,000,000-row CSV peaked at about 1.2 GB of JavaScript heap and had a 400 ms main-thread task while loading; it now peaks at about 250 MB.

- [#59](https://github.com/sachinabhimay/anypreview/pull/59) [`f06cf4e`](https://github.com/sachinabhimay/anypreview/commit/f06cf4efec98f272cd2c78469ba65c9edd390e4d) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations on pages that aren't drawn yet (long PDFs, long Word documents) are now ordered by where their text really is on the page: pdf.js text positions for PDF, and the laid-out lines for Word. A region low on a page no longer sorts above text that is above it. When the page is drawn, the text is measured once more, without announcing anything. Pages turned by the viewer now turn their text layer too, so search and citation highlights line up with the page.

- [#50](https://github.com/sachinabhimay/anypreview/pull/50) [`02bdacd`](https://github.com/sachinabhimay/anypreview/commit/02bdacdf790faeabc0e732264224244715c9139d) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - README: citations, with a short example and links to the guides and the playground.

- [#73](https://github.com/sachinabhimay/anypreview/pull/73) [`c1a6b19`](https://github.com/sachinabhimay/anypreview/commit/c1a6b198a895104b962f6f8697993aa05494910e) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Turning a picture sideways no longer makes React log "Maximum update depth exceeded" dozens of times. The shared fit-to-view scale is now reported only when it changes, not each time a renderer passes a new size object, so no renderer can loop through it.

- [#89](https://github.com/sachinabhimay/anypreview/pull/89) [`8f839d5`](https://github.com/sachinabhimay/anypreview/commit/8f839d57d12ed50d1f667a2d3d00c8d7d694c3d3) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word, Excel and PowerPoint 97–2003 files: `detect()` now reports `unsupportedVersion` for Word 6/95, Excel 5/95 and PowerPoint 95 files and `encrypted` for password-protected .doc/.xls/.ppt files, and the viewer names the old version or says the file is protected instead of "coming soon". The compound-file reader is hardened against hostile files: sector chains stop at the end of the file and at the stream's size, claimed sizes never allocate more than the chain holds, the mini-stream cutoff is fixed at 4096, and the directory tree is walked without recursion.

- [#91](https://github.com/sachinabhimay/anypreview/pull/91) [`14458c5`](https://github.com/sachinabhimay/anypreview/commit/14458c575956f715e1460c66cf9e2e16bdc63b57) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - PowerPoint 97–2003 presentations (.ppt) open in the PowerPoint viewer. `parsePpt` reads them into the same slide model as .pptx, following the newest saved edit. It reads masters and title masters with their text styles, text with its paragraph and character runs, OfficeArt shapes mapped to the preset geometries, freeforms, fills, lines, rotation, flips and groups, pictures from the Pictures stream (EMF and WMF as SVG), tables, hyperlinks, backgrounds, hidden slides and speaker notes. The slideshow, search, `extractText` (`type: 'ppt'`) and slide and shape citations work as they do for .pptx. A .ppt's parser is its own lazy chunk. Password-protected and PowerPoint 95 files throw `PptUnsupportedError`.

- [#94](https://github.com/sachinabhimay/anypreview/pull/94) [`8eed101`](https://github.com/sachinabhimay/anypreview/commit/8eed101a9353254471406fb191e1876df85b5fe1) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel 97–2003 workbooks (.xls) open in the Excel viewer. `openXls` and `parseXls` read BIFF8 into the same workbook model as .xlsx: sheets with their hidden and very hidden states, shared strings with rich text, fonts, number formats, cell formats (alignment, wrap, indent, rotation, borders, fills) and the palette, 1904 dates, defined names, numbers, text, booleans, errors and formulas with their cached results (and their text in the formula bar, shared formulas included), column widths, row heights, hidden rows and columns, merged cells, frozen panes, gridlines, tab colours, hyperlinks and notes. Selection figures, Go To, search, `extractText` (`type: 'xls'`) and cell citations work as they do for .xlsx. Sheets are read when first shown; an .xls's parser is its own lazy chunk. Password-protected and Excel 5/95 workbooks throw `XlsUnsupportedError`, and the viewer names them.

- [#85](https://github.com/sachinabhimay/anypreview/pull/85) [`bf8e2fb`](https://github.com/sachinabhimay/anypreview/commit/bf8e2fb65acce0f237f4fc0c6e1006235823e9a0) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Citations: going to a slide or shape citation while presenting now shows that slide in the slideshow every time (it sometimes scrolled the slide list behind the slideshow instead). PDF: after drawing with the ink tool in Safari, later clicks no longer throw an error.

- [#84](https://github.com/sachinabhimay/anypreview/pull/84) [`e2dbd32`](https://github.com/sachinabhimay/anypreview/commit/e2dbd32ad8cb5f81b2726da1ca8172d6baba2cc0) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word: a table row taller than a page now breaks across pages between its lines, as Word does, instead of being cut off at the page edge. Rows marked "Allow row to break across pages" off (`w:cantSplit`, now read as `TableRow.cantSplit`) stay whole. A paragraph holding a drawing or a text box is drawn as a `<div role="paragraph">`, so the markup is valid HTML and React no longer warns. Security: the remaining XML element scans in Excel and Word editing, and the HTML and email viewers' `<head>` insertion, are linear on crafted files.

- [#87](https://github.com/sachinabhimay/anypreview/pull/87) [`f92b645`](https://github.com/sachinabhimay/anypreview/commit/f92b64527d449c9d86ca0e756cb6774530731061) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Smaller start-up download: `<DocViewer>` no longer loads every parser before a document opens. The viewer's entry is down from 128 kB to 62 kB (gzip), and each format loads its own parsers when it opens, so every format is smaller to open in total (Word 192 → 168 kB, PowerPoint 154 → 129 kB, Excel 169 → 163 kB, CSV 134 → 68 kB). `@anypreview/react` imports single core modules through `@anypreview/core/internal/*`, which is not public API.

- [#77](https://github.com/sachinabhimay/anypreview/pull/77) [`18f90b8`](https://github.com/sachinabhimay/anypreview/commit/18f90b8b737fe8091006732d25c67149cc1b8205) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Security: email parsing no longer slows down on crafted Content-Type headers (a linear scanner replaces a regex that could backtrack), and the parse worker only runs parsers from an explicit list.

- [#27](https://github.com/sachinabhimay/anypreview/pull/27) [`8a6febf`](https://github.com/sachinabhimay/anypreview/commit/8a6febfd71a26ebff1298982e8c8a4d22ab536d4) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Smaller downloads per format. Each renderer now loads only its own parsers, and `@anypreview/core` ships one file per module, so an app's bundler puts each format's code in the chunk that uses it. Measured gzip, on top of the shared viewer: CSV 102 → 5 kB, JSON 102 → 6 kB, Word 127 → 56 kB, Excel 125 → 32 kB, PowerPoint 114 → 24 kB. The viewer itself, loaded before any document, drops from about 158 to 112 kB. The parse worker, which starts only for files of 512 KB and up, still holds every parser.

- [#96](https://github.com/sachinabhimay/anypreview/pull/96) [`07eb84f`](https://github.com/sachinabhimay/anypreview/commit/07eb84f570d83b47da6e470be2e863c34bbe2d8b) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - The toolbar keeps a file's extension in view when its name is too long for the space: the name is shortened in the middle ("quarterly-repo….pdf") instead of at the end, and the full name is its tooltip.

- [#22](https://github.com/sachinabhimay/anypreview/pull/22) [`33ff4e5`](https://github.com/sachinabhimay/anypreview/commit/33ff4e5fff815d1aa7f28703629195e0ba813f66) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word: a floating picture that would hang past the bottom of a page no longer makes the page taller. Its paragraph moves to the next page together with it, a paragraph is never cut through its picture, a heading kept with the next paragraph also makes room for that paragraph's picture, and text that wrapped around a picture keeps the same line breaks where it continues on the next page.

- [#29](https://github.com/sachinabhimay/anypreview/pull/29) [`8295875`](https://github.com/sachinabhimay/anypreview/commit/8295875714f3f04737b7edcb612e75c1ab6b709d) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word editing: a paragraph reached with Tab keeps the focus when the pages are laid out again (for example when web fonts finish loading), so Enter still opens it. In long documents, pages drawn while scrolling join the tab order too.

- [#19](https://github.com/sachinabhimay/anypreview/pull/19) [`9d90176`](https://github.com/sachinabhimay/anypreview/commit/9d90176217919d4e612cf37c7c28bcd57ad64749) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word documents are measured a slice at a time, yielding to the browser between slices, so opening a long one no longer freezes the page: at 721 pages the longest main-thread task is 85 ms instead of 479 ms, and the first page shows a little sooner (1.0 s instead of 1.17 s). Only the current slice is kept in the hidden measured copy.
  
  Pictures keep the size stored in the file, also once loaded: a picture stretched in Word is drawn stretched, and its height no longer depends on whether it had loaded when the page was measured.

- [#61](https://github.com/sachinabhimay/anypreview/pull/61) [`b612ffa`](https://github.com/sachinabhimay/anypreview/commit/b612ffa32e569d69a03adbab89ca286db74ac788) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word and RTF: the content of a vertically merged table cell that is taller than its rows on a page now carries on to the next page instead of being cut off at the page edge. It is cut between lines (never through a floating picture) and continues in the merge's piece on the next page, below any repeated header rows. Rows are laid out as Word does: a merged cell that needs more room makes the last row it spans taller, pushing the rows after it down.

- [#35](https://github.com/sachinabhimay/anypreview/pull/35) [`439a244`](https://github.com/sachinabhimay/anypreview/commit/439a2445456f548d26a8df8fa1de15319b933c0d) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Word and RTF: a vertically merged table cell cut by a page break is drawn on both pages, as Word does, so the other cells of the continued rows stay in their own columns instead of shifting left. The piece on the next page continues the merge under any repeated header rows, with the same shading and borders.

- [#71](https://github.com/sachinabhimay/anypreview/pull/71) [`f6f0b51`](https://github.com/sachinabhimay/anypreview/commit/f6f0b51cd19dec40917d7b3069a251b10cc42150) Thanks [@sachinabhimay](https://github.com/sachinabhimay)! - Excel: going to cells far down and across a large sheet (a citation's `goTo`, the name box, a link) now draws them in one update, not one re-render per step as the scroll position was observed, so the range shows quickly even on slow machines. When a sheet has no frozen rows, its first rows are no longer kept drawn after scrolling away from them.
- Updated dependencies [[`8fa3b39`](https://github.com/sachinabhimay/anypreview/commit/8fa3b39d47477428cec058a73c584c061af38366), [`affb499`](https://github.com/sachinabhimay/anypreview/commit/affb499caf1160aaf953e8b328434446e97a94c6), [`0b9a59f`](https://github.com/sachinabhimay/anypreview/commit/0b9a59f77296ac21c69a3b82a84cc30e8757fd2c), [`2331617`](https://github.com/sachinabhimay/anypreview/commit/23316173824388930365bfb8e9500328926ff612), [`c0d04a2`](https://github.com/sachinabhimay/anypreview/commit/c0d04a247d28cd97d884486f5fbcd6ea0eca2aba), [`3963977`](https://github.com/sachinabhimay/anypreview/commit/3963977baed5480a40a2ba3409f1065ce4c99fb8), [`69a7d4c`](https://github.com/sachinabhimay/anypreview/commit/69a7d4c5e9cc56b2aeea4ae00b718d2e756541f0), [`1b22865`](https://github.com/sachinabhimay/anypreview/commit/1b228653ea06e6c2d603b7bbad9974b70efed2e4), [`8f839d5`](https://github.com/sachinabhimay/anypreview/commit/8f839d57d12ed50d1f667a2d3d00c8d7d694c3d3), [`39fb4af`](https://github.com/sachinabhimay/anypreview/commit/39fb4af84c0bb6c0acb648a87dfcbd3ceb57764c), [`14458c5`](https://github.com/sachinabhimay/anypreview/commit/14458c575956f715e1460c66cf9e2e16bdc63b57), [`8eed101`](https://github.com/sachinabhimay/anypreview/commit/8eed101a9353254471406fb191e1876df85b5fe1), [`e2dbd32`](https://github.com/sachinabhimay/anypreview/commit/e2dbd32ad8cb5f81b2726da1ca8172d6baba2cc0), [`f92b645`](https://github.com/sachinabhimay/anypreview/commit/f92b64527d449c9d86ca0e756cb6774530731061), [`2a199df`](https://github.com/sachinabhimay/anypreview/commit/2a199dfc8b0eb2b877ec7834376cd73ea1c79351), [`18f90b8`](https://github.com/sachinabhimay/anypreview/commit/18f90b8b737fe8091006732d25c67149cc1b8205), [`255da0d`](https://github.com/sachinabhimay/anypreview/commit/255da0dd041b57aca277b449a92d9beefb46f560), [`8a6febf`](https://github.com/sachinabhimay/anypreview/commit/8a6febfd71a26ebff1298982e8c8a4d22ab536d4), [`4415ec9`](https://github.com/sachinabhimay/anypreview/commit/4415ec94d230b575cb7adf56d3d4f2e0e8be0f9f), [`c795d9e`](https://github.com/sachinabhimay/anypreview/commit/c795d9eab426450a61cc51dfa6b23d12e2dd058a), [`11404d1`](https://github.com/sachinabhimay/anypreview/commit/11404d1b55ac422e7137103809b92025f64fd805)]:
  - @anypreview/core@0.5.0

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
