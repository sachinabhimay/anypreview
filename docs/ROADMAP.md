# doc-preview roadmap

Where the project stands and what comes next, in the order agreed:
1. missing features → 2. common features → 3. virtualization → 4. optimisation, benchmarks and npm release →
5. headless API (hooks) for custom UIs.

Sizes are rough: **S** ≈ a day, **M** ≈ a few days, **L** ≈ a week or more.
Every item ships with sample files in the demo, parser tests, and a browser check.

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
- Comments and notes: corner marker plus a tooltip, and a "show all comments" panel.
- Conditional formatting: cell-value rules, top/bottom, colour scales, data bars, icon sets (the common subset).
- `####` when a number doesn't fit its column; shrink-to-fit text.

### 1.3 Word gaps — M
- Multi-column sections (CSS columns inside the page body, measured for pagination).
- Comments in a right-hand margin, anchored to their ranges.
- Optional "show tracked changes" mode (insertions underlined, deletions struck through).
- Remaining field types (DATE, REF with cached result), content controls (checkboxes).

### 1.4 EMF / WMF images — L
Older Office files embed these vector formats; no browser draws them.
- Our own record parser → SVG (lines, polygons, text, fills, bitmaps), covering the common record subset.
- Used by DOCX, XLSX and PPTX.

### 1.5 PowerPoint gaps — M
- Remaining preset shapes: generate them from the ECMA-376 preset shape definitions with the guide-formula engine we already have in `drawingml/geometry.ts`.
- Video and audio playback in slides (we already have the media bytes).
- Presenter: slide transitions (fade, push, wipe) and the common entrance animations, played in order on click.

### 1.6 Images — M
- TIFF: our own decoder (baseline TIFF with none/LZW/PackBits/Deflate compression; multi-page).
- HEIC: use the browser's WebCodecs HEVC decoder where it exists. Otherwise offer an **optional** plugin wrapping libheif. That plugin is LGPL and carries HEVC patent exposure, so it must never be in the default bundle.

### 1.7 Other formats — L (each M)
| Format | Approach |
| --- | --- |
| ODT / ODS / ODP | Parse OpenDocument XML into our existing DOCX / XLSX / PPTX models, so the renderers are reused |
| RTF | Own tokenizer → DOCX model |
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

## Phase 3 — virtualization (large documents)

Goal: opening a 1,000-page PDF, a 500-page Word file, a 300-slide deck or a 1,000,000-row CSV feels the same as opening a small one, and memory use stays flat.

| Format | Approach |
| --- | --- |
| PDF | Get every page size up front, render only visible pages (+1 either side), cache rendered pages and release distant ones, cancel off-screen renders; range requests and streaming for remote files. |
| DOCX | Paginate in a Web Worker (needs our own text measurement or a measured cache); render only visible pages. |
| PPTX | Render visible slides only; thumbnails as cheap scaled-down renders. |
| XLSX / CSV | Canvas-drawn grid, our own code, scrolling millions of cells; sheets parsed lazily on first open; streaming XML parse for huge sheets. |
| Text / code | Virtualized line list (or CodeMirror 6 read-only); highlighting in a worker. |
| JSON | Flattened, virtualized tree; parse in a worker. |
| All | Move parsing into Web Workers (core is already DOM-free); transfer buffers instead of copying. |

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
  - packages `@doc-preview/core`, `@doc-preview/react`, plus optional format plugins
  - semantic versioning from 1.0 onwards
- **Repository hygiene**: CONTRIBUTING, code of conduct, issue templates, security policy, licence notices for bundled third-party code.

## Phase 5 — headless API: hooks and custom UI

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

## Current status (snapshot)

| Format | Status |
| --- | --- |
| PDF, images (except HEIC/TIFF outside Safari), CSV/TSV, JSON, Markdown, HTML, code/text, audio/video | ✅ |
| XLSX | ✅ except comments, conditional formatting, shapes |
| DOCX | ✅ except columns, comments, SmartArt, EMF/WMF |
| PPTX | ✅ except animations, transitions, media playback, ~110 rarer shapes |
| DOC, XLS, PPT, ODT, ODS, ODP, RTF, EPUB, XLSB, encrypted Office | Detected only |
