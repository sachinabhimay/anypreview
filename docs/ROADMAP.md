# AnyPreview roadmap

Where the project stands and what comes next. Phases 0, 2, 3, 4 and 5 are done (common features, headless API, large documents, benchmarks and the npm release); citations, Excel editing, Word tracked changes and the Office 97–2003 formats shipped in 0.5.0. Now: stability (P1), then 1.0, then the P2 features below.

Sizes are rough: **S** ≈ a day, **M** ≈ a few days, **L** ≈ a week or more.
Every item ships with sample files in the demo, parser tests, and a browser check.

**Status, priority and what comes next live in [`plan/`](../plan/README.md)**, one file per item: run `npm run plan -- next` or `npm run plan -- board`. This file keeps the narrative and the history. **Deferred work becomes a plan item** (`npm run plan -- add …`) in the same change, with what, where and why; a mention in a reply, a PR body or a session note is not enough on its own.

## Where things stand (updated 12 Dec 2026)

Published: `@anypreview/core` and `@anypreview/react` **0.5.0** on npm (12 Dec 2026); docs and playground at https://anypreview.pages.dev. Pending on `main` for the next patch: the email viewer update-loop fix (RA3, #98).

### Shipped since 0.4.1 (7–12 Dec 2026)

| Area | What | Items |
| --- | --- | --- |
| Citations | Show where an AI answer came from, in every format: `citations` prop and controller, quote and character matching (approximate too, in a worker for large texts), regions on pages and pictures, Excel/ODS/CSV cell ranges and defined names, slides and shapes, emails and other formats, a Citations panel with keyboard and screen-reader support, adapters for Claude, OpenAI, Gemini, Azure Document Intelligence and Textract, W3C selectors | C0–C7 and their follow-ups |
| Text | `extractText()` in core and React: the text search sees, with page, sheet and slide offsets | C0 |
| Excel | Text overflow as in Excel (the title bug), tables with their styles, status bar and name box with Go To, insert/delete/hide rows and columns with every reference shifted | X1, X2, X6, XE1 (+ XE1C, XE1G, XE1H) |
| Word | Tracked changes: All Markup, Simple Markup, No Markup and Original, accept and reject; tall table rows split across pages; merged cells across page breaks | E4C, W1, W1B, W1C |
| New formats | RTF; Word, Excel and PowerPoint 97–2003 (.doc, .xls, .ppt), read into the DOCX/XLSX/PPTX models, view only | RTF, LEG0, WD97, XLS1, PPT1 |
| Performance | Base bundle 128 → 62 kB gzip (react imports single core modules), per-format bundle budgets, benchmark suite and page | PF1, PF5, SIZE, SIZE2, BENCH |
| Quality | CodeQL and SonarQube findings fixed, linear XML and HTML scans, update-loop guard, test coverage map, flaky tests fixed, Linux screenshot baselines from CI | SEC1–SEC3, RA2, RA3, TC1, T1–T7 |
| Site | Office 97–2003 page, playground redesign (sample gallery, tabs, mobile first), favicon, branded social images, structured data | #95–#97 |

### Now: stability (P1)

New features wait until these are done (see [`plan/`](../plan/README.md): `npm run plan -- next`):

- **Speed:** parse worker imports one parser per kind (PF2), Word asks for the RTF parser by kind (PF3), citations cache their indexed text (PF8), row and column changes within 200 ms on 100k-row sheets (XE1E).
- **Excel:** spilled text over comment markers and gridlines (X1B), exact measuring of rich text (X1C), table-level formats (X2B), status bar figures checked against Excel (X6H), inserted rows take their neighbours' formatting (XE1D), table and PivotTable deletes as Excel does them (XE1J, XE1K), renaming a table column updates structured references (XE1H-2).
- **Word:** a cut table cell draws only its piece on each page (W1F), the remaining tracked-changes cases (E4C3).
- **Tests:** Excel editing and data correctness (TC2, T1B), Word editing and save round trips (TC3), PDF forms and annotations (TC4), hostile and broken input (TC5), CI on the Version packages PR (T8).
- **Needs a person:** open the XE1H checklist files in Excel for Windows and Mac (XE1H-3).
- **Last:** the 1.0 release with a written deprecation policy (REL1), when you decide.

### Next: features (P2)

- **Excel viewing:** AutoFilter and sort state (X3), grouped rows and columns (X4), data validation, zoom, headers and right-to-left sheets (X5), fill/justify alignment and shrink-to-fit (X7).
- **Excel editing:** formatting bar (XE2), clipboard, Paste Special and fill handle (XE3), sort and filter editing (XE4), sheet tabs and freeze panes (XE5).
- **Word:** Suggesting mode (E4C2), add and reply to comments (E4D).
- **Office 97–2003:** password-protected files (LEG-ENC), .ppt headers, footers and WordArt (PPT2), .xls charts and pictures (XLS2), .xls conditional formats and validation (XLS3), .doc text boxes, shapes and PICT pictures (WD97-SHAPES, WD97-PICT).
- **Citations:** quotes with swapped words or reformatted numbers (C6B).
- **Docs site:** architecture page (DOC1), a roadmap page generated from the plan (DOC3).

### Held for later

| Group | Items |
| --- | --- |
| New document types | EPUB, XLSB, Apple iWork previews, fonts, Visio, XPS |
| Word | More field types (DATE, REF), content controls |
| Excel | "Show all comments" panel |
| Charts | Office 2016 types (waterfall, treemap, sunburst, histogram, box and whisker, funnel), trendlines, error bars |
| PowerPoint | Entrance and emphasis animations |
| OpenDocument | ODS charts and images, ODT tracked changes |
| RTF | Nested tables, drawing objects, comments, tracked changes, BMP and Mac PICT pictures, editing |
| Images | HEIC without an HEVC decoder; TIFF old-style JPEG and floating-point samples; EMF+ (GDI+) pictures |
| Email, archives, notebooks | RTF-only Outlook bodies, embedded .msg attachments; encrypted ZIP entries, 7z/RAR/TAR; LaTeX maths and widget outputs |
| PDF | Page operations: delete, rotate, reorder (E1c, when asked for) |

### History: the plan agreed on 7 Dec 2026

X1 + T1 (Excel title bug and its suite), then citations C0 → C1, then XE1 + X6, then the rest. All of it shipped in 0.5.0, together with C2–C7, X2, E4C (tracked changes view) and the legacy Office formats, which the user moved ahead on 11 Dec. Large-document work (Phase 3) and the benchmarks (Phase 4) are done except PF2–PF4 above.

The sections below are the original phase plan with its detail; where they disagree with this list, this list is current.

## Working backlog (one at a time, locally; push and optimise later)

This merges the pending per-format work (Phase 1), the everyday viewer features people use most
(Phase 2), and file types we don't open yet, into one order. The phase sections below keep the detail.

### A. Everyday viewer features we don't have yet

Based on what the most widely used viewers (Adobe Acrobat Reader, Google Drive preview, Microsoft's
online Office viewers, macOS Preview) put front and centre and bind to keyboard shortcuts.

| Feature | Today | Applies to |
| --- | --- | --- |
| Page / slide / sheet navigation: "3 of 12" box, previous/next, PgUp/PgDn/Home/End | Slide counter only | PDF, DOCX, PPTX, XLSX sheets |
| Fit width / fit page / actual size | Zoom only (DOCX/PPTX auto-fit) | PDF, DOCX, PPTX, images |
| Search (Ctrl+F) with highlights, match count, next/previous | ✅ Done | All text formats |
| Thumbnails sidebar | ✅ Done | PDF, DOCX, PPTX |
| Outline / table of contents panel | ✅ Done | PDF bookmarks, DOCX headings, PPTX titles, Markdown |
| Print | ✅ Done | All |
| Copy: consistent text selection; copy cell ranges | ✅ Done | All; XLSX/ODS ranges |
| Remember position (page, zoom) when reopening | ✅ Done (`rememberPosition`) | All |
| Keyboard and screen-reader access throughout | ✅ Done (axe-checked) | All |
| UI text in other languages, right-to-left UI | ✅ Done (`messages`, `locale`, `dir`) | All |

Already have: download, full screen, zoom, rotate, light/dark theme, presenter (PPTX), speaker notes.

### B. Pending features per document type

| Type | Pending |
| --- | --- |
| **XLSX** | ✅ Comments/notes, conditional formatting, `####` overflow, column/row resizing, shapes and text boxes on sheets. Still to do: shrink-to-fit, a "show all comments" panel |
| **DOCX** | ✅ Comments margin, multi-column sections, SmartArt (from saved drawing), EMF/WMF images. Still to do: tracked-changes view, more field types |
| **PPTX** | ✅ All 187 preset shapes, media playback, transitions, EMF/WMF images. Still to do: entrance animations |
| **PDF** | ✅ Outline panel. Still to do: form filling |
| **Images** | ✅ TIFF (own decoder, multi-page), ✅ HEIC via WebCodecs. Still to do: HEIC on browsers without HEVC, EXIF orientation check for JPEG |
| **Charts** | Office 2016 types (waterfall, treemap, sunburst, histogram, box and whisker, funnel), trendlines, error bars |

### C. File types we don't open yet

| Type | Today | Plan |
| --- | --- | --- |
| Password-protected DOCX/XLSX/PPTX | ✅ Done | Agile and Standard encryption; RC4 / extensible encryption and legacy .doc/.xls/.ppt passwords still to do |
| ODT / ODS / ODP | ✅ | Mapped OpenDocument XML onto our Word / Excel / PowerPoint models |
| RTF | ✅ Done | Own lexer and reader → Word model, drawn by the Word page layout. Still to do: nested tables, drawing objects, comments, editing |
| EPUB | Detected | Chapters in the sandboxed HTML view + table of contents |
| XLS, XLSB | Detected | Binary records → Excel model |
| DOC, PPT | Detected | Binary formats → Word / PowerPoint models (largest effort) |
| Email: EML, MSG | ✅ Done | Headers, sandboxed HTML body (remote images on request), inline images, attachments in a nested viewer. Still to do: RTF-only Outlook bodies, embedded .msg attachments |
| ZIP archives | ✅ Done | Folder tree; files open in a nested viewer. Still to do: encrypted entries, 7z/RAR/TAR |
| Jupyter notebooks (.ipynb) | ✅ Done | Cells, highlighted code, outputs (images, tables, tracebacks). Still to do: LaTeX math rendering, widget outputs |
| Apple Pages / Numbers / Keynote | Not detected | Show the preview image the file embeds |
| Fonts: TTF, OTF, WOFF, WOFF2 | Not detected | Glyph sheet and sample text |
| Visio (VSDX), XPS / OXPS | Not detected | Later; lower demand |

### Order

**Phase 1 (formats and per-format features) is paused here.** What it delivered: items 1–12 below.
New document types and the remaining per-format gaps are held for later (see "Held for later").

| # | Item | From | Size |
| --- | --- | --- | --- |
| 1 | ✅ Viewer controller + page/slide/sheet navigation + fit width/page/actual (foundation for 2, 4, 5 and the hooks API) | A | M |
| 2 | ✅ Search with highlights across all formats | A | L |
| 3 | ✅ XLSX comments, conditional formatting, `####`, column/row resizing | B | M |
| 4 | ✅ Thumbnails sidebar + outline panel | A | M |
| 6 | ✅ DOCX comments, columns, SmartArt | B | M |
| 7 | ✅ Password-protected Office files | C | M |
| 8 | ✅ Jupyter notebooks, ZIP listing, email (EML/MSG) | C | M |
| 9 | ✅ EMF/WMF images | B | L |
| 10 | ✅ TIFF decoder, HEIC | B | M |
| 11 | ✅ PPTX: all preset shapes, media playback, transitions; shapes and text boxes on XLSX sheets | B | M |
| 12 | ✅ OpenDocument (ODT/ODS/ODP) | C | L |

### Phase 2 on the document types we already open ✅

| # | Item | Size |
| --- | --- | --- |
| 2.1 | ✅ Copy and selection: text selects and copies cleanly in every renderer (no stray UI text, sensible line breaks); spreadsheet cell-range selection, copied as TSV and as an HTML table | M |
| 2.2 | ✅ Remember position: page / slide / sheet, zoom and scroll restored when the same document is reopened (opt-in, stored locally) | S |
| 2.3 | ✅ Accessibility: keyboard paths through every control, screen-reader labels and roles, focus order, axe checks in the visual test run | M |
| 2.4 | ✅ Translations and right-to-left UI: every UI string through a `messages` prop, RTL layout | S |
| 2.5 | ✅ Print (paginated formats print their pages; spreadsheets print the current sheet) | M |

Then: Phase 5 (public hooks API, brought forward so virtualization builds on the final controller), Phase 3 (virtualization), Phase 4 (benchmarks, optimisation, release).

### Held for later

| Group | Items |
| --- | --- |
| New document types | EPUB, Apple iWork previews, fonts; XLS, XLSB; DOC, PPT; Visio, XPS |
| Per-format gaps | Office 2016 chart types, trendlines, error bars; PPTX entrance animations; DOCX tracked changes and more field types; PDF form filling; ODS charts and images; HEIC without an HEVC decoder; legacy Office passwords (RC4) |

## Phase 0 — groundwork ✅ (done, except Linux baselines and CI's first run, which need a GitHub remote)

Everything after this relies on real documents and real browsers, so set these up before adding features.

| Item | Size | Done when |
| --- | --- | --- |
| **Real-file corpus**: 30–50 files saved by Word, Excel, PowerPoint (Windows + Mac), Google Docs, LibreOffice, Pages/Numbers/Keynote exports, plus public test suites with permissive licences. Store under `corpus/` (Git LFS or a download script). | M | Corpus documented with source and licence per file |
| **Visual regression tests**: Playwright renders each corpus file and compares screenshots against a reviewed baseline. | M | `npm run test:visual` in CI |
| **Cross-browser**: run the same tests in Chromium, Firefox and WebKit (Safari engine). | S | All three green |
| **CI**: GitHub Actions for typecheck, unit tests, visual tests, build, `npm audit`. | S | Required on pull requests |

## Phase 1 — missing features, one at a time

Ordered by how many documents each one affects.

### 1.1 Charts (shared by DOCX, XLSX, PPTX) — L ✅
Done: own ChartML parser and SVG renderer (bar/column clustered, stacked and 100%, line, area, pie, doughnut, scatter, radar, combo with secondary axis, data labels, legends, manual layout); 3D, stock, bubble and pie-of-pie drawn approximately; charts in PPTX, DOCX, XLSX sheets and chart sheets; XLSX sheet images. Remaining: Office 2016 chart types (waterfall, treemap, sunburst, histogram, box and whisker, funnel), trendlines, error bars.

Charts appear in all three Office formats and are the most visible gap.
- Parse ChartML (`c:chartSpace`): series, categories, cached values, axes, legend, titles, data labels, colours (reuse `drawingml/color`).
- Our own SVG chart renderer: column/bar (clustered, stacked, 100%), line, area, pie/doughnut, scatter, then combo charts.
- Unsupported chart types fall back to the chart's cached image if the file has one, otherwise a placeholder.
- Done when: each chart type matches PowerPoint/Excel screenshots in the corpus within visual-test tolerance.

### 1.2 Spreadsheet gaps — M
- Images, shapes and text boxes on sheets (`xl/drawings`, reusing the DrawingML code from PPTX).
- ✅ Comments and notes: corner marker plus a card on hover or click (threaded comments with replies). Still to do: a "show all comments" panel.
- ✅ Conditional formatting: highlight rules (with a small formula evaluator for expression rules), colour scales, data bars, icon sets, Excel 2010 extensions.
- ✅ `####` when a number doesn't fit its column (General numbers shorten first). Still to do: shrink-to-fit text.
- ✅ Resize columns and rows by dragging header edges; double-click to fit content.

### 1.3 Word gaps — M
- ✅ Multi-column sections: equal or custom widths, separator line, column breaks, balanced columns before a continuous section break.
- ✅ Comments in a right-hand margin, lined up with their marks; replies and resolved state from commentsExtended; hover a card to highlight its range.
- ✅ SmartArt drawn from the diagram's stored drawing, with the PowerPoint shape renderer.
- Optional "show tracked changes" mode (insertions underlined, deletions struck through).
- Remaining field types (DATE, REF with cached result), content controls (checkboxes).

### 1.4 EMF / WMF images — L ✅
Older Office files embed these vector formats; no browser draws them.
- ✅ Our own record interpreter → SVG: ~80 EMF and ~45 WMF record types (shapes, paths, arcs, pens incl. dashes and caps, solid / hatched / pattern brushes, text with per-character advances and update-current-position, Symbol-font maths, clipping, world transforms, gradient fills, DIB bitmaps as PNG, WMF embedded in EMF comments).
- ✅ Used by DOCX, XLSX and PPTX, and for standalone .emf / .wmf files.
- Still to do: EMF+ (GDI+) records for EMF+-only pictures; raster operations beyond copy (masks are skipped).

### 1.5 PowerPoint gaps — M
- Remaining preset shapes: generate them from the ECMA-376 preset shape definitions with the guide-formula engine we already have in `drawingml/geometry.ts`.
- Video and audio playback in slides (we already have the media bytes).
- Presenter: slide transitions (fade, push, wipe) and the common entrance animations, played in order on click.

### 1.6 Images — M
- ✅ TIFF: our own decoder (none/LZW/PackBits/Deflate/CCITT G3+G4/JPEG, tiles, planar, 1–16-bit, palette, CMYK, Lab, BigTIFF, orientation; multi-page with thumbnails). Still to do: old-style JPEG (compression 6), floating-point samples, verified colours for CMYK JPEG tiles.
- ✅ HEIC: our own HEIF container reader, decoded by the browser's WebCodecs HEVC decoder where it exists. Otherwise offer an **optional** plugin wrapping libheif. That plugin is LGPL and carries HEVC patent exposure, so it must never be in the default bundle.

### 1.7 Other formats — L (each M)
| Format | Approach |
| --- | --- |
| ODT / ODS / ODP | Parse OpenDocument XML into our existing DOCX / XLSX / PPTX models, so the renderers are reused |
| RTF | ✅ Own lexer and reader → DOCX model |
| EPUB | Unzip, render XHTML chapters in the sandboxed HTML renderer, table of contents from the nav document |
| XLS (BIFF8) | Read the CFB container (we already list its streams) → Workbook model |
| DOC, PPT (binary) | Largest effort; do after the rest, text-first then formatting |
| Password-protected Office | Ask for the password, decrypt with WebCrypto (ECMA-376 agile encryption), then render normally |
| XLSB | Binary records → Workbook model |

## Phase 2 — common features across all formats

These need one shared **viewer controller**: current page, zoom, search state, selection. That controller is also what the Phase 5 hooks expose (see the note at the end), so it gets built in this phase.

| Feature | Notes | Size |
| --- | --- | --- |
| **Search** | Each renderer provides a text index (PDF text layer, DOCX/PPTX runs, XLSX cell text, code/markdown text). Shared search box, match count, next/previous, highlights, scroll to match. | L |
| **Page / slide / sheet navigation** | "Page 3 of 12" input, previous/next, keyboard (PgUp/PgDn, Home/End). | S |
| **Thumbnails sidebar** | PDF pages, DOCX pages, PPTX slides; lazily rendered small canvases/scaled DOM. | M |
| **Outline** | PDF bookmarks, DOCX headings, PPTX slide titles, XLSX sheet list, Markdown headings. | M |
| **Print** | Print-only stylesheet; PDF prints its own pages; Office formats print our paginated output; spreadsheets print the selected sheet. | M |
| **Copy and selection** | Consistent text selection; copy cell ranges from spreadsheets as TSV. | S |
| **Fit modes** | Fit width / fit page / actual size alongside zoom. | S |
| **Accessibility** | Keyboard paths through every control, screen-reader labels, focus order, axe audit in CI. | M |
| **Internationalisation** | All UI strings through a `messages` prop; right-to-left layout support. | S |

## Phase 3 — virtualization (large documents) — in progress

Goal: opening a 1,000-page PDF, a 500-page Word file, a 300-slide deck or a 1,000,000-row CSV feels the same as opening a small one, and memory use stays flat.

| Format | Approach |
| --- | --- |
| PDF | ✅ Pages drawn only within ~1.5 screens of the view, distant ones release canvas and text layer; real page sizes and text read in a background pass; search over a text index (works for undrawn pages). ✅ Large PDFs from a URL are read in pieces with range requests (own pdf.js range transport reusing the detected head bytes; text read on first search). |
| DOCX | ✅ (first step) Off-screen pages skip layout and paint (`content-visibility`) while staying searchable. ✅ Documents of more than 30 pages draw only the pages near the view. ✅ Measured in slices of about 40 ms. Still to do: floats that reach past the page bottom. |
| PPTX | ✅ Off-screen slides skip layout and paint; decks over 30 slides draw only the slides within two screens of the view (thumbnails, printing and search work from the model). |
| XLSX / CSV | CSV ✅ windowed rows (blocks of 200, fixed column widths measured from a sample, search index over every row, up to 1M rows). XLSX ✅ row windowing (blocks of ~100 rows that never split merges, frozen rows always mounted, exact placeholder heights, scroll-to-row for keyboard / links / search, search index over cell text). ✅ Streaming sheetData reader: rows and cells are read straight from the XML text (no element tree) and cells carry no empty keys — a 100,000-row × 8-column workbook peaks at +163 MB while parsing instead of +736 MB, keeps 107 MB instead of 128 MB, parses in 0.7 s instead of 0.9 s, and the browser heap after opening is 188 MB instead of 521 MB. ✅ Parsed in the worker, one sheet at a time (a three-sheet, 100,000-row workbook shows its first sheet in 0.5 s instead of 0.94 s), cells packed into typed arrays (`CellStore`). ✅ Very wide sheets: columns are windowed as well (frozen columns always mounted, windows never split merges); a 3,000-column sheet mounts under 200 columns. |
| Text / code | ✅ Plain view windowed by blocks of 500 lines (line numbers, search index, full-text print). ✅ Large files (over 64 KB) highlighted in a worker, 500 lines at a time, carrying the grammar state from block to block; the worker holds only Shiki's core (166 KB) and gets the one grammar it needs from the page. |
| JSON | ✅ Parsed in the worker into a flat tree (typed arrays, keys and values packed in one string), rows windowed in blocks; raw view windowed too. |
| All | ✅ Large Office / OpenDocument / CSV files (≥ 512 KB) parse in one shared module worker, with a main-thread fallback. 100,000-row workbook, production build: longest main-thread freeze 0.79 s → 0.23 s (Chromium), 1.3–1.6 s → 0.4–0.5 s (Firefox), 0.93 s → 0.09 s (WebKit); cost ≈ 0.2–0.3 s more to first grid (copying the model back). ✅ Packed spreadsheet cells: copying a 100,000-row sheet back takes 28 ms instead of 148 ms. Still to do: the same for Word and PowerPoint models. |

## Phase 4 — optimisation, benchmarks, and npm release

### 4.1 Benchmark suite
- **Corpus by size**: small / medium / large / huge for each format (e.g. PDF 2, 50, 500, 2,000 pages; XLSX 100, 10k, 1M cells; DOCX 2, 50, 500 pages; PPTX 5, 50, 300 slides), including the real-file corpus from Phase 0.
- **What we measure**:
  - time to first content
  - time until fully interactive
  - parse time
  - render time
  - scroll smoothness (dropped frames)
  - peak memory
  - bundle size per format, including what's lazy-loaded
- **How**: Playwright drives Chromium with tracing and the performance APIs. Parsers are also benchmarked in Node with a small benchmark runner. Each benchmark runs several times; we report the median and the 95th percentile.
- **Comparisons**: pdf.js's own viewer, and the main open-source alternatives (docx-preview, SheetJS-based viewers, pptx renderers). Same files, same machine, results published with their versions.

### 4.2 Optimisation questions to answer with data, not guesses
- **React vs plain JS for hot paths**: the core is already plain JS. For the heaviest views (spreadsheet grid, slide shapes, PDF text layer), compare React rendering against direct DOM or canvas drawing, and keep whichever is measurably faster.
- **Workers**: time spent parsing on the main thread vs in a worker, including the cost of moving data across.
- **WebAssembly**: only where profiling shows a parser hot spot (e.g. ZIP inflate, XML scan) that JS can't fix.
- **Bundle size**: per-format budgets enforced in CI; check that unused formats are never downloaded.

### 4.3 Publish results and the library
- **Documentation site** (`apps/site`): live demo, API docs, guides, and a **Benchmarks** page generated from the benchmark output (tables plus charts, with machine and browser details).
- **npm release**:
  - versioning and changelogs with Changesets
  - publish from CI with npm provenance
  - packages `@anypreview/core`, `@anypreview/react`, plus optional format plugins
  - semantic versioning from 1.0 onwards
- **Repository hygiene**: CONTRIBUTING, code of conduct, issue templates, security policy, licence notices for bundled third-party code.

## Phase 5 — headless API: hooks and custom UI ✅

Done: `useDocViewer` controller (state, commands, keyboard), `DocumentSurface`, the stock toolbar / search
bar / sidebar as separate parts, `useDocumentSearch`, `useOutline`, `useThumbnails` + `<Thumbnail>`,
`useDocument`, `slots` on `<DocViewer>`, `onSearchResults` and `onLinkClick` events, imperative ref kept.
`<DocViewer>` is now composed from these, and the demo has a complete custom viewer written only with the
public hooks. Not done: per-format extras (`viewer.sheets`, `viewer.slides`, `viewer.notes`) and API stability
guarantees (with the 1.0 release).

The original proposal follows.

Users should be able to build their own toolbar, sidebar or full UI and still use every feature.

**Proposed shape** (to be finalised when the Phase 2 controller exists):

```tsx
// 1. Batteries included (today)
<DocViewer source={file} />

// 2. Headless: our document surface, your UI
const viewer = useDocViewer({ source: file });
<MyToolbar
  page={viewer.page} pageCount={viewer.pageCount} onNext={viewer.nextPage}
  zoom={viewer.zoom} onZoom={viewer.setZoom}
  onSearch={viewer.search} matches={viewer.search.results}
/>
<DocumentSurface viewer={viewer} />

// 3. Building blocks
const { detection, bytes, status } = useDocument(source);   // load + detect only
const results = useDocumentSearch(viewer, query);
const outline = useOutline(viewer);
const thumbs = useThumbnails(viewer, { width: 120 });
```

- **Controller state**: status, detection, page / pageCount, zoom / fit, rotation, search (query, results, active), selection, outline, sheet / slide index.
- **Commands**: `goTo`, `next` / `prev`, `setZoom`, `fit`, `rotate`, `search`, `print`, `download`, `enterFullscreen`, `present` (PPTX).
- **Events**: `onPageChange`, `onZoomChange`, `onSearchResults`, `onLinkClick` (let apps intercept links), `onError`.
- **Imperative ref** on `<DocViewer>` for non-hook users.
- **Slots**: replace toolbar, sidebar, loading and error views without going fully headless.
- **Format-specific extras** through the same controller (`viewer.sheets`, `viewer.slides`, `viewer.notes`).
- Done when: the demo site's own UI is rebuilt on the public hooks, which proves they're sufficient.

> **Sequencing note**: Phase 2 builds the controller that these hooks expose, so its API should be designed
> (not necessarily published) during Phase 2. Phase 5 then adds docs, stability guarantees and the
> remaining hooks.

## Current status (snapshot, 12 Dec 2026)

| Format | Status |
| --- | --- |
| PDF, images (HEIC needs a browser with HEVC), CSV/TSV, JSON, Markdown, HTML, code/text, audio/video, email, ZIP, notebooks | ✅ |
| XLSX | ✅ except AutoFilter/sort state, grouping, data validation, shrink-to-fit and an all-comments panel |
| DOCX | ✅ including tracked changes; Suggesting mode and adding comments not yet |
| PPTX | ✅ except entrance animations |
| ODT, ODS, ODP | ✅ (no ODS charts/images, no ODT tracked changes) |
| RTF | ✅ (no nested tables, drawing objects or comments) |
| DOC, XLS, PPT | ✅ view only (no password-protected files; .xls charts and pictures, .doc text boxes and shapes, .ppt WordArt not yet) |
| EPUB, XLSB | Detected only |
