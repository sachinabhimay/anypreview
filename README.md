# AnyPreview

[![npm](https://img.shields.io/npm/v/@anypreview/react)](https://www.npmjs.com/package/@anypreview/react)
[![CI](https://github.com/sachinabhimay/anypreview/actions/workflows/ci.yml/badge.svg)](https://github.com/sachinabhimay/anypreview/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

Open-source React library that previews documents entirely in the browser — no server, no uploads.

**[Docs](https://anypreview.pages.dev/docs) · [Playground](https://anypreview.pages.dev/playground)**

```bash
npm i @anypreview/react
```

```tsx
import { DocViewer } from '@anypreview/react';
import '@anypreview/react/styles.css';

<DocViewer source={file} />                        // File, Blob, ArrayBuffer, Uint8Array
<DocViewer source="https://example.com/a.pdf" />    // URL (CORS must allow it)
<DocViewer source={{ url, headers: { Authorization: token } }} />
```

## Packages

| Package | What it is |
| --- | --- |
| `@anypreview/core` | Framework-agnostic: file type detection, loading, text decoding, CSV parsing. Safe to run in a Web Worker. |
| `@anypreview/react` | `<DocViewer>` shell, toolbar and renderers. Each renderer is a separate lazy chunk. |
| `apps/site` | Documentation and playground (Next.js + Fumadocs + shadcn/ui), deployed as a static site. |
| `apps/demo` | Test harness and demo used by the browser tests. |

## Format support

| Format | Status | Engine |
| --- | --- | --- |
| PDF | ✅ | `pdfjs-dist` in a Web Worker, text layer, password prompt. Long files are virtualized: only pages within about a screen of the view are drawn and distant ones release their memory, while every page keeps its real size; search counts matches across all pages from a background text index and jumps to undrawn ones. Large PDFs from a URL (1 MB and up) are read in pieces with HTTP range requests, so they open without a full download |
| PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG | ✅ | Browser decoders (SVG via `<img>`, so scripts never run) |
| TIFF | ✅ | Own decoder in every browser: strips and tiles, none / LZW / Deflate / PackBits / CCITT G3 and G4 fax / JPEG, predictor, 1–16-bit, palette, CMYK, L\*a\*b\*, alpha, planar, BigTIFF, orientation; multi-page files show as pages with thumbnails |
| HEIC, HEIF | ✅ where HEVC exists | Safari natively; elsewhere our own HEIF container reader (grids, rotation, mirroring) feeds the tiles to the browser's HEVC decoder (WebCodecs: Chrome and Edge on systems with HEVC support). Otherwise a clear message |
| EMF, WMF | ✅ | Own metafile interpreter → SVG (shapes, paths, pens and brushes incl. hatches and patterns, text with per-character spacing, Symbol-font maths, clipping, world transforms, gradients, bitmaps as PNG, WMF embedded in EMF). Also used for EMF/WMF pictures inside Word, Excel and PowerPoint. Not yet: EMF+-only (GDI+) pictures |
| CSV, TSV | ✅ | Own RFC 4180 parser with delimiter detection. Up to a million rows: above 1,000 the table is windowed (rows mount near the view, fixed column widths, header stays put) and search covers every row |
| JSON | ✅ | Own collapsible tree view |
| Markdown | ✅ | `markdown-it` (raw HTML off) + DOMPurify + own task-list plugin |
| Code, text, XML | ✅ | Shiki with the JavaScript regex engine, grammars loaded on demand. Long plain files (logs, dumps) are windowed by blocks of lines, with line numbers, search and printing over the whole file |
| HTML | ✅ | Sandboxed `<iframe srcdoc>` (opaque origin), CSP blocks network; scripts opt-in |
| Audio, video | ✅ | Native `<audio>` / `<video>` |
| XLSX, XLSM, XLTX | ✅ | Own parser (XML, styles, theme colours, number formats) and grid: sheet tabs, formula bar, merges, frozen panes, borders, fills, rich text, links. Charts and images on sheets, chart sheets. Notes and threaded comments (corner marker, card on hover or click). Conditional formatting: highlight rules (cell value, text, blanks, errors, duplicates, top/bottom, above average, dates, formulas through a small built-in evaluator), colour scales, data bars (including negatives and the Excel 2010 style) and all icon sets. Numbers too wide for their column shorten or show `####`, as in Excel. Drag a column or row edge to resize it, double-click to fit its content. Shapes and text boxes on sheets. Large sheets (over 2,000 rows) are windowed: rows mount near the view in blocks that never split a merge, frozen rows stay put, and keyboard, search and copy cover the whole sheet. Ctrl+Arrow jumps to the edge of the data, as in Excel. Select ranges by dragging, Shift+click, row / column headers or the keyboard (arrows, Shift+arrows, Ctrl/Cmd+A); copy pastes into Excel and Google Sheets as cells (TSV plus an HTML table with basic formatting) |
| DOCX, DOCM, DOTX | ✅ | Own parser and page layout: styles, theme fonts and colours, lists, tables (style bands, merges, borders, repeated header rows), images and text wrap, text boxes, links, bookmarks, custom tab stops with leaders, headers and footers with page numbers, footnotes at the bottom of their page, paragraphs split across pages with widow/orphan control and keep-with-next, sections with their own page size, multi-column sections (column breaks, balanced columns), charts, SmartArt (from the stored drawing), review comments in a margin beside each page with replies and resolved state, EMF/WMF pictures, tracked changes in Word's All Markup, Simple Markup, No Markup and Original views. Not yet: Suggesting mode |
| PPTX, PPTM, PPSX, POTX | ✅ | Own parser and renderer: master → layout → slide inheritance, theme colours / fonts / style references, ~70 preset shapes and custom geometry, gradients, shadows, arrowheads, pictures with crop, tables with table styles, groups, SmartArt (from its saved drawing), bullets and numbering, links, speaker notes, hidden slides, full-screen presenter with slide transitions, embedded audio/video playback, all 187 preset shapes, charts, EMF/WMF pictures. Not yet: entrance animations |
| Jupyter notebooks (.ipynb) | ✅ | Own nbformat 3/4 reader: Markdown cells (with attachments), highlighted code with In/Out prompts, saved outputs (sanitised HTML tables, PNG/JPEG/SVG plots, text, ANSI-coloured tracebacks), outline from headings. Nothing is executed |
| ZIP | ✅ | Own central-directory reader (ZIP64, UTF-8 names): folder tree, and any file inside opens in a nested viewer with all its features. Entries are inflated on demand, never past their declared size |
| Email: EML, MSG | ✅ | Own MIME parser (multipart, base64, quoted-printable, RFC 2047 / 2231 headers and names, charsets) and Outlook reader (MS-OXMSG over our CFB reader, code pages, internet headers). HTML body in a sandboxed, sanitised frame with remote images blocked until asked; inline `cid:` images; attachments preview in a nested viewer |
| OpenDocument: ODT, ODS, ODP | ✅ | Own parsers map ODF onto the Word / Excel / PowerPoint models, so the same renderers draw them. ODT: page styles, headers and footers, paragraph and text styles, lists with ODF numbering, tables, images, text boxes, links, notes, page fields, annotations as comments. ODS: sheets, column widths, styles, merges, typed values with LibreOffice's formatted text, huge repeated rows trimmed. ODP: master pages, backgrounds, text boxes, lists, images, tables, LibreOffice custom shapes (enhanced geometry formulas), lines and connectors, groups, notes, transitions. Not yet: ODS charts and images, ODT tracked changes |
| RTF | ✅ | Own parser maps RTF onto the Word model, so the Word page layout draws it: font and colour tables, character and paragraph formatting, tabs, borders, lists (`\ls` list tables and Word 6 `\pn`), tables with merged cells, PNG / JPEG / EMF / WMF pictures, hyperlink and page fields, bookmarks, footnotes, headers and footers, sections, Unicode and code-page text (double-byte included); unknown `{\*…}` destinations skipped. Not yet: nested tables, drawing objects, comments |
| DOC, XLS, PPT (Office 97–2003) | ✅ | Own parsers, written from Microsoft's open specifications, read the binary files into the Word, Excel and PowerPoint models, so the same renderers draw them (viewing only). DOC: text through the piece table, styles and direct formatting, sections, tables (merges, nested), lists, headers and footers, footnotes, endnotes, comments, links, pictures. XLS: sheets read on first view, shared strings, fonts, number formats, cell formats and the palette, formulas with saved results, merges, frozen panes, defined names, links, notes. PPT: masters, text runs, OfficeArt shapes as preset geometry, freeforms, pictures, tables, hidden slides, notes. Password-protected files and Word 6/95, Excel 5/95 and PowerPoint 95 say why they can't be shown. Not yet: .doc text boxes, .xls charts and pictures, .ppt headers and footers and WordArt |
| EPUB | 🔜 detected | Later phases |

### Editing (experimental)

Opt-in with `edit`; nothing changes for viewers without it. Design, decisions and plan in [docs/editing/](docs/editing/README.md).

| Format | Status | How |
| --- | --- | --- |
| PDF annotations | ✅ | pdf.js's editors (highlight, free text, ink, images) in our page renderer; one undo history with form changes; saved with `saveDocument()` as an incremental update |
| PDF forms | ✅ | AcroForm fields fillable in every mode; each change one undo step |
| CSV, TSV | ✅ | Spreadsheet-style grid (Excel's typing and edit modes, ranges, clipboard, rows and columns); untouched rows and line breaks written back byte for byte, in the file's delimiter, quoting, encoding and BOM |
| PDF signatures | 🔜 | Draw / type / upload dialog |
| XLSX values and formulas | ✅ | Excel's typing and edit modes, formula bar, totals recomputed in the view; saved by patching only the edited cells (inline strings, `fullCalcOnLoad`, calc chain dropped) |
| DOCX text | ✅ | Paragraphs of plain runs edit in place, each run keeping its formatting; split, join, bold, italic, underline; saved by rewriting only the edited paragraphs in document.xml |
| XLSX rows and columns | ✅ | Insert, delete, hide and unhide from the header menu or keyboard; every reference (formulas, names, merges, conditional formats, validation, tables, charts, pivots, comments) moves as in Excel, and deleted cells become `#REF!` |
| DOCX tracked changes | ✅ | Accept or reject one change or all of them (undoable); saving rewrites only what holds them |
| DOCX paragraphs, formatting, comments; XLSX formatting | 🔜 | See the plan |

Shared: Viewing/Editing modes, undo/redo, save status and Retry banner, `onSave`, autosave with back-off, `confirmLeave`, drafts through a pluggable `DraftStore` (memory or IndexedDB).

## Detection

`detect()` identifies a file from its bytes, strongest signal first: caller override → magic bytes → container
structure → specific MIME type → extension → content heuristics.

- **ZIP** files: reads only `[Content_Types].xml` / `mimetype` to tell DOCX, XLSX, PPTX (and macro variants), ODF and EPUB apart.
- **CFB** files: reads the compound-file directory to tell DOC, XLS and PPT apart, and to spot password-protected Office files.

**Password-protected Word, Excel and PowerPoint files** open in the browser: the viewer asks for the password (or uses the `password` prop), decrypts with our own MS-OFFCRYPTO code (Agile encryption from Office 2010 on, Standard encryption from Office 2007; AES through Web Crypto, which needs HTTPS or localhost) and then shows the file as usual. Files Excel "encrypted" without a user password open straight away. The download button always returns the original protected file.
- **Text**: WHATWG binary sniffing, BOM / UTF-16 / UTF-8 detection, then HTML, XML, SVG, JSON, CSV/TSV, Markdown and shebang checks.

## Dependency policy

Open source (MIT), and we only depend on actively maintained libraries, pinned to current releases:
`pdfjs-dist`, `fflate`, `dompurify`, `markdown-it`, `shiki`. Detection, CSV parsing, the JSON tree, the viewer
shell and (next) the Office renderers are our own code. Unmaintained or restrictively-licensed libraries
(AGPL, non-commercial) are not used.

## Viewer props

| Prop | Description |
| --- | --- |
| `source` | URL, `{ url, headers, credentials }`, File, Blob, ArrayBuffer or Uint8Array. Keep it stable between renders. |
| `fileName`, `mimeType` | Hints for detection when the source has none. |
| `type` | Force a document kind and skip detection. |
| `theme` | `'auto'` (default), `'light'` or `'dark'`. Override any `--dp-*` CSS variable on `.dp-root`. |
| `pdf.assetsUrl` | Where pdf.js `cmaps/`, `standard_fonts/`, `wasm/`, `iccs/` are served (copy them from `pdfjs-dist`). |
| `workers` | Parse large Office, OpenDocument and CSV files (512 KB and up) in a Web Worker, so the page stays responsive while they load. Default `true`; falls back to the main thread by itself if the worker cannot start (e.g. a strict CSP). |
| `createParseWorker` | Supply the parse worker yourself (custom bundlers, CSP setups), like `pdf.createWorker`. |
| `pdf.createWorker` | Supply your own pdf.js worker. |
| `pdf.rangeRequests`, `pdf.rangeMinBytes` | Read large PDFs from a URL in pieces with HTTP range requests (default on, for files of 1 MB and up). Needs range support and, cross-origin, `Content-Range` exposed through CORS; otherwise the file downloads in full. |
| `html.allowScripts`, `html.allowExternalResources` | Loosen the HTML sandbox. Both off by default. |
| `renderers` | Replace or extend the built-in renderers (`defaultRenderers` is exported). |
| `maxBytes` | Refuse larger files. |
| `defaultZoom` | `'auto'` (default), `'fit-width'`, `'fit-page'`, `'actual'`, or a number (1 = 100%). |
| `defaultSidebar` | Open the side panel on load: `true` / `'pages'` for thumbnails, `'outline'` for the outline. Closed by default; the toolbar button toggles it. |
| `rememberPosition` | Reopen documents where the reader left off: page, position on the page, zoom and rotation (spreadsheets: the sheet; pageless documents: the scroll position). `true` keeps up to 50 documents in `localStorage`, keyed by a fingerprint of the file's bytes (so a renamed copy matches). Pass `{ key, storage, limit }` to use your own document id, a different store (anything with `getItem` / `setItem`), or limit. Off by default. |
| `messages` | Translate or reword the viewer's own text: labels, tooltips, messages and screen-reader announcements. Pass any subset of the `Messages` keys; the rest stay English. Messages with values are functions, so plurals and word order are up to the translation. |
| `locale` | BCP 47 locale for the UI's numbers, sizes and dates (e.g. `"de"`, `"ar-EG"`). Right-to-left languages also switch the UI to right-to-left. |
| `dir` | `'ltr'` or `'rtl'` for the UI, overriding the locale. Documents always keep their own direction. |
| `slots` | Replace parts of the stock UI: `{ toolbar, searchBar, sidebar, loading, error }`, each `(viewer) => ReactNode` (return `null` to drop it). |
| `onSearchResults` | `(count, current, query)` after each search. |
| `onLinkClick` | `(href, event)` when a link to outside the document is clicked; `event.preventDefault()` to handle it yourself. Not reported for links inside sandboxed HTML pages and email bodies. |
| `password` | Password for protected PDFs and Office files, tried before asking. |
| `onLoad`, `onError` | Callbacks with the detection result or the error. |
| `onPageChange`, `onZoomChange` | Page / slide / sheet in view, and zoom changes. |
| `ref` | `DocViewerHandle`: `goTo`, `next`, `prev`, `setZoom`, `zoomIn`, `zoomOut`, `rotate`, `download`, `print()`, `search(query, { matchCase, wholeWord })` (returns the match count), `findNext`, `findPrev`, `clearSearch`, `toggleSidebar(open?, tab?)`, `goToOutline(item)`, `getState` (includes `outline`). |

Side panel: page thumbnails for PDF, Word and PowerPoint, and an outline from PDF bookmarks, Word headings, slide titles and Markdown headings. Thumbnails draw as they scroll into view; the outline shows each entry's page and highlights the one in view. Renderers you add can supply both through `onInfo({ outline, thumbnails })` (`domOutline` and `domThumbnails` help with DOM pages).

Keyboard: Ctrl/Cmd+F opens search (Enter / Shift+Enter or F3 move between matches, Esc closes), PgUp/PgDn/Home/End move between pages, Ctrl+0 resets zoom. Search works in every text format (PDF text layer, DOCX, PPTX, XLSX, Markdown, code, CSV, JSON); matches are painted with the CSS Custom Highlight API (`::highlight(dp-search)` and `::highlight(dp-search-current)`).

### Office fonts (optional)

Word and Excel files use fonts like Calibri and Cambria that most non-Windows machines lack, which changes
line breaks. For Word-accurate layout, install the metric-compatible open fonts and import them once:

```bash
npm i @fontsource/carlito @fontsource/caladea @fontsource/arimo @fontsource/tinos @fontsource/cousine
```

```ts
import '@anypreview/react/office-fonts';
```

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/RELEASING.md](docs/RELEASING.md).

```bash
npm install
```

```bash
npm run dev        # demo at http://localhost:5173 (regenerates sample files first)
```

```bash
npm test           # core unit tests + detection against real sample files
```

```bash
npm run typecheck && npm run build
```

Visual regression tests render the real-file corpus and the demo samples in Chromium, Firefox and WebKit:

```bash
npm run corpus:fetch                 # once: download the test corpus (see corpus/README.md)
```

```bash
npx playwright install               # once: download the test browsers
```

```bash
npm run test:visual                  # compare against baselines (test:visual:update to accept changes)
```

Screenshot baselines are stored per OS. The Linux ones are committed and are what CI compares against;
local macOS baselines are created on first run and kept out of git.

While working, run the browser tests natively (fast). Before pushing, run the tests that cover your
change in the same Linux container CI uses: only that compares against CI's Linux screenshots. It needs
Docker; the first run installs Linux dependencies into Docker volumes, so your own `node_modules` stay
untouched.

Each Docker run works on its own snapshot of the working tree (uncommitted changes included), so you can
keep editing, build the site or start other runs, for other features, at the same time. Only new Linux
baselines (update mode) and, when tests fail, their traces and screenshots (`test-results/docker/<run>/`)
come back.

```bash
npm run test:docker                  # visual tests, all browsers (add -- --project=chromium for one)
```

```bash
npm run test:docker -- tests/visual/worker.spec.ts --project=webkit   # just the specs a change touches
```

```bash
npm run test:docker:update           # accept rendering changes: rewrite the Linux baselines
```

Without Docker, the **Update screenshots** workflow rewrites a branch's Linux baselines in CI and commits
them (see [CONTRIBUTING.md](CONTRIBUTING.md#updating-the-linux-screenshot-baselines)).

```bash
npm run test:docker:site             # build the docs site and run its smoke tests
```

```bash
scripts/docker-test.sh clean         # remove dependency volumes left by older package-lock.json files
```

Sample files are generated by `apps/demo/scripts/make-samples.mjs`. On macOS it also uses `sips` and `textutil`
to produce JPEG/GIF/TIFF/HEIC/AVIF/BMP and DOCX/DOC/ODT/RTF samples.

## Build your own UI (headless API)

Everything `<DocViewer>` does is available as a controller, so an app can bring its own toolbar, search, sidebar or whole layout:

```tsx
import { DocumentSurface, Thumbnail, useDocViewer, useDocumentSearch, useOutline } from '@anypreview/react';

function MyViewer({ file }: { file: File }) {
  const viewer = useDocViewer({ source: file, rememberPosition: true });
  const [query, setQuery] = useState('');
  const results = useDocumentSearch(viewer, query);
  const outline = useOutline(viewer);

  return (
    <div className="my-viewer">
      <header>
        <button onClick={viewer.prev}>Back</button>
        {viewer.page} / {viewer.pageCount}
        <button onClick={viewer.next}>Next</button>
        <button onClick={viewer.zoomIn}>{Math.round(viewer.scale * 100)}%</button>
        <input value={query} onChange={(e) => setQuery(e.target.value)} /> {results.count} found
        {viewer.can.print && <button onClick={viewer.print}>Print</button>}
      </header>
      <aside>{outline.map((item) => <button onClick={() => viewer.goToOutline(item)}>{item.title}</button>)}</aside>
      <DocumentSurface viewer={viewer} />
    </div>
  );
}
```

| Piece | What it is |
| --- | --- |
| `useDocViewer(options)` | The controller. Takes the same options as `<DocViewer>` (minus layout). Returns state (`status`, `progress`, `detection`, `fileName`, `page`, `pageCount`, `pageKind`, `zoom`, `scale`, `rotation`, `can.{zoom,fit,rotate,search,print,download,sidebar}`, `outline`, `thumbnails`, `search`, `sidebar`, `printing`, `theme`, `i18n`) and commands (`goTo`, `next`, `prev`, `setZoom`, `zoomIn`, `zoomOut`, `rotate`, `download`, `print`, `toggleFullscreen`, `find`, `findNext`, `findPrev`, `setSearchOpen`, `clearSearch`, `toggleSidebar`, `setSidebarTab`, `goToOutline`, `onKeyDown`). |
| `<DocumentSurface viewer>` | Just the document, with its keyboard shortcuts, theme and language. Render it alongside the hook. |
| `<DocViewerToolbar>`, `<DocViewerSearchBar>`, `<DocViewerSidebar>` | The stock parts, for mixing with your own (all take `viewer`). |
| `useDocumentSearch(viewer, query, options?)` | Search from your own input: `{ count, current, next, prev, clear }`. |
| `useOutline(viewer)`, `useThumbnails(viewer)`, `<Thumbnail viewer index width>` | The outline, and page previews drawn as they scroll into view. |
| `useDocument(source, options?)` | Load and detect only (`loading` with progress → `ready` with bytes and detection, or `error`). |

`<DocViewer>` itself is built from these pieces. The demo's "Viewer UI → Custom" option is a complete viewer written only with the public hooks ([apps/demo/src/CustomViewer.tsx](apps/demo/src/CustomViewer.tsx)).

## Printing

The toolbar's print button, Ctrl/Cmd+P while the viewer has focus, or `ref.current.print()` print the document, never the host page or the viewer's controls. The printable copy goes into a hidden frame, so the host page needs no print styles.

| Format | On paper |
| --- | --- |
| PDF | Every page re-rendered for print (about 190 dpi, form fields included) at its own size |
| Word, ODT | One sheet per laid-out page at each section's paper size (landscape sections stay landscape); headers, footers, footnotes; review highlights left out |
| PowerPoint, ODP | One sheet per slide at slide size; hidden slides skipped, as in PowerPoint |
| Excel, ODS, CSV | The sheet on screen: used range plus charts and pictures, no headings, gridlines or selection, scaled to the page width (and to one page when it nearly fits) |
| TIFF | Each page at its scanned size where the file states a resolution |
| Images | One picture fitted to the paper |
| HTML, email | The page / message as a document in a script-free sandbox; email starts with its header fields and keeps remote images blocked unless the reader loaded them |
| Text, code, Markdown, JSON, notebooks | The content, wrapped and paginated by the browser |

## Translations and right-to-left

Every piece of the viewer's own text goes through one typed catalogue (`Messages`, English by default):

```tsx
import { DocViewer, type Messages } from '@anypreview/react';

const de: Partial<Messages> = {
  zoomIn: 'Vergrößern',
  zoomOut: 'Verkleinern',
  pageOf: (count) => `von ${count}`,
  commentCount: (n) => (n === 1 ? '1 Kommentar' : `${n} Kommentare`),
};

<DocViewer source={file} messages={de} locale="de" />;
```

- `locale` formats numbers, sizes and dates; Arabic, Hebrew, Persian, Urdu and other right-to-left locales mirror the UI (toolbar, side panel, sub-bars, arrows). Documents keep their own direction.
- Files opened inside a ZIP or an email use the outer viewer's language.
- `pseudoMessages()` and `pseudoMessages({ rtl: true })` produce pseudo-translations for testing your integration; the demo's "Viewer language" menu uses them. The browser tests check that every UI string in every demo sample goes through the catalogue.
- Not translated: the document's own content, and technical details in error messages from the parsers (shown under a translated headline).

## Accessibility

- The viewer is a labelled region; the document area is a keyboard tab stop that scrolls with the arrow keys.
- Every control has a name. The toolbar follows the WAI-ARIA toolbar pattern (arrow keys between controls), and tab lists (sheets, side panel, view switches) follow the tabs pattern.
- Page jumps from the keyboard, buttons or page box are announced to screen readers; ordinary scrolling is not.
- Spreadsheets are an ARIA grid: the active cell and selected range are exposed (`aria-activedescendant`, `aria-selected`), and a cell's comment opens when the keyboard lands on it.
- Word pages are labelled "Page 3 of 12"; diagrams are labelled groups whose text stays readable.
- UI colours, including code highlighting, meet WCAG AA contrast in light and dark themes.
- Every demo sample is checked with axe-core in the browser tests. A document's own content (its colours, its tables) is shown as authored.

## Roadmap

1. **Viewing ✅:** dozens of file types, including Office 97–2003 (.doc, .xls, .ppt) and RTF, with copy, search, print, remember position, accessibility, translations and right-to-left UI.
2. **Headless hooks API ✅:** `useDocViewer` and building blocks for custom toolbars, sidebars or whole UIs.
3. **Large documents and benchmarks ✅:** virtualized PDF, Word, slides and grids, range requests, per-format bundle budgets.
4. **AI citations and text extraction ✅ (0.5.0):** highlight where an answer came from, in every format.
5. **Editing (experimental):** PDF annotations and forms, CSV, Excel values, formulas, rows and columns, Word text and tracked changes.
6. **Now: stability**, then the **1.0 release**. **Next:** Excel filters, grouping and formatting, Word Suggesting mode and comments, password-protected legacy files.

See [docs/ROADMAP.md](docs/ROADMAP.md) for detail.
