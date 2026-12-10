# Test coverage map

What each format and viewer feature should do, the tests that check it, and the gaps. The gaps are
grouped into plan items (TC2–TC11) that area sessions can pick up and write tests for.

**Status:** ✅ covered · ◐ partly covered (what is missing is said) · ❌ not covered.

Links name a test as `file › words from its title`. Playwright tests are in `tests/visual` and run in
Chromium, Firefox and WebKit; unit tests (Vitest) are in `packages/core/test` and `packages/react/test`.

## Re-checking this map

```bash
node scripts/coverage-map.mjs                  # tests per format × feature (keyword tags), tests per file
node scripts/coverage-map.mjs --grep "rotate"  # find the tests for a scenario
node scripts/coverage-map.mjs --format pdf --feature search
node scripts/coverage-map.mjs --check          # every test link in this file names a real test
```

The script lists titles with `playwright test --list` and `vitest list`; it runs nothing. Its format
and feature tags come from keywords in file names and titles, so they find tests but are rough;
this document is the reviewed map. Run `--check` after renaming tests.

Code coverage (section at the end):

```bash
npm run test:coverage                            # unit tests, V8, per package, into coverage/
rm -rf coverage/e2e && PW_COVERAGE=1 npx playwright test --project=chromium --workers=3
node scripts/e2e-coverage.mjs --below 50         # library modules the Playwright suite barely runs
```

## Size of the suites (10 Dec 2026)

| suite | tests |
|---|---|
| Playwright, per browser | 770 (212 corpus and sample renders, 96 axe runs, 87 Excel overflow cases) |
| `packages/core` unit | 1,087 run (432 titles; the corpus and table-driven ones expand) |
| `packages/react` unit | 225 run |

Every Playwright test now goes through the console guard (below): an uncaught page error or a React
error or warning fails the test.

---

## Viewer features (all formats)

### Open, detect, load

| scenario | tests | status |
|---|---|---|
| Every demo sample opens without the error panel and matches its first-screen baseline | [corpus.spec.ts › sample ·](../../tests/visual/corpus.spec.ts) | ✅ |
| Real-world corpus files (POI, pdf.js, LibreOffice, Pillow) open | [corpus.spec.ts › feature ·](../../tests/visual/corpus.spec.ts), [corpus.spec.ts › realworld ·](../../tests/visual/corpus.spec.ts), `packages/core/test/corpus.test.ts` | ✅ |
| Detection by magic bytes, ZIP and CFB containers, text content, overrides | [detect.test.ts › magic bytes](../../packages/core/test/detect.test.ts), [detect.test.ts › ZIP containers](../../packages/core/test/detect.test.ts), [detect.test.ts › text content](../../packages/core/test/detect.test.ts) | ✅ |
| A wrong extension: the bytes win | [detect.test.ts › ignores a wrong extension](../../packages/core/test/detect.test.ts) | ◐ unit only; no e2e (TC5) |
| Sources: URL with range requests, `File`/`Blob`, `ArrayBuffer` | [remote.spec.ts › a large PDF from a URL](../../tests/visual/remote.spec.ts), [load.test.ts › loadSource with ranges](../../packages/core/test/load.test.ts) | ◐ Blob and ArrayBuffer only through the harness; changing the `file` prop while one is loading is untested (TC9) |
| Parsing in a worker, and the fallback without one | [worker.spec.ts › parsed in the worker](../../tests/visual/worker.spec.ts), [worker.spec.ts › workers off, or a worker that cannot load](../../tests/visual/worker.spec.ts) | ✅ |
| Loading progress and the spinner are announced | — | ❌ (TC11) |

### Corrupt, empty, hostile and password-protected files

| scenario | tests | status |
|---|---|---|
| Fuzzed files never throw an uncaught error | [corpus.spec.ts › robustness ·](../../tests/visual/corpus.spec.ts), `corpus.test.ts` (robustness tier) | ✅ |
| Zip bombs are refused and reported | [security.test.ts › zip bombs](../../packages/core/test/security.test.ts) | ◐ unit only; what the viewer shows is untested (TC5) |
| `javascript:` and disguised links are dropped in every format | [security.test.ts › hyperlinks in documents](../../packages/core/test/security.test.ts), [security.test.ts › safeHref](../../packages/core/test/security.test.ts) | ◐ unit only; no e2e click (TC5) |
| Corrupt stored position data is ignored | [position.spec.ts › corrupt or hostile stored data](../../tests/visual/position.spec.ts) | ✅ |
| Invalid JSON shows the error and the text | [json.spec.ts › invalid JSON shows the error](../../tests/visual/json.spec.ts) | ✅ |
| Empty (0-byte) file of each type: a clear message, no crash | — | ❌ (TC5) |
| Truncated DOCX, XLSX, PPTX, PDF, ZIP: the error panel with a useful message | robustness tier covers PPTX, EMF/WMF, TIFF only | ◐ (TC5) |
| Encrypted Office file: detected; refused with a wrong password, opens with the right one | [detect.test.ts › detects password-protected OOXML](../../packages/core/test/detect.test.ts), `corpus.test.ts` (6 encrypted files), [corpus.spec.ts › feature ·](../../tests/visual/corpus.spec.ts) (opened via `?password=`) | ◐ the password **form** is untested: prompt shown, wrong password message, retry, cancel; encrypted PDFs untested (TC5) |
| Markdown, notebook and email HTML are sanitised (scripts, event handlers, `javascript:` links) | — | ❌ e2e (TC5) |
| Email remote images stay blocked unless allowed | [print.spec.ts › Email prints its header fields and body, with remote images still blocked](../../tests/visual/print.spec.ts) | ◐ only in print (TC5) |
| HTML pages: sandbox without scripts by default; `allowScripts` gives an opaque origin | [citations-formats.spec.ts › without scripts](../../tests/visual/citations-formats.spec.ts), [citations-formats.spec.ts › with scripts](../../tests/visual/citations-formats.spec.ts), [print.spec.ts › HTML pages print in a sandbox](../../tests/visual/print.spec.ts) | ✅ |
| Unsupported files show the friendly message (HEIC in Chromium/Firefox, XLSB) | [corpus.spec.ts › sample · samples/iphone.heic](../../tests/visual/corpus.spec.ts) | ◐ XLSB and unknown binary untested in e2e (TC5) |

### Navigate and remember position

| scenario | tests | status |
|---|---|---|
| Page jumps announced; Tab reaches toolbar and document | [a11y.spec.ts › page jumps are announced](../../tests/visual/a11y.spec.ts), [a11y.spec.ts › Tab reaches the toolbar](../../tests/visual/a11y.spec.ts) | ✅ |
| Outline lists chapters and goes there; thumbnails for pages not drawn | [longdoc.spec.ts › the outline lists every chapter](../../tests/visual/longdoc.spec.ts), [longdoc.spec.ts › thumbnails are drawn](../../tests/visual/longdoc.spec.ts), [longdeck.spec.ts › thumbnails are drawn](../../tests/visual/longdeck.spec.ts) | ◐ PDF outline (bookmarks) and PDF thumbnails only through the headless test (TC6) |
| Internal links and bookmarks | [longdoc.spec.ts › a link to a bookmark](../../tests/visual/longdoc.spec.ts), [headless.spec.ts › links inside PDFs are clickable](../../tests/visual/headless.spec.ts) | ✅ |
| Toolbar page box: type a number, prev/next buttons, first/last page keys | — | ❌ (TC6) |
| Position comes back: PDF (page, offset, zoom), Markdown scroll, the spreadsheet's sheet | [position.spec.ts › PDF: page, position](../../tests/visual/position.spec.ts), [position.spec.ts › Markdown](../../tests/visual/position.spec.ts), [position.spec.ts › Spreadsheet](../../tests/visual/position.spec.ts), [position.test.ts › remembered positions](../../packages/react/test/position.test.ts) | ◐ Word, slides, rotation and code files untested (TC6) |
| Nothing restored when remembering is off | [position.spec.ts › nothing is restored](../../tests/visual/position.spec.ts) | ✅ |

### Search

| scenario | tests | status |
|---|---|---|
| Finds text on pages, slides, rows not drawn (PDF, Word, PPTX, CSV, XLSX, JSON, code, log) | [large.spec.ts › search counts matches](../../tests/visual/large.spec.ts), [longdoc.spec.ts › search counts every page](../../tests/visual/longdoc.spec.ts), [longdeck.spec.ts › search finds text](../../tests/visual/longdeck.spec.ts), [large2.spec.ts › search across all of them](../../tests/visual/large2.spec.ts), [large3.spec.ts › search finds a cell far down](../../tests/visual/large3.spec.ts), [json.spec.ts › search finds a record](../../tests/visual/json.spec.ts), [highlight.spec.ts › search finds text deep](../../tests/visual/highlight.spec.ts) | ✅ |
| What search reads, per format (the text flow) | [extract-text.spec.ts](../../tests/visual/extract-text.spec.ts) (38 tests), [extract.test.ts › SearchText](../../packages/core/test/extract.test.ts) | ✅ |
| Remote PDF: text read on first search | [remote.spec.ts › search over a remote PDF](../../tests/visual/remote.spec.ts) | ✅ |
| HTML body search inside the frame; off with scripts | [extract-text.spec.ts › a match in the body is counted](../../tests/visual/extract-text.spec.ts) | ✅ |
| Search bar UI: Ctrl/Cmd+F opens it, Enter/Shift+Enter step, Escape closes, "No results", the count | — | ❌ (TC6) |
| Match case and whole words | — | ❌ (TC6) |
| Search in email (subject, body, attachments), notebook outputs, archives | [extract-text.spec.ts › Email: subject, then the body](../../tests/visual/extract-text.spec.ts), [extract-text.spec.ts › Notebook](../../tests/visual/extract-text.spec.ts) | ◐ text only, no highlight check; archives none (TC7) |

### Zoom, fit and rotate

| scenario | tests | status |
|---|---|---|
| Programmatic zoom with citations at two levels | [citations-regions.spec.ts › at two zoom levels](../../tests/visual/citations-regions.spec.ts) | ◐ |
| Pictures: every quarter turn at every zoom, toolbar rotate | [image-rotate.spec.ts › every quarter turn at every zoom](../../tests/visual/image-rotate.spec.ts), [image-rotate.spec.ts › the toolbar button turns the picture](../../tests/visual/image-rotate.spec.ts) | ✅ |
| PDF rotated by the viewer keeps citations and order | [citations-order.spec.ts › long PDF turned by the viewer](../../tests/visual/citations-order.spec.ts), [citations-regions.spec.ts › turned by the viewer](../../tests/visual/citations-regions.spec.ts) | ◐ no check of the drawn page size after rotate (TC6) |
| Zoom in/out buttons, the zoom menu (Auto, Fit width, Fit page, 100%), Ctrl+=/−/0 | — | ❌ (TC6) |
| Fit width / fit page per paged format (PDF, Word, PPTX, TIFF) at several window sizes | — | ❌ (TC6) |
| Zoom keeps the reading position; CSS-zoom formats (code, Markdown, CSV, JSON) | — | ❌ (TC6) |
| TIFF multi-page rotate | — | ❌ (TC6) |
| Spreadsheet zoom scales only the grid | [xlsx-overflow.spec.ts](../../tests/visual/xlsx-overflow.spec.ts) (zoom cases) | ◐ |

### Print

| scenario | tests | status |
|---|---|---|
| PDF, Word, PowerPoint, spreadsheet, code/Markdown, HTML, email, TIFF | [print.spec.ts](../../tests/visual/print.spec.ts) (12 tests) | ✅ |
| Long documents print pages not drawn | [print.spec.ts › Word, long document](../../tests/visual/print.spec.ts), [print.spec.ts › PowerPoint, long deck](../../tests/visual/print.spec.ts) | ✅ |
| Ctrl/Cmd+P inside the viewer | [print.spec.ts › Ctrl/Cmd+P inside the viewer](../../tests/visual/print.spec.ts) | ✅ |
| Pictures, notebooks, JSON, CSV print; a failed print shows "printFailed" | — | ❌ (TC7) |

### Text extraction and copying

| scenario | tests | status |
|---|---|---|
| `extractText` per sample, in reading order | [extract-text.spec.ts](../../tests/visual/extract-text.spec.ts), [extract.test.ts](../../packages/core/test/extract.test.ts) | ✅ |
| Copied text carries no viewer chrome; list markers copy with a tab | [selection.spec.ts › copied text has no viewer chrome](../../tests/visual/selection.spec.ts), [selection.spec.ts › list markers copy with a tab](../../tests/visual/selection.spec.ts) | ✅ |
| Spreadsheet ranges copy as TSV and HTML, including rows not mounted | [selection.spec.ts › drag selects a range](../../tests/visual/selection.spec.ts), [large3.spec.ts › copying a range copies rows](../../tests/visual/large3.spec.ts) | ✅ |
| PDF text selection and copy | — | ❌ (TC6) |

### Citations

Well covered: 14 Playwright files and 10 unit files (C0–C7). See the citations specs:
[citations.spec.ts](../../tests/visual/citations.spec.ts), [citations-cells.spec.ts](../../tests/visual/citations-cells.spec.ts),
[citations-regions.spec.ts](../../tests/visual/citations-regions.spec.ts), [citations-formats.spec.ts](../../tests/visual/citations-formats.spec.ts),
[citations-panel.spec.ts](../../tests/visual/citations-panel.spec.ts), [citations-order.spec.ts](../../tests/visual/citations-order.spec.ts),
[citations-quality.spec.ts](../../tests/visual/citations-quality.spec.ts), [citations-contrast.spec.ts](../../tests/visual/citations-contrast.spec.ts),
[citation-adapters.spec.ts](../../tests/visual/citation-adapters.spec.ts) and `packages/react/test/citation*.test.ts`.

| scenario | tests | status |
|---|---|---|
| Quotes, offsets, regions, pages, cells, shapes, JSON/XML paths, lines | as above | ✅ |
| Adapters (Claude, OpenAI, Gemini, W3C, Azure, Textract) | [citation-adapters.test.ts › fromClaude](../../packages/react/test/citation-adapters.test.ts), [citation-adapters.spec.ts › a Claude page_location citation](../../tests/visual/citation-adapters.spec.ts) | ✅ |
| Misquote corpus precision/recall | [citation-corpus.test.ts › resolves with precision and recall](../../packages/react/test/citation-corpus.test.ts) | ✅ |
| Citations in ODT, ODP, ODS, RTF, TIFF multi-page, notebooks' images, archives | — | ◐ RTF and ODF go through the Word/slide/sheet models but have no own test (TC7) |

### Editing and save

| scenario | tests | status |
|---|---|---|
| Viewing/Editing modes, unsaved state, undo/redo/save shortcuts, failed save and retry, autosave, download without `onSave`, leave guard | [editing.spec.ts](../../tests/visual/editing.spec.ts) (9 tests), [edit-session.test.ts › EditSession](../../packages/core/test/edit-session.test.ts) | ✅ |
| Drafts survive a reload; discard; per file; PDF form values | [drafts.spec.ts](../../tests/visual/drafts.spec.ts), [edit-drafts.test.ts › drafts](../../packages/core/test/edit-drafts.test.ts) | ◐ drafts for Excel row/column edits and Word tracked-change decisions untested (TC2, TC3) |
| Word, Excel, CSV, PDF | see the format sections | ◐ |
| Suggest mode | [editing.spec.ts › opens in Viewing mode](../../tests/visual/editing.spec.ts) (only listed) | ❌ (TC3) |

### Keyboard

| scenario | tests | status |
|---|---|---|
| Toolbar arrows, overflow menu, header menus, status bar menu | [a11y.spec.ts › Tab reaches the toolbar](../../tests/visual/a11y.spec.ts), [toolbar-overflow.spec.ts › the menu works from the keyboard](../../tests/visual/toolbar-overflow.spec.ts), [xlsx-rows-columns.spec.ts › the menu works from the keyboard](../../tests/visual/xlsx-rows-columns.spec.ts) | ✅ |
| Shortcut table: Ctrl/⌘ matching, overrides, disabled while typing | [commands.test.ts › commands](../../packages/react/test/commands.test.ts) | ✅ |
| Grid and editor keys (spreadsheet, CSV, Word) | see the format sections | ✅ |
| Sidebar: thumbnails and outline with arrows, Enter; Escape closes dialogs and returns focus | — | ❌ (TC11) |
| Slideshow keys (arrows, Space, Escape) | — | ❌ (TC8) |

### Accessibility

| scenario | tests | status |
|---|---|---|
| axe on every sample in light and dark (viewer UI) | [a11y.spec.ts › axe ·](../../tests/visual/a11y.spec.ts) (96) | ✅ (Chromium only, by design) |
| axe on the citations panel and the signature dialog | [citations-panel.spec.ts › axe finds no violations](../../tests/visual/citations-panel.spec.ts), [pdf-signatures.spec.ts › axe · light](../../tests/visual/pdf-signatures.spec.ts) | ✅ |
| Sheet tabs follow the tabs pattern; the grid exposes the active cell | [a11y.spec.ts › sheet tabs follow the tabs pattern](../../tests/visual/a11y.spec.ts) | ✅ |
| Contrast of highlights, forced colours | [citations-contrast.spec.ts](../../tests/visual/citations-contrast.spec.ts) | ✅ |
| axe in **Editing** mode (Word paragraph editor, cell editor, formula bar, PDF tools, header menus) | — | ❌ (TC11) |
| axe with the search bar, sidebar, zoom menu and draft banner open | — | ❌ (TC11) |
| Accessible names: viewer region per file, each page/slide/sheet, toolbar buttons, live region texts | partly in a11y.spec | ◐ (TC11) |

### Theming and dark mode

| scenario | tests | status |
|---|---|---|
| Dark theme passes axe on every sample | [a11y.spec.ts › axe · dark ·](../../tests/visual/a11y.spec.ts) | ✅ |
| Highlight contrast in both themes | [citations-contrast.spec.ts › dark theme](../../tests/visual/citations-contrast.spec.ts) | ✅ |
| `theme="system"` follows `prefers-color-scheme`, and changes live | — | ❌ (TC8) |
| CSS custom properties override the chrome colours | — | ❌ (TC8) |
| Documents keep their own colours in dark mode (page white, cell fills); only the chrome changes | — | ❌ (TC8) |

### Translations and right-to-left

| scenario | tests | status |
|---|---|---|
| A pseudo-locale covers every UI string, per sample | [i18n.spec.ts › pseudo-locale covers all UI text](../../tests/visual/i18n.spec.ts) | ✅ |
| RTL mirrors the controls, not the document; locale sets direction and numbers; nested viewers inherit | [i18n.spec.ts › right-to-left UI](../../tests/visual/i18n.spec.ts), [i18n.spec.ts › a locale sets direction](../../tests/visual/i18n.spec.ts), [i18n.spec.ts › files inside an archive](../../tests/visual/i18n.spec.ts) | ✅ |
| RTL in editing: arrows in the grid, caret movement in Word paragraphs, header menus | — | ❌ (TC8) |
| RTL documents: Arabic/Hebrew Word, spreadsheet with a right-to-left sheet | — | ❌ (TC8) |

### Large files

| scenario | tests | status |
|---|---|---|
| 500-page PDF, long Word, 200-slide deck, 100,000-row CSV/sheet/log, 3,000-column sheet, 50,000-record JSON, 30,000-line code | [large.spec.ts](../../tests/visual/large.spec.ts), [longdoc.spec.ts](../../tests/visual/longdoc.spec.ts), [longdeck.spec.ts](../../tests/visual/longdeck.spec.ts), [large2.spec.ts](../../tests/visual/large2.spec.ts), [large3.spec.ts](../../tests/visual/large3.spec.ts), [wide.spec.ts](../../tests/visual/wide.spec.ts), [json.spec.ts](../../tests/visual/json.spec.ts), [highlight.spec.ts](../../tests/visual/highlight.spec.ts) | ✅ |
| Remote PDF by ranges | [remote.spec.ts](../../tests/visual/remote.spec.ts) | ✅ |
| Large archive (thousands of entries), large email attachment, large notebook | — | ❌ (TC7) |
| `maxBytes` limit: the viewer's message for a file that is too big | [load.test.ts › applies maxBytes](../../packages/core/test/load.test.ts) | ◐ unit only (TC5) |

### Headless and custom-renderer APIs

| scenario | tests | status |
|---|---|---|
| Custom UI from the controller: paging, zoom, thumbnails, search, outline, keys, sheets and slides | [headless.spec.ts › custom UI](../../tests/visual/headless.spec.ts) | ✅ |
| Slots, toolbar layout, `onLinkClick` | [headless.spec.ts › slots replace a part](../../tests/visual/headless.spec.ts), [headless.spec.ts › the toolbar can be laid out](../../tests/visual/headless.spec.ts), [headless.spec.ts › onLinkClick](../../tests/visual/headless.spec.ts) | ✅ |
| A custom renderer for a new kind, and one overriding a built-in renderer | — | ❌ (TC9) |
| Imperative handle (`ref`): `getState`, `download`, `print`, `search`, `citations` | partly via the harness | ◐ (TC9) |
| Changing the `file` prop quickly (race), unmount while loading, two viewers on one page | — | ❌ (TC9) |
| `onError`/`onLoad` callbacks with the right payloads | — | ❌ (TC9) |

### Errors

| scenario | tests | status |
|---|---|---|
| Uncaught errors and React warnings fail every test (console guard) | [tests/visual/fixtures/test.ts](../../tests/visual/fixtures/test.ts) | ✅ |
| Save failures and retry | [editing.spec.ts › a failed save keeps the changes](../../tests/visual/editing.spec.ts) | ✅ |
| A renderer chunk that fails to load (offline), a worker that errors mid-parse | [worker.spec.ts › a worker that cannot load](../../tests/visual/worker.spec.ts) | ◐ chunk failure untested (TC9) |
| Fetch errors: 404, network failure, CORS for a URL source | — | ❌ (TC5) |

---

## Formats

### PDF

| scenario | tests | status |
|---|---|---|
| Open, first screen, long and remote | [corpus.spec.ts › sample · samples/report.pdf](../../tests/visual/corpus.spec.ts), [large.spec.ts](../../tests/visual/large.spec.ts), [remote.spec.ts](../../tests/visual/remote.spec.ts) | ✅ |
| Forms: fill in Viewing mode, undo/redo, save appends, undone save returns original bytes | [pdf-forms.spec.ts](../../tests/visual/pdf-forms.spec.ts) | ◐ text fields only; checkboxes, radio groups, choice lists, read-only and required fields untested (TC4) |
| Annotations: ink, free text, highlight, undo, shared history | [pdf-annotations.spec.ts](../../tests/visual/pdf-annotations.spec.ts) | ◐ annotations on a rotated page, on page 2+, and reopening to check placement untested (TC4) |
| Signatures and images: draw, type, upload, move/resize by keyboard | [pdf-signatures.spec.ts](../../tests/visual/pdf-signatures.spec.ts) | ✅ |
| Saved file reopens in the viewer with the edits in place (round trip) | [pdf-forms.spec.ts › saving appends the changes](../../tests/visual/pdf-forms.spec.ts), [pdf-signatures.spec.ts › there on reopening](../../tests/visual/pdf-signatures.spec.ts) | ◐ annotations not reopened (TC4) |
| Password-protected PDF: prompt, wrong password, right password | — | ❌ (TC5) |
| Text selection and copy | — | ❌ (TC6) |
| Outline (bookmarks) panel | only through headless | ◐ (TC6) |

### Word (DOCX), RTF, ODT, legacy DOC

| scenario | tests | status |
|---|---|---|
| Open and lay out: samples, POI corpus, RTF, ODT; DOC shows the "can't display" view | [corpus.spec.ts › feature ·](../../tests/visual/corpus.spec.ts), [rtf.spec.ts](../../tests/visual/rtf.spec.ts), [docx.test.ts](../../packages/core/test/docx.test.ts), [rtf.test.ts](../../packages/core/test/rtf.test.ts), [odf.test.ts](../../packages/core/test/odf.test.ts) | ✅ |
| Pagination: floating pictures, merged cells across pages | [paginate.test.ts](../../packages/react/test/paginate.test.ts), [word-tables.spec.ts](../../tests/visual/word-tables.spec.ts) | ✅ |
| Tracked changes: markup modes, accept/reject, save | [docx-tracked-changes.spec.ts](../../tests/visual/docx-tracked-changes.spec.ts), [docx-revisions.test.ts](../../packages/core/test/docx-revisions.test.ts) | ✅ |
| Editing: type, split, join, line break, B/I/U, undo, paste plain text, keyboard | [docx-editing.spec.ts](../../tests/visual/docx-editing.spec.ts), [edit-docx.test.ts](../../packages/core/test/edit-docx.test.ts) | ◐ see TC3 |
| Edits inside table cells, list items, headers/footers, footnotes; with tracked changes on | — | ❌ (TC3) |
| Saved DOCX reopens in the viewer with the edit, and passes an OOXML check (like XE1H for Excel) | [docx-editing.spec.ts › only that paragraph changes in the saved file](../../tests/visual/docx-editing.spec.ts) (XML diff) | ◐ no reopen or schema check (TC3) |
| Editing on a page of a long document that was not drawn at first | — | ❌ (TC3) |
| RTF and ODT are view-only: Editing is not offered | — | ❌ (TC3) |
| Comments shown; not on paper | [print.spec.ts › Word comments are not highlighted on paper](../../tests/visual/print.spec.ts) | ◐ comment display untested (TC3) |

### Excel (XLSX), ODS, CSV/TSV

| scenario | tests | status |
|---|---|---|
| Text overflow matrix | [xlsx-overflow.spec.ts](../../tests/visual/xlsx-overflow.spec.ts) (87), [overflow.test.ts](../../packages/react/test/overflow.test.ts) | ✅ |
| Tables: styles, banding, totals, filter buttons | [xlsx-tables.spec.ts](../../tests/visual/xlsx-tables.spec.ts), [xlsx-tables.test.ts](../../packages/core/test/xlsx-tables.test.ts) | ✅ |
| Status bar and name box | [xlsx-status-namebox.spec.ts](../../tests/visual/xlsx-status-namebox.spec.ts), [xlsx-names.test.ts](../../packages/core/test/xlsx-names.test.ts) | ✅ |
| Cell editing: type, formulas, F2, Delete, other sheet, Viewing mode, ODS not editable | [xlsx-editing.spec.ts](../../tests/visual/xlsx-editing.spec.ts), [xlsx-behaviour-editing.spec.ts](../../tests/visual/xlsx-behaviour-editing.spec.ts), [edit-xlsx.test.ts](../../packages/core/test/edit-xlsx.test.ts) | ◐ see TC2 |
| Rows and columns: insert, delete, hide, tables, frozen panes, `#REF!` | [xlsx-rows-columns.spec.ts](../../tests/visual/xlsx-rows-columns.spec.ts), [edit-xlsx-structure.test.ts](../../packages/core/test/edit-xlsx-structure.test.ts), [xlsx-refs.test.ts](../../packages/core/test/xlsx-refs.test.ts) | ✅ |
| Saved workbooks open in LibreOffice and pass the OOXML schemas | [xlsx-verify.test.ts](../../packages/core/test/xlsx-verify.test.ts), CI job "Edited workbooks in LibreOffice" | ✅ |
| Paste a block and copy/cut inside the **XLSX** editor (CSV has it) | — | ❌ (TC2) |
| Formula edits: cross-sheet references, recalculation chains, errors (`#DIV/0!`, `#NAME?`), circular references | [conditional.test.ts › formula evaluator](../../packages/core/test/conditional.test.ts) | ◐ (TC2) |
| Typing dates, percentages, currency and text into formatted cells | [xlsx-editing.spec.ts › typing a number keeps the cell format](../../tests/visual/xlsx-editing.spec.ts) | ◐ (TC2) |
| Edits in merged cells, hidden rows, filtered tables; edits then save on several sheets at once | [xlsx-editing.spec.ts › another sheet can be edited](../../tests/visual/xlsx-editing.spec.ts) | ◐ (TC2) |
| Complex sheets from T1B: many styles, merges across frozen edges, conditional formats with overflow, data bars and icon sets | — | ❌ (TC2) |
| Charts in sheets and chart sheets | [extract-text.spec.ts › a sheet drawn whole](../../tests/visual/extract-text.spec.ts), [chart.test.ts](../../packages/core/test/chart.test.ts) | ◐ rendering only via baselines (TC2) |
| CSV editing: type, F2, Alt+Enter, ranges, paste, copy/cut, rows/columns, Viewing mode, large file | [csv-editing.spec.ts](../../tests/visual/csv-editing.spec.ts), [edit-csv.test.ts](../../packages/core/test/edit-csv.test.ts) | ✅ |
| CSV delimiters and encodings (semicolon, TSV, quoted newlines, UTF-16, BOM) | [csv.test.ts](../../packages/core/test/csv.test.ts), [extract-text.spec.ts › prices-semicolon.csv](../../tests/visual/extract-text.spec.ts) | ✅ |

### PowerPoint (PPTX), ODP

| scenario | tests | status |
|---|---|---|
| Open; long decks windowed; thumbnails; search | [corpus.spec.ts › sample · samples/slides.pptx](../../tests/visual/corpus.spec.ts), [longdeck.spec.ts](../../tests/visual/longdeck.spec.ts), [pptx.test.ts](../../packages/core/test/pptx.test.ts) | ✅ |
| Charts, SmartArt, groups, media slides | [extract-text.spec.ts › PowerPoint chart](../../tests/visual/extract-text.spec.ts), [citations-cells.spec.ts › SmartArt shapes](../../tests/visual/citations-cells.spec.ts) | ◐ media slides only via baselines (TC8) |
| Slideshow: start, next/prev by keys and clicks, Escape, hidden slides skipped, full screen | [citations-cells.spec.ts › goTo a hidden slide while presenting](../../tests/visual/citations-cells.spec.ts) | ◐ (TC8) |
| Speaker notes, transitions | [odf.test.ts › ODP](../../packages/core/test/odf.test.ts) (parse only) | ❌ e2e (TC8) |
| ODP specifics (custom shapes, master objects) | [odf.test.ts › draws custom shapes](../../packages/core/test/odf.test.ts) | ◐ unit (76% lines of `odf/odp.ts`) |

### Images (PNG, JPEG, GIF, BMP, SVG, AVIF, HEIC, TIFF, EMF/WMF)

| scenario | tests | status |
|---|---|---|
| Each sample opens; HEIC/AVIF limits per browser | [corpus.spec.ts › sample · samples/photo.jpg](../../tests/visual/corpus.spec.ts) and siblings | ✅ |
| Rotation at every zoom | [image-rotate.spec.ts](../../tests/visual/image-rotate.spec.ts) | ✅ |
| TIFF: multi-page, CCITT, print, citations | [print.spec.ts › TIFF pages print](../../tests/visual/print.spec.ts), [citations-regions.spec.ts › a TIFF page](../../tests/visual/citations-regions.spec.ts), [tiff-heif.test.ts](../../packages/core/test/tiff-heif.test.ts) | ◐ multi-page navigation and thumbnails untested (TC7) |
| SVG with scripts or external references stays inert | — | ❌ (TC5) |
| EMF/WMF | [metafile.test.ts](../../packages/core/test/metafile.test.ts), robustness tier | ◐ `emf.ts` 60% lines, `dib.ts` 71% (TC10) |
| Animated GIF, EXIF orientation of JPEGs | — | ❌ (TC7) |

### Email (EML)

| scenario | tests | status |
|---|---|---|
| Parse headers, bodies, inline images and attachments | [notebook-zip-email.test.ts › email (.eml)](../../packages/core/test/notebook-zip-email.test.ts) | ✅ unit |
| Text, citations, print | [extract-text.spec.ts › Email](../../tests/visual/extract-text.spec.ts), [citations-formats.spec.ts › the subject and the HTML body](../../tests/visual/citations-formats.spec.ts), [print.spec.ts › Email prints](../../tests/visual/print.spec.ts) | ✅ |
| Attachments list: open one in a nested viewer, back, download | [citations-formats.spec.ts › a citation inside an attachment](../../tests/visual/citations-formats.spec.ts) | ◐ (TC7) |
| Remote images blocked on screen, "show images" | — | ❌ (TC5) |
| Plain-text only email, HTML-only email, MSG (Outlook) | — | ❌ (TC7) |

### Archives (ZIP)

| scenario | tests | status |
|---|---|---|
| List entries, extract, refuse oversized entries | [notebook-zip-email.test.ts › zip archives](../../packages/core/test/notebook-zip-email.test.ts), [security.test.ts › zip bombs](../../packages/core/test/security.test.ts) | ✅ unit |
| Opens; nested viewers speak the outer locale | [corpus.spec.ts › sample · samples/archive.zip](../../tests/visual/corpus.spec.ts), [i18n.spec.ts › files inside an archive](../../tests/visual/i18n.spec.ts) | ◐ |
| Open an entry, go back, folders, a nested ZIP, an encrypted entry, path-traversal names shown safely | — | ❌ (TC7) |

### Notebooks (IPYNB)

| scenario | tests | status |
|---|---|---|
| Cells, outputs, nbformat 3, ANSI colours | [notebook-zip-email.test.ts › notebooks](../../packages/core/test/notebook-zip-email.test.ts) | ✅ unit |
| Text and citations | [extract-text.spec.ts › Notebook](../../tests/visual/extract-text.spec.ts), [citations-formats.spec.ts › cells and outputs](../../tests/visual/citations-formats.spec.ts) | ✅ |
| Image, HTML and error outputs; Markdown cells with math; HTML output sanitised | — | ❌ (TC7, sanitising in TC5) |

### Markdown

| scenario | tests | status |
|---|---|---|
| Opens; position; citations; print; copy | [position.spec.ts › Markdown](../../tests/visual/position.spec.ts), [citations.spec.ts › README.md](../../tests/visual/citations.spec.ts), [print.spec.ts › Code and Markdown](../../tests/visual/print.spec.ts) | ✅ |
| Tables, task lists, code highlighting, relative links and images, raw HTML sanitised | — | ❌ (TC7, sanitising in TC5) |

### HTML

| scenario | tests | status |
|---|---|---|
| Sandbox, search and citations in the frame, scripts on/off, print | [citations-formats.spec.ts › without scripts](../../tests/visual/citations-formats.spec.ts), [extract-text.spec.ts › scripts, styles and templates left out](../../tests/visual/extract-text.spec.ts) | ✅ |
| External resources blocked unless `allowExternalResources` | — | ❌ (TC5) |

### JSON and XML

| scenario | tests | status |
|---|---|---|
| Tree and raw views, windowed, search, invalid JSON | [json.spec.ts](../../tests/visual/json.spec.ts), [json-tree.test.ts](../../packages/core/test/json-tree.test.ts), [jsonRows.test.ts](../../packages/react/test/jsonRows.test.ts) | ✅ |
| Citations by path; XML element and line | [citations-formats.spec.ts › a value inside a collapsed node](../../tests/visual/citations-formats.spec.ts), [citations-formats.spec.ts › XML: the panel gives the element and line](../../tests/visual/citations-formats.spec.ts) | ✅ |
| Expand/collapse with the keyboard (tree pattern), "expand all" | — | ❌ (TC11) |
| XML with a DTD/entities (no expansion), malformed XML | [xml.test.ts › parseXml](../../packages/core/test/xml.test.ts) | ◐ unit (TC5) |

### Code and plain text

| scenario | tests | status |
|---|---|---|
| Highlighting in a worker, large files, fallback | [highlight.spec.ts](../../tests/visual/highlight.spec.ts) | ✅ |
| Text, citations, print | [extract-text.spec.ts › app.ts](../../tests/visual/extract-text.spec.ts), [citations-formats.spec.ts › code: a quote is highlighted](../../tests/visual/citations-formats.spec.ts) | ✅ |
| Encodings (UTF-16, Latin-1), very long lines, CRLF | [detect.test.ts › detects UTF-16](../../packages/core/test/detect.test.ts) | ◐ (TC7) |

### Media (audio, video)

| scenario | tests | status |
|---|---|---|
| Opens (tone.wav) | [corpus.spec.ts › sample · samples/tone.wav](../../tests/visual/corpus.spec.ts) | ◐ |
| Native controls are labelled, play/pause by keyboard, a codec the browser can't play shows a message, video | — | ❌ (TC7) |

---

## Code coverage

### Unit tests (V8, `npm run test:coverage`, 10 Dec 2026)

| package | statements | branches | functions | lines |
|---|---|---|---|---|
| `@anypreview/core` | 87.3% | 74.4% | 93.2% | 90.6% |
| `@anypreview/react` | 19.0% | 20.3% | 12.7% | 18.7% |

`core` is well covered; the modules under 80% of lines are:

| module | lines |
|---|---|
| `core/src/metafile/emf.ts` | 59.7% of 313 |
| `core/src/metafile/dib.ts` | 70.8% of 137 |
| `core/src/xlsx/formula.ts` | 76.5% of 340 |
| `core/src/odf/odp.ts` | 76.6% of 248 |
| `core/src/metafile/gdi.ts` | 77.1% of 288 |
| `core/src/tiff/ccitt.ts` | 79.1% of 115 |
| `core/src/detect/extensions.ts` | 79.2% of 24 |

`react` is mostly components, which the Playwright suite checks. Its unit tests cover the citations
engine (matcher, normalise, region, adapters: 92–100%) and layout helpers (overflow, sheet layout,
table grid, Word page tops). Plain logic with no unit test at all, worth one (TC10): `search.ts` (6%),
`position.ts` (20%), `renderers/docx/flow.ts` (30%), `renderers/docx/long.ts` (1%), `fit.ts`,
`virtual.ts`, `outline.ts`, `print.ts`, `contrast.ts`, `a11y.ts`, `citations/text.ts`,
`extract-html.ts`, `renderers/xlsx/editing.ts`, `renderers/xlsx/cellFit.ts`, `renderers/xlsx/print.ts`.

### Playwright (Chromium JS coverage)

Chromium, all 770 tests, `PW_COVERAGE=1` (10 Dec 2026). Coverage is of the code the dev server
serves (after the TypeScript/JSX transform), measured in bytes, merged over every test.

| | run |
|---|---|
| all library modules loaded in the page | 95.4% (211 of 231 modules loaded) |
| `packages/core` | 94.2% |
| `packages/react` | 96.4% |

These figures run high: they include import and JSX boilerplate, and code in workers (parsing large
files, matching, highlighting, pdf.js) is not seen. Use them to rank modules, not as a target.
Not loaded in the page at all: type-only modules, the four workers, `parsers.ts` and the citation
adapters (`fromClaude`, `fromOpenAI`, `fromGemini`, W3C…: unit-tested at 92–100%, called by the app,
not by the viewer). The modules the suite exercises least, each tied to a gap item:

| module | run by e2e | gap |
|---|---|---|
| `react/src/PasswordForm.tsx` | 67.6% | TC5: the password form is never shown |
| `react/src/CopyTab.tsx` | 80.3% | none: a one-line component; the rest is import boilerplate |
| `react/src/renderers/MediaRenderer.tsx` | 80.4% | TC7 |
| `core/src/text/encode.ts` | 81.3% | TC7: other text encodings |
| `react/src/renderers/heic.ts` | 82.8% | TC7 (HEIC decodes only in WebKit) |
| `react/src/renderers/xlsx/Runs.tsx` | 83.5% | TC2: rich text runs in cells |
| `core/src/drawingml/presets-more.ts` | 85.7% | rare preset shapes |
| `core/src/metafile/emf.ts` | 88.0% | TC10 |
| `react/src/renderers/xlsx/CfIcon.tsx` | 88.2% | TC2: icon sets |
| `core/src/xlsx/formula.ts` | 88.5% | TC2: formula errors and functions |
| `core/src/edit/xlsx-structure.ts` | 89.1% | TC2 |
| `react/src/useResolvedTheme.ts` | 89.3% | TC8: `theme="system"` |
| `react/src/renderers/xlsx/ChartSheetView.tsx` | 89.7% | TC2: chart sheets |

`node scripts/e2e-coverage.mjs` prints every module.

---

## Console guard

[`tests/visual/fixtures/test.ts`](../../tests/visual/fixtures/test.ts) is the `test` every spec
imports. It is an automatic fixture: while a test runs, any page in its context that throws an
uncaught error, or logs a React error or warning, fails the test. React's messages are matched by
where they come from (React's own code) and by their text ("Maximum update depth exceeded",
invalid DOM nesting, missing keys, setState during render, …), with the `%s` arguments filled in.

Known messages are on its `ALLOWED` list, each with the plan item that removes it; allowed
messages show as `console-allowed` annotations in the report. A test that provokes an error on
purpose passes `test.use({ allowConsole: [/…/] })`.

Run of the whole suite with the guard (10 Dec 2026; Chromium locally, Firefox and WebKit in CI on PR #80):

| message | where | item |
|---|---|---|
| `In HTML, <div> cannot be a descendant of <p>` / `<p> cannot contain a nested <div>` | `samples/review.docx`, `poi/shapes-with-text.docx`, `python-docx/shp-inline-shape-access.docx`, `libreoffice/framebackgrounds.odt` (9 tests) | W-PDIV (allowed) |
| `In HTML, <p> cannot be a descendant of <p>` / `<p> cannot contain a nested <p>` | the same files | W-PDIV (allowed) |
| `Maximum update depth exceeded` when a picture is turned | fixed by IMG-ROT (#73) before this run | — |
| `TypeError: … DrawingEditor.#currentDraw.isCancellable` (pdf.js ink drawing session left a window listener behind) | WebKit: `pdf-annotations.spec.ts` undo tests, intermittent | PDF-INK1 (allowed in that spec) |
| `Importing a module script failed.` (WebKit checks a blob module worker's `import` against `worker-src`) | WebKit: `citations-quality.spec.ts › createMatchWorker` | C1G (allowed in that spec) |

No uncaught page errors. Tests that failed for other reasons, all filed: the two slideshow tests,
C3H and C3G (the slideshow does not follow `goTo` on macOS Chromium; Linux CI passes), and W-TABFOCUS (a Word keyboard test
that failed once under load). Firefox passed with the guard; WebKit found the two allowed above.

---

## Gap items

| item | area | priority | size |
|---|---|---|---|
| TC2 | Excel editing and data correctness (folds in T1B) | P1 | M |
| TC3 | Word editing and save round trips | P1 | M |
| TC4 | PDF forms and annotations round trips | P1 | S |
| TC5 | Security, hostile and broken input, passwords | P1 | M |
| TC6 | Viewer controls: zoom, fit, rotate, page box, search bar, position | P2 | M |
| TC7 | Thinly tested formats: archives, email, notebooks, Markdown, media, TIFF, code | P2 | M |
| TC8 | Slideshow, theming and RTL | P2 | S |
| TC9 | Headless and custom-renderer API, prop changes, load failures | P2 | S |
| TC10 | Unit tests for untested logic modules | P2 | S |
| TC11 | Accessibility in editing mode, sidebar and tree keyboard | P2 | S |

Bugs found while building the map: W-TABFOCUS (P1), PDF-INK1 (P1), C1G (P2); C3H and C3G (already filed) seen again; console errors: W-PDIV.
