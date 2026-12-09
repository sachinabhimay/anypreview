# Citations: show where an answer came from

Status: planned (7 Dec 2026). Roadmap items C0–C6.

## 1. Overview and user value

An app that answers questions about a document with an AI model gets back citations: a quoted
passage, a page range, a box on a page, a cell range. Today the app can only open the document;
the reader has to find the passage. With citations the viewer scrolls to the cited place and
highlights it. In every format, the reader can step through the citations and click one to go
back to the answer that used it.

Who uses it:
- **App developers** building document Q&A, review or search on top of AnyPreview.
- **Their readers**, who need to check an answer against its source quickly.

Success measures:
- A quoted citation from Claude, OpenAI or Gemini is found and highlighted with no app-side mapping code.
- In the test corpus, 95% or more of exact quotes resolve to the right place.
- 90% or more of lightly misquoted text resolves (whitespace, hyphenation, curly quotes, a few changed characters).
- Opening a citation never freezes the page: no main-thread task over 50 ms, on the benchmark machine.

## 2. What a citation can point at

One `Citation` shape for every format. `target` says where the citation points:

```ts
type Citation = {
  id: string;
  /** Short text for the citations list and tooltips (e.g. "[2]" or the claim it supports). */
  label?: string;
  target: CitationTarget;
  /** App data handed back in events (e.g. the message id). */
  data?: unknown;
};

type CitationTarget =
  // Quoted text: works in every format with text. `page` is a 1-based page, slide or sheet hint.
  | { type: 'quote'; quote: string; prefix?: string; suffix?: string; page?: number; pageEnd?: number }
  // Character offsets into the text from `extractText()` (C0), or into text the app sent the model.
  // With `quote`, the offsets are used only when the text there matches it; otherwise the quote is matched (C4B).
  | { type: 'chars'; start: number; end: number; quote?: string }
  // A whole page range (Claude's page_location without a quote).
  | { type: 'pages'; from: number; to?: number }
  // A box or polygon on a page or image (layout and OCR tools).
  | { type: 'region'; page: number; box?: [x: number, y: number, w: number, h: number]; polygon?: number[];
      units: 'fraction' | 'pt' | 'px' | 'in'; origin?: 'top-left' | 'bottom-left' }
  // Spreadsheet cells: a sheet name or 1-based index, and an A1 range.
  | { type: 'cells'; sheet: string | number; range: string }
  // A slide, optionally one shape on it (by name or 0-based order).
  | { type: 'slide'; slide: number; shape?: string | number }
  // Inside an email's attachment (by name, case-insensitive, or 0-based place): `target` is read
  // in the attachment's own text (C6).
  | { type: 'attachment'; attachment: string | number; target: CitationTarget };
```

This follows the W3C Web Annotation selectors without copying their JSON-LD:
- `quote` is a TextQuoteSelector (exact, prefix, suffix).
- `chars` is a TextPositionSelector.
- `region` matches the `xywh` media fragment and PDF `viewrect`.

Converters to and from W3C selectors are part of C4 (`toW3C`, `fromW3C`).

**Where a citation is (C6).** Formats without pages add `location` to a shown result, and the
citations panel shows it where it shows the page for paged formats:

```ts
type CitationLocation =
  | { kind: 'lines'; from: number; to: number; path?: string } // code and text; XML adds the element path
  | { kind: 'path'; path: string }                              // JSON: `$.features[2].description`
  | { kind: 'cell'; cell: number; output?: boolean }            // notebook cells, 1-based
  | { kind: 'email'; part: 'subject' | 'body' }
  | { kind: 'attachment'; name: string; page?: number; location?: CitationLocation };
```

### Formats × targets

| Format | quote | chars | pages | region | cells | slide |
| --- | --- | --- | --- | --- | --- | --- |
| PDF | ✅ text layer | ✅ | ✅ | ✅ (pt with bottom-left origin, or fractions) | | |
| Word, ODT, RTF | ✅ | ✅ | ✅ (laid-out pages) | ✅ fractions of a laid-out page | | |
| Excel, ODS, CSV | ✅ (cell text) | ✅ | ✅ (sheets) | | ✅ | |
| PowerPoint, ODP | ✅ | ✅ | ✅ (slides) | ✅ fractions of a slide | | ✅ |
| Images, TIFF, HEIC | | | ✅ (TIFF pages) | ✅ px or fractions | | |
| Markdown, text, code, JSON, XML, HTML, email, notebook | ✅ | ✅ | | | | |

Email also takes `attachment` targets: a quote or chars target is read in the attachment's text
without drawing it, and going to the citation opens the attachment in the email's nested viewer.
Region, cells and slide targets inside attachments are `unsupported` for now (C6C). HTML pages
shown with `html.allowScripts` have no text to cite: their text targets are `unsupported`
(reason `no-text`, see §6.1).

A target the format can't show resolves as `unsupported` (see §6), never as a wrong highlight.

## 3. Functional requirements (EARS)

**Input and API**
- **CIT-1** The viewer shall accept citations through a `citations` prop on `DocViewer` and through `controller.citations.set(list)`.
- **CIT-2** When the `citations` list changes, the viewer shall resolve each citation again and keep the active citation if its `id` is still present.
- **CIT-3** The viewer shall expose, for each citation, a status of `pending`, `found`, `approximate`, `ambiguous`, `not-found` or `unsupported`. It shall raise `onCitationsResolved(statuses)` once every citation has left `pending`.
- **CIT-4** When `controller.citations.goTo(id)` is called, the viewer shall switch to the citation's page, sheet or slide, scroll it into view, and mark it active.
- **CIT-5** The controller shall offer `next()` and `prev()`, which go to the following or previous citation in document order and skip citations that are `not-found` or `unsupported`.
- **CIT-6** When the reader clicks or presses Enter on a highlighted citation, the viewer shall call `onCitationClick(citation)`.

**Resolving**
- **CIT-7** When resolving a `quote`, the viewer shall match against the same text that search uses (`collectText` / `SearchIndex`). It shall search the hinted pages first, then the whole document.
- **CIT-8** The viewer shall normalise text before matching: Unicode NFKC, any run of whitespace to one space, soft hyphens and end-of-line hyphenation removed, and typographic quotes and dashes folded to plain ones.
- **CIT-9** Where an exact normalised match fails, the viewer shall try an approximate match: bounded edit distance, at most 10% of the quote's length. It shall report the citation as `approximate`.
- **CIT-10** Where a quote matches more than once, the viewer shall use `prefix` and `suffix` to choose. If several matches remain, it shall pick the first one on the hinted page and report `ambiguous`.
- **CIT-11** When resolving `chars`, the viewer shall map offsets through the per-page offsets of `extractText()` (C0), so the same offsets work whether or not the page is drawn.
- **CIT-12** When resolving `region`, the viewer shall convert the units to the page's coordinate system, including PDF bottom-left origin, page rotation, CropBox and UserUnit.
- **CIT-13** When resolving `cells`, the viewer shall accept `A1`, `A1:C5`, `C:C`, `3:3`, `'Sheet name'!A1:C5` and defined names (after X6). It shall widen ranges to whole merged areas. A defined name with ranges on several sheets shall resolve to one part a sheet (`sheets`, in workbook order); `goTo` shows the first and `next` / `prev` step through the others (C3D).

**Showing**
- **CIT-14** The viewer shall highlight found citations without changing the document's DOM text:
  - text uses the CSS Custom Highlight API (`dp-citation` and `dp-citation-active`), falling back to overlay boxes;
  - regions and cell ranges use an overlay layer above the page or grid.
- **CIT-15** The active citation shall be drawn more strongly than the others and shall be visible in forced-colors (high contrast) mode.
- **CIT-16** Where a citation spans several pages, columns or table cells, the viewer shall highlight every part and scroll to the first.
- **CIT-17** In windowed views (long PDF and Word documents, large sheets), a citation whose page or rows are not drawn shall resolve from the text index. It shall be drawn when its page mounts.
- **CIT-18** Where `showCitations` is on, the sidebar shall show a Citations panel listing each citation's label, page and status, in document order. Clicking an entry calls `goTo`.
  Document order is by page, then from the top of the page down: a region by its top edge, a page citation at the top of its page, and text where it is on the drawn page, then by place in the text (C5B). On a page not drawn when it resolved, text is placed from the layout without drawing it (C5C): pdf.js text item positions for PDF (read on demand for the cited pages only, one entry per line), Word's page model and measured line cuts for Word; an estimate from its place in the page's text is the last resort. All of these are on the page as laid out, before the viewer's rotation. When such a page is drawn, its text is measured there once; a top moving by more than 1% of the page updates the results and may reorder them, quietly (nothing is announced, `onCitationsResolved` is not called again), and that page is not measured again. The panel, `next()` / `prev()` and Tab all use it.
- **CIT-19** Search highlights and citation highlights shall be able to show at the same time, in different colours.
- **CIT-20** Each highlighted citation shall be reachable by keyboard: Tab order follows document order; Enter fires `onCitationClick`.
- **CIT-21** Each highlighted citation shall be announced to screen readers as "Citation 2 of 5", followed by its label. Going to the same citation again shall be announced again (the live region is cleared, then set).

**Text export (C0)**
- **CIT-22** `@anypreview/core` shall export `extractText(bytes, { type })`, returning `{ text, units: [{ kind: 'page' | 'sheet' | 'slide' | 'document', index, start, end }] }`. Its text shall match what search sees (the contract is in §3.1).
- **CIT-23** `extractText` shall run in the parse worker for large files and shall not render anything. Formats whose text needs the browser (PDF, Markdown, notebooks, email, HTML) are read by `extractText` from `@anypreview/react`, which also covers every core format.

**Provider adapters (C4)**
- **CIT-24** `@anypreview/react/citations` shall export converters that return `{ citations: Citation[], skipped }`, where `skipped` lists each provider item that could not be converted with a reason (`other-document`, `unknown-source`, `no-text`, `unsupported-type`, `bad-value`):
  - `fromClaude(contentBlocks, { documentIndex })`
  - `fromOpenAI(annotations, { results })`
  - `fromGemini(groundingMetadata)`
  - `fromAzureLayout(boundingRegions, { pages })`
  - `fromTextract(blocks, { ids })`
  - `toW3C(target)` and `fromW3C(selector)`
- **CIT-25** `fromClaude` shall map the three location types:
  - `page_location`: a `quote` from `cited_text`, with a page hint from `start_page_number` (1-based) to `end_page_number`. The end is exclusive, so the hint covers `start` to `end − 1`.
  - `char_location`: by default a `chars` target with `start_char_index` and `end_char_index` that carries `cited_text` as its `quote` (C4B). The resolver uses the offsets when the text there matches the quote after normalising, and matches the quote otherwise (nearest the offsets), since the offsets are into the text the app sent Claude; the result's `via` says which. `charLocation: 'quote'` gives a quote only, `charLocation: 'chars'` the bare offsets.
  - `content_block_location`: maps through a block → unit table the app passes in.
- **CIT-26** `fromOpenAI` and `fromGemini` shall build a `quote` from the retrieved chunk text (`file_search_call.results`; `groundingChunks[*].retrievedContext.text`). They shall never trust bare indexes alone:
  - OpenAI's `index` is documented both as a file position and as a text offset.
  - Gemini segment offsets are byte offsets.

### 3.1 The extracted text (C0 contract)

`extractText` returns exactly the text search reads from the drawn document (`collectText` in
`packages/react/src/search.ts`), so offsets over it map to the view with no fuzzy matching.

**Shape**
- `text` is the units' texts joined with one `"\n"`. A unit is `text.slice(start, end)`; the separator belongs to no unit. An empty unit has `start === end`.
- `index` is 0-based: the page, the slide, or the sheet's index in the workbook (hidden sheets are skipped, so sheet indexes can jump). Sheets also carry their `name`.

**Normalisation** (the same rules as `collectText`)
- Text is kept as drawn: no Unicode normalisation, no whitespace collapsing, no case change. Citation matching normalises later (CIT-8), on both sides.
- `"\n"` goes between text in different block elements (paragraph, cell, list item, table row…) and at every line break. An empty block adds nothing, so empty paragraphs and cells leave no blank line.
- The zero-width space that keeps an empty paragraph's height is not text.
- Elements marked `data-search-skip` or `aria-hidden` are not text: row and column headers, prompts, toggles, captions, page fields.

**Per format**

| Format | Units | Read by | What is in it | Left out |
| --- | --- | --- | --- | --- |
| PDF | `page` each | react (pdf.js `getTextContent`) | each item's `str`, `"\n"` after items with `hasEOL`: the text layer's own order and breaks | annotations, form field values |
| Word, ODT, RTF | one `document` | core | body blocks of every section in order, then footnotes, then endnotes; list markers with their tab or space; tabs as `"\t"`; note marks; text boxes and SmartArt text where they sit; a chart's title, axis titles and data labels where it sits, one per line (C0C) | headers and footers (as long-document search), page-number fields, comments, pictures, axis numbers and legends. Pages come from the layout, so Word has no page units: C0D maps offsets to pages. Tracked changes: every change accepted by default (the text of Simple Markup, the viewer's default, and No Markup); `markup: 'original'` or `'all'` for the other modes. In the viewer, search and citations read the mode shown, so offsets from `extractText` match while the reader keeps the default mode, or the one passed as `markup` |
| PowerPoint, ODP | `slide` each | core | shape text paragraph by paragraph (bullet, `"\t"`, runs), table cells, placeholders' labels, charts' title, axis titles and data labels (C0C), in drawing order | speaker notes, slide numbers under the slide, pictures, axis numbers and legends |
| Excel, ODS | `sheet` per visible sheet | core | each shown cell's text (conditional formats applied), row by row, one per line; then each floating chart's title, axis titles and data labels, one per line, charts in file order (they are drawn after the grid); a chart sheet's unit is its chart's text (C0G) | hidden rows and columns, cells covered by a merge, values a data bar or icon set hides, row and column headers, pictures and shapes, a chart's axis numbers and legend, comments. A number too wide for its column is drawn shortened (`1.2E+07`, `####`); the text has the full value |
| CSV, TSV | one `sheet` | core | non-empty cells, header row first, one per line | row numbers, generated column names (A, B…) |
| JSON | one `document` | core | the tree fully expanded, one row per line without indentation (`"key": value,`) | toggles. Collapsed rows show "3 items" in the view: going to a citation opens the rows above it first (C6). The raw view is cited in its own text |
| Text, code, XML | one `document` | core | the decoded text | line numbers. The view ends every line with `"\n"`, so it may have one more final newline |
| Markdown | one `document` | react (markdown-it, sanitised, in an inert document) | the rendered view | the source view |
| Notebook | one `document` | react | Markdown cells as rendered, code cell sources, outputs (text, HTML, Markdown, errors) | prompts (`In [1]:`), images |
| Email | one `document` | react | the subject, then the plain-text body, or the HTML body's text after sanitising | header fields (their labels and date format follow the viewer's language), attachments (cited with `attachment` targets). Search and citations read the HTML body through its frame (C0B); a click on a highlight in it goes to the citation (C0F, not WebKit: C0I) |
| HTML | one `document` | react | the page body's text, `noscript` included | scripts, styles, templates. Search and citations read the page through its frame unless scripts are allowed (§6.1). `tests/visual/extract-text.spec.ts` checks it against the view (C0E) |

Images, media and archives have no text: `extractText` throws `TextExtractionUnsupportedError`.

**Where it runs.** Core's `extractText` is synchronous and draws nothing. React's `extractText`
reads files of 512 KB or more in the parse worker; PDF text comes from the pdf.js worker; the
HTML-based formats are parsed into a document that never loads or runs anything.

**Kept in step.** The same functions build the long-deck search index (`slideText`), and
`tests/visual/extract-text.spec.ts` compares `extractText` with the DOM search text of every demo
sample, unit by unit, in Chromium, Firefox and WebKit.

## 4. Non-functional requirements

- **Performance:**
  - Resolving 100 quote citations in a 500-page PDF or 181-page Word document shall finish within 2 s, in slices with no task over 50 ms.
  - Going to a resolved citation shall paint its highlight within 300 ms of its page being drawn.
  - Matching runs in a worker when the text is over 1 MB (quote and `chars` targets; with `workers: false`, or where a worker cannot start, on the main thread in slices). The edit-distance step for a long quote is kept to a band of `k` around the diagonal and yields every 64 rows.
  - `npm run bench:citations` checks these budgets (see `docs/benchmarks.md`).
- **Limits:** at most 1,000 citations a document and 4,000 characters a quote. Anything over the limit is reported as `not-found` with the reason `limit`, never dropped silently.
- **Security:**
  - Citation text and labels are treated as plain text and never parsed as HTML.
  - Labels are rendered through React text nodes.
  - No network access.
  - `region` numbers are clamped to the page, and NaN or Infinity is rejected.
- **Accessibility:** WCAG 2.2 AA contrast for both highlight colours in light, dark and forced-colors themes, plus the keyboard and screen-reader requirements above.
- **Bundle:** the matcher and adapters are a lazy chunk with their own budget (S, under 8 kB brotli); viewers that don't use citations don't load it.
- **Privacy:** nothing leaves the browser; `extractText` is local.

## 5. Acceptance criteria

1. Given `report.pdf` and a Claude `page_location` citation quoting a sentence on page 2,
   when the app passes it through `fromClaude` into `citations`,
   then page 2 scrolls into view with exactly that sentence highlighted, and its status is `found`.
2. Given a quote that differs from the PDF text only in its line breaks and a hyphenated word,
   when it resolves,
   then the full passage is highlighted across both lines and the status is `found`.
3. Given a quote with two typos in 80 characters,
   then it resolves as `approximate` and highlights the intended sentence.
4. Given `long.docx` (181 pages, windowed) and a quote from page 150,
   when `goTo` is called,
   then page 150 mounts and is highlighted, with no task over 50 ms.
5. Given `budget.xlsx` and `{type:'cells', sheet:'Summary', range:'B2:D4'}`,
   when `goTo` is called,
   then the Summary tab opens and B2:D4 is outlined, including the whole of any merged cell it touches.
6. Given a scanned PDF page and a Textract box (fractions),
   then the overlay lines up with the word to within 2 px at 100% zoom, and still does at 200% zoom and at 90° rotation.
7. Given 5 citations and `showCitations`,
   when the reader presses Tab to the third highlight and then Enter,
   then `onCitationClick` gets the third citation, and the screen reader hears "Citation 3 of 5".
8. Given a search for "total" while citations are shown,
   then both sets of highlights are visible in their own colours.
9. Given a quote that is not in the document,
   then its status is `not-found`, nothing is highlighted, and `next()` skips it.
10. Given `{type:'region'}` on a Word document,
    then the box is drawn at that fraction of the laid-out page.

## 6. Error handling

| Case | Status | Behaviour |
| --- | --- | --- |
| Quote not in the document | `not-found` | No highlight; listed in the panel with "Not found" |
| Quote found only approximately | `approximate` | Highlighted; panel marks it "Approximate match" |
| Several matches left after prefix/suffix | `ambiguous` | First match on the hinted page highlighted; panel says "Also on pages …" |
| Page hint out of range | `found` or `not-found` | The hint is ignored and the whole document searched |
| Target the format can't show (e.g. `cells` on a PDF) | `unsupported` | No highlight; `onCitationsResolved` reports it |
| Region outside the page / bad numbers | `not-found` | Clamped when partly outside; rejected when NaN or empty |
| Sheet name unknown | `not-found` | — |
| Document still loading or not drawn | `pending` | Resolved when its text arrives |
| Over the limits | `not-found` (reason `limit`) | Reported, not dropped |
| Document changed by editing | (re-resolved) | Citations resolve again against the new text |
| Attachment not in the email | `not-found` (reason `out-of-range`) | — |
| Target inside an attachment the email can't read, or an attachment inside an attachment | `unsupported` / `invalid` | Region, cells and slide targets in attachments are C6C |
| HTML page shown with scripts allowed | `unsupported` (reason `no-text`) | The page is in an opaque-origin frame the viewer can't read (§6.1) |

### 6.1 HTML pages: what the frame may do (C6)

An HTML page is drawn in an `<iframe srcdoc>` after DOMPurify, with a CSP `<meta>` that allows no
scripts, forms, plugins or network fetches other than images and styles the page names. The frame
is sandboxed one of two ways, never both:

- **Default (no scripts):** `sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"`.
  Same-origin lets search and citations read the page and paint highlights in it, as with email
  bodies (C0B). Scripts can't run: the sandbox has no `allow-scripts`, the CSP forbids them, and
  DOMPurify removed them. Forms, plugins, top navigation and meta refresh are blocked by the sandbox.
- **`html.allowScripts`:** `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"`,
  without `allow-same-origin`: the page runs in an opaque origin and can't reach the viewer, its
  storage or its cookies. The viewer can't read it either, so search is off and text citations are
  `unsupported` (`no-text`).

`allow-scripts` with `allow-same-origin` would let the page remove its own sandbox, so the two
are never combined, and the frame is remounted when the option changes. If a link in the page
navigates the frame (to another page of the app's origin, say), the viewer stops reading it as soon
as it is not the `about:srcdoc` document it drew. Page CSS can restyle the highlight pseudo-elements
in its own frame; that changes how a highlight looks, never what the viewer reads or where it goes.

### 6.2 Match quality (C6)

`packages/react/test/fixtures/citation-corpus` holds 367 quotes over eight documents in different
formats (PDF with hyphenation and ligatures, Word, code, JSON, email, notebook, HTML, XML), made by
a deterministic generator (`build.mjs`) from real passages: exact copies, whitespace and line
breaks, typos, punctuation, typographic quotes and dashes, ligatures, case, ellipses, truncation,
paraphrase, swapped words, reformatted numbers, wrong page hints, shifted offsets, and quotes that
are in no document. `citation-corpus.test.ts` resolves them all and fails below its thresholds:
precision 99%, recall 96%, exact matches 98%, no false positives (results on 9 Dec 2026: 100%,
97.5%, 100%, 0). Swapped words and reformatted numbers are the misses (C6B).

## 7. Implementation plan

| Item | What | Size |
| --- | --- | --- |
| **C0** | `extractText` in core for every text format, with per-unit offsets matching `SearchIndex`; tests that compare it with DOM search text per format (contract in §3.1). Follow-ups: C0B (HTML email bodies, done), C0C (chart text in Word and PowerPoint, done), C0G (Excel chart text, done), C0D (Word offsets → pages), C0E (HTML page parity, done), C0F (clicks in HTML email bodies, done; WebKit is C0I) | M |
| **C1** | Types, `citations` prop, controller API (`set`, `goTo`, `next`, `prev`, `active`, statuses), events; the quote and chars resolver (normalisation, prefix/suffix, approximate match in slices or a worker); text highlights through the Custom Highlight API with overlay fallback. PDF, Word, Markdown and text first | L |
| **C2** | Regions: overlay layer per page for PDF (pt and bottom-left origin, rotation, CropBox), images and TIFF (px), Word and PowerPoint pages (fractions) | M |
| **C3** | Cells and slides: Excel and ODS range outline (sheet switch, merges, windowed rows and columns), CSV; PowerPoint slide and shape outline | M |
| **C4** | Adapters: Claude, OpenAI, Gemini, Azure Document Intelligence, Textract; W3C selector converters. Fixtures recorded from each API's documented examples | M |
| **C5** | Citations panel in the sidebar, keyboard and screen-reader support, headless hook `useCitations`, docs page with a live example, playground tab | M |
| **C6** | Remaining formats: email, notebook, HTML, JSON and XML trees, code; an approximate-match quality corpus of 200+ quotes with typos, across formats (done). Follow-ups: C6B (swapped words, reformatted numbers), C6C (non-text targets inside attachments) | M |

Every item ships with:
- behaviour-based Playwright tests (positions, statuses, events; no screenshots);
- unit tests for the matcher;
- a demo page in `apps/demo` with a sample answer and its citations;
- a docs section and a changeset.

Use the react-expert, typescript-pro and playwright-expert skills; review with code-reviewer and security-reviewer before each PR.

## 8. Sources

- [Claude citations](https://platform.claude.com/docs/en-us/build-with-claude/citations): `char_location` (0-based chars), `page_location` (1-based pages, exclusive end), `content_block_location`.
- [OpenAI file search](https://developers.openai.com/api/docs/guides/tools-file-search): `file_citation` with `file_id`, `filename` and `index`. The meaning of `index` is inconsistent ([forum](https://community.openai.com/t/how-to-handle-file-citations-with-the-new-responses-api/1146454)); use `include=["file_search_call.results"]` for the text.
- [Gemini GroundingMetadata](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/reference/rest/v1/GroundingMetadata): `groundingSupports[].segment` (byte offsets) plus `groundingChunkIndices`.
- [W3C Web Annotation Data Model](https://www.w3.org/TR/annotation-model/): TextQuoteSelector, TextPositionSelector, FragmentSelector.
