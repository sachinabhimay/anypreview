# Browser-only Spreadsheet Parsing and Rendering (XLSX/XLSM/XLS/ODS/CSV/TSV) for a React Component Library — state as of Nov 2026

Research date: 2026-11-21. Items marked "(background knowledge, unverified this session)" come from prior knowledge, not a source fetched during this research. The report writer should treat them as lower confidence.

## Parsers: which libraries parse which formats, and which preserve styles?

### Takeaway
SheetJS Community Edition is the only mature MIT/Apache-class parser that covers every target format (XLSX/XLSM/XLS BIFF/ODS/CSV) in the browser. It keeps merges, column and row sizes, hidden state, number formats and hyperlinks, but it does **not** expose cell styles (fonts, fills, borders) in CE. Styles are Pro-only. ExcelJS (MIT) reads rich XLSX styles, but upstream looks inactive (last stable 4.4.0) and it only reads XLSX/CSV. Modern forks such as ExcelTS, @protobi/exceljs and @jsreport/exceljs carry it forward. Calamine-in-WASM wrappers are fast value-only readers with tiny adoption. For fidelity, the likely design is a hybrid: SheetJS for values, structure and legacy formats, plus a style layer from ExcelJS or a fork, or a custom styles.xml reader, for XLSX/XLSM.

### Cited Findings
**SheetJS (package `xlsx`), distribution**
- The npm registry copy is stale. The docs say "the registry is out of date. The latest version on that registry is 0.18.5" and call it a "known registry bug". The authoritative source is the SheetJS CDN, installed with `npm i --save https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. The current version in the docs is 0.20.3. — [SheetJS docs: Frameworks install](https://docs.sheetjs.com/docs/getting-started/installation/frameworks)
- Flag: npm `xlsx@0.18.5` is outdated. Third-party listings still tell people to run `npm install xlsx`, which installs the old version. — [Socket: xlsx](https://socket.dev/npm/package/xlsx/overview/^0.16.1)

**SheetJS, what CE exposes**
- Documented CE features: dates and times, formulae, hyperlinks, cell comments, defined names, number formats, VBA and macros, row properties, column properties, sheet visibility, merged cells, file properties. — [SheetJS docs: Features](https://docs.sheetjs.com/docs/csf/features/)
- Sheet keys: `!ref` (range), `!margins`, `!cols` (level, width, visibility), `!rows` (level, height, visibility), `!merges` (array of ranges), `!autofilter`, `!protect`. — [SheetJS docs: Sheet objects](https://docs.sheetjs.com/docs/csf/sheet)
- Cell fields: `v` holds the raw value, `z` the number format string, and `w` the formatted text. Formatted text is rendered with the embedded SSF library, `XLSX.SSF.format(fmt, value)`. Parsers drop number formats unless you pass `cellNF: true`. Format 14 (`m/d/yy`) is localized by Excel, and the `dateNF` option overrides it. — [SheetJS docs: Number formats](https://docs.sheetjs.com/docs/csf/features/nf)
- **Cell styles are not in CE.** On the SheetJS issue tracker, maintainers say the community edition does not currently support styling, and they point Pro styling questions to sales. — [SheetJS issue #2850](https://git.sheetjs.com/sheetjs/sheetjs/issues/2850)
- Community forks add styling, mainly on the write side. `xlsx-js-style` is described as "SheetJS Community Edition plus Basic Cell Styles", with style objects for fill, font and similar properties. — [xlsx-js-style](https://github.com/gitbrent/xlsx-js-style) / [docs](https://gitbrent.github.io/xlsx-js-style)

**ExcelJS (MIT)**
- License is MIT. — [GitHub exceljs/exceljs](https://github.com/exceljs/exceljs)
- Maintenance: Snyk rates upstream as inactive, with no commits in 6 months and the last release about 2 years earlier. Cloudsmith shows 4.4.0 as the last stable release. These pages may lag, so check them again. — [Snyk advisor](https://snyk.io/advisor/npm-package/exceljs); [Cloudsmith](https://cloudsmith.com/navigator/npm/exceljs)
- Maintained forks:
  - `@protobi/exceljs` 4.4.0-protobi.9 (Feb 2026), described as getting active security maintenance. — [pkgstats @protobi/exceljs](https://www.pkgstats.com/pkg:@protobi/exceljs)
  - `@jsreport/exceljs` 1.1.0 (24 Nov 2025). — [Snyk @jsreport/exceljs](https://security.snyk.io/package/npm/%40jsreport%2Fexceljs)
- **ExcelTS (`@dnl-fm/excelts`)** is a TypeScript fork of ExcelJS. It is ESM-only, has minimal dependencies and runs in browsers on native APIs (Uint8Array, TextEncoder, Web Crypto). Its own comparison claims a 289 KB bundle against 2.1 MB for ExcelJS (vendor claim). — [JSR @dnl-fm/excelts](https://jsr.io/@dnl-fm/excelts)
- `@cj-tech-master/excelts` is a different, unrelated zero-dependency TS toolkit (Excel, Word, Formula, PDF, CSV and more). It lists Chrome 89+, Firefox 102+ and Safari 14.1+. — [jsDelivr README](https://cdn.jsdelivr.net/npm/@cj-tech-master/excelts@10.2.0/README.md). The GitHub repo `cjnoname/excelts` now links a "Migrating from @cj-tech-master/excelts" guide to a project called documonster (Apache-2.0, v0.27.0). This suggests a rename or rebrand in 2026. — [GitHub cjnoname/excelts](https://github.com/cjnoname/excelts); its v5.0.0 release is tracked at [newreleases.io](https://newreleases.io/project/github/cjnoname/excelts/release/v5.0.0)
- A security advisory mentions "Exceljs-hardened 5.0.0" as a patched alternative. I did not verify this package. — [secnews.gr](https://www.secnews.gr/en/727845/exceljs-hardened-asphalt-xlsx/)

**Rust/WASM (calamine)**
- `xlsx-wasm-parser` v0.1.2 is a WASM wrapper over the Rust calamine crate for browser and Node. Its API includes `getAllRows` and `getParsedRows`. It needs bundler WASM support (vite-plugin-wasm, or webpack experiments), and usage is tiny (about 100 downloads). — [npm xlsx-wasm-parser](https://npmjs.com/package/xlsx-wasm-parser); [socket.dev](https://socket.dev/npm/package/xlsx-wasm-parser)
- `basic-xlsx-reader` is another calamine wasm binding, classified "not popular". — [socket.dev basic-xlsx-reader](https://socket.dev/npm/package/basic-xlsx-reader)
- Related: `wasm-xlsxwriter` is a write-only Rust/WASM option from estie. — [GitHub estie-inc/wasm-xlsxwriter](https://github.com/estie-inc/wasm-xlsxwriter)

**Comparison pointer**
- npm-compare has an exceljs vs xlsx vs xlsx-populate comparison. It notes that writing styled files often needs SheetJS Pro or raw XML workarounds. — [npm-compare](https://npm-compare.com/exceljs,xlsx,xlsx-populate)

### Inferences
- **Style-fidelity matrix (background knowledge, unverified this session):**
  - **ExcelJS read:** gives per-cell `font`, `fill` (pattern and gradient), `border`, `numFmt` and `alignment`. It also exposes merges, column widths, row heights, hidden rows and columns, `worksheet.views` (frozen panes), conditional formatting rules, data validations, hyperlinks, formula plus cached `result`, and images (`getImages()` with anchors).
    - Not supported: charts (dropped on read), legacy XLS, and ODS.
    - Theme colors arrive as `{theme, tint}` and must be resolved against theme1.xml yourself.
  - **SheetJS CE:** gives values, `z`/`w`, merges, `!cols`/`!rows` (wpx/wch/hpx/hpt, hidden), hyperlinks, comments, formulas (`f`) with cached values, and the XLS/ODS/XLSB/Numbers formats.
    - Not supported: fonts, fills, borders, alignment, conditional formatting, images and charts.
    - Frozen panes are limited: CE exposes `wb.Workbook.Views` only, not per-sheet pane splits.
  - **xlsx-populate:** has a style read API but is effectively unmaintained.
  - **read-excel-file:** values and schema mapping only, no styles. It is fine for data import, not for visual fidelity.
  - **calamine:** values, dates and formulas text only, no styles.
- Recommended stack for a fidelity-oriented viewer:
  - SheetJS CE (vendored from cdn.sheetjs.com, Apache-2.0) as the universal reader and for XLS, ODS and CSV.
  - For XLSX/XLSM, a style pass using an ExcelJS fork, or a small custom reader of `xl/styles.xml` + `theme1.xml` + `sheetN.xml` (`<sheetViews>`, `<conditionalFormatting>`, `<dataValidations>`, drawings) on top of a zip lib such as fflate.
  - A custom reader avoids ExcelJS's large bundle.
- Legacy XLS (BIFF8) styling: none of the open libraries surveyed exposes BIFF XF records as styles. Expect values plus number formats only for XLS in CE.
- XLSM: same as XLSX for rendering. SheetJS can preserve the VBA blob (`bookVBA`). Macros should never execute.

### Gaps
- No primary source confirms ExcelJS's exact latest npm version or date (npm returned 403). Bundlephobia sizes for xlsx 0.20.3, exceljs and the forks were not fetched. The 2.1 MB ExcelJS figure is a fork's own claim.
- I found no official SheetJS page listing exactly which style properties Pro exposes, and no public pricing.
- I did not verify xlsx-populate, read-excel-file or @zurmokeeper/exceljs maintenance in this session.
- calamine's own release notes, including any newer format or style exposure, were not checked.

## Number formats, dates, formulas, charts, images, validation, hyperlinks

### Takeaway
Use SheetJS's SSF (bundled with SheetJS) to render `z` format codes into display text. Show cached formula values by default; a read-only viewer needs no formula engine. HyperFormula is GPLv3 or commercial, which is a licensing hazard for a component library. Charts are the weakest area: no open-source browser library surveyed renders embedded Excel charts faithfully.

### Cited Findings
- SSF renders format strings (ECMA-376 18.8.31) with `XLSX.SSF.format`. Date-ness is inferred from tokens (`Y M D H S [h]`). `dateNF` overrides format 14. — [SheetJS docs: Number formats](https://docs.sheetjs.com/docs/csf/features/nf)
- SheetJS CE documents formulae, hyperlinks, comments, defined names and VBA as features. — [SheetJS docs: Features](https://docs.sheetjs.com/docs/csf/features/)
- Univer's open-source sheets include formulas, data validation, conditional formatting, hyperlinks, comments and floating images. — [GitHub dream-num/univer](https://github.com/dream-num/univer)
- FortuneSheet supports built-in formulas, images, comments, data validation, conditional formatting and freezing. — [GitHub ruilisi/fortune-sheet](https://github.com/ruilisi/fortune-sheet)

### Inferences
- Background knowledge, unverified this session:
  - HyperFormula is dual-licensed GPLv3 or commercial (Handsontable). Formula.js / @formulajs/formulajs is MIT but is only a function library, with no dependency graph.
  - For a viewer, cached values (`<v>` in the sheet XML) are sufficient. Evaluation matters only if editing is added later.
- Conditional formatting has to be evaluated client-side: color scales, data bars, icon sets and cellIs/expression rules. Only ExcelJS, Univer and FortuneSheet carry the rules, and SheetJS CE does not.
- Charts: one practical path is to parse `xl/charts/chartN.xml` (DrawingML) into a chart lib such as ECharts or Chart.js, or to show a placeholder. Univer's chart support is in its commercial tier (background knowledge, unverified).
- Images: read `xl/drawings/drawingN.xml` anchors plus the `xl/media/*` blobs and position them as overlays at cell anchors.

### Gaps
- HyperFormula's current (2026) license terms and version were not fetched.
- No source was found for a maintained, open-source, browser-side Excel chart renderer.

## Full spreadsheet UI components: fidelity, license, size, rendering mode, viewer suitability

### Takeaway
- **Univer** (Apache-2.0, canvas, React 18/19) has the highest-fidelity open engine. But its official XLSX import/export is commercial and needs a backend. Browser-only import relies on community converters such as `@zwight/luckyexcel`.
- **FortuneSheet** (MIT, React, DOM-based, with the FortuneExcel import plugin) is the simplest fully-open Excel-like viewer.
- **Glide Data Grid** (MIT, canvas, millions of rows, merged-cell spans) is the best open base for a custom high-fidelity read-only renderer.
- **Handsontable** is non-commercial-only unless paid. AG Grid's advanced features are paid. **x-spreadsheet** has moved to wolf-table.

### Cited Findings
**Univer**
- Open-source packages are Apache-2.0. Commercial SDK modules are licensed separately, and their evaluation tier is freemium with watermarks and feature limits. — [GitHub dream-num/univer](https://github.com/dream-num/univer)
- XLSX import/export "uses the separately distributed file-conversion capabilities" and is under the commercial Server SDK. — [GitHub dream-num/univer](https://github.com/dream-num/univer)
- Rendering is a canvas rendering and layout engine. It supports React 18 and 19, with minimal support for 16.9+ and 17. Call `univer.dispose()` on unmount. — [GitHub dream-num/univer](https://github.com/dream-num/univer)
- Official import/export APIs "require a conversion backend". The packages are `@univerjs-pro/exchange-client` and `@univerjs-pro/sheets-exchange-client`, with methods `importSheetToSnapshotAsync` (returns `IWorkbookData`) and `importSheetToUnitIdAsync`. Imports cover xls, xlsx, csv and tsv. — [Univer docs: Import & export](https://docs.univer.ai/guides/sheets/features/import-export)
- The zh-CN docs suggest parsing with an open-source XLSX library and loading the result through the Facade API when no backend is available. — [Univer docs zh-CN](https://docs.univer.ai/zh-CN/guides/sheets/features/import-export)
- Community browser-side converters:
  - `@zwight/luckyexcel` provides `transformExcelToUniver` and covers styles, borders and comments. — [socket.dev @zwight/luckyexcel](https://socket.dev/npm/package/@zwight/luckyexcel)
  - `@mertdeveci55/univer-import-export` is another wrapper. — [unpkg README](https://app.unpkg.com/@mertdeveci55/univer-import-export@0.2.1/files/README.md)
- The original Luckyexcel converts xlsx to Luckysheet format and does not support .xls. — [GitHub mengshukeji/Luckyexcel](https://github.com/mengshukeji/Luckyexcel)

**FortuneSheet**
- MIT license. It originated from Luckysheet and is being rewritten in TypeScript, with a mostly Luckysheet-compatible data model.
- Uses native React/Vue plus immer and DOM. It is pre-1.0, and the API may change.
- Ships the `@fortune-sheet/react` `Workbook` component. The FortuneExcel plugin handles xlsx import and export.
- Features: styles, borders, merges, hide, filter, images, comments, data validation, conditional formatting, freeze.
- Activity: 982 commits, 75 open issues.
- Source: [GitHub ruilisi/fortune-sheet](https://github.com/ruilisi/fortune-sheet)

**Glide Data Grid**
- MIT. A canvas-based data grid that supports "millions" of rows with lazy cell rendering.
- The team moved off DOM virtualization because of scroll performance, and custom renderers must use canvas. Supports React 16–19 and merged cells.
- Source: [GitHub glideapps/glide-data-grid](https://github.com/glideapps/glide-data-grid)

**x-spreadsheet / x-data-spreadsheet**
- MIT. The project says it "has been migrated to @wolf-table/table". — [kandi x-spreadsheet](https://kandi.openweaver.com/javascript/myliang/x-spreadsheet); [repositorystats](https://repositorystats.com/myliang/x-spreadsheet)

**Jspreadsheet CE v5**
- MIT. Pro (Base and Premium) needs a license. — [Jspreadsheet CE README](https://raw.githubusercontent.com/jspreadsheet/ce/master/README.md); [bestofjs](https://bestofjs.org/projects/jspreadsheet)

**Handsontable**
- The free key `'non-commercial-and-evaluation'` allows only non-commercial use such as teaching, research and evaluation. Commercial use needs a paid key, and the newer license treats public offices as commercial use. — [Handsontable software license](https://handsontable.com/docs/software-license/); [license key](https://handsontable.com/docs/license-key/); [non-commercial license PDF v5](https://handsontable.com/static/licenses/non-commercial/v5/handsontable-non-commercial-license.pdf)
- Handsontable dropped its open-source license in favor of a non-commercial license. — [Handsontable blog](https://handsontable.com/blog/?p=1263)

### Inferences
Background knowledge, unverified this session:
- **AG Grid:** Community is MIT and DOM-virtualized. Row and column spanning and Excel export are Enterprise (commercial) features. It is a poor fit for Excel-fidelity rendering such as borders per cell edge and merged regions.
- **RevoGrid:** MIT, web-component/virtual-DOM based, with a React wrapper. Some advanced plugins are in a Pro tier.
- **react-data-grid (adazzle):** MIT and DOM-virtualized. It has column spans and rowspans in recent versions. It is lightweight but has no Excel styling model.

Viewer suitability:
- For a component library aiming at high Excel fidelity, read-only, browser-only and permissively licensed, the realistic options are:
  - (a) Univer OSS as the renderer, plus a community or own XLSX-to-`IWorkbookData` converter. Heavy bundle, but the closest Excel look.
  - (b) FortuneSheet + FortuneExcel. Simpler, but DOM-based and pre-1.0.
  - (c) A custom canvas renderer, or Glide Data Grid with custom draw callbacks, driven by your own parsed style model. Most control and smallest footprint.
- Option (c) is the most efficient for 100k+ rows. Full editor suites ship editing chrome a viewer doesn't need.
- Avoid Handsontable and HyperFormula in an MIT/Apache library distribution unless commercial licenses are acceptable.

### Gaps
- No bundle-size numbers were gathered for Univer, FortuneSheet, Glide or the others (bundlephobia was not fetched).
- Univer and FortuneSheet latest version numbers and dates weren't shown on the fetched pages.
- AG Grid, RevoGrid and react-data-grid were not verified this session.
- No head-to-head fidelity benchmark (render vs Excel screenshot diff) was found.

## CSV/TSV: PapaParse, d3-dsv, encoding, very large files

### Takeaway
PapaParse remains the default choice. It offers worker mode, row- or chunk-streaming for local files (10 MB default chunks) and delimiter auto-detection, but it does no encoding sniffing: you must pass `encoding` or decode yourself. d3-dsv is smaller and faster for in-memory strings but has no streaming or detection.

### Cited Findings
- **Worker mode:** `worker: true` keeps the page responsive but "may be slightly slower". `pause()` and `resume()` are unavailable in a worker. — [PapaParse docs](https://www.papaparse.com/docs)
- **Streaming:**
  - `step` runs per row and `chunk` per chunk. Don't use both at once.
  - Streamed results don't reach `complete`.
  - `Papa.LocalChunkSize` defaults to 10 MB and `RemoteChunkSize` to 5 MB.
  - Source: [PapaParse docs](https://www.papaparse.com/docs)
- **Delimiter auto-detection:** used when `delimiter` is blank. It guesses from `delimitersToGuess`, which defaults to comma, tab, pipe, semicolon, and the ASCII record and unit separators, and falls back to comma. `preview` doesn't limit detection. — [PapaParse docs](https://www.papaparse.com/docs)
- **Encoding:** the `encoding` option for local files must be one the FileReader API supports. The default is empty, which means UTF-8. — [PapaParse docs](https://www.papaparse.com/docs)
- **SheetJS:** can also read CSV, and offers `XLSX.stream.to_csv` for output. — [SheetJS docs: Worker demo](https://docs.sheetjs.com/docs/demos/bigdata/worker)

### Inferences
- Encoding detection: BOM check, then try `TextDecoder('utf-8', {fatal:true})`, then fall back to windows-1252 or a jschardet-style detector for legacy files. `TextDecoder` supports most legacy encodings, such as Shift_JIS and GBK, natively in browsers. (Background knowledge, unverified.)
- For huge CSVs (hundreds of MB):
  - Parse in your own worker using `chunk`, and accumulate into column-oriented typed arrays or a string table rather than an array of objects.
  - Post batches to the main thread, or keep the data in the worker and serve viewport windows on request.
- d3-dsv is ISC-licensed, small, and has `autoType`. It is useful for sniffed, already-decoded small or medium inputs. (Background knowledge, unverified.)

### Gaps
- No 2025–2026 benchmark comparing PapaParse, d3-dsv and SheetJS CSV throughput was retrieved.
- PapaParse's latest version and maintenance cadence were not checked.

## Efficiency: workers, transferables, lazy sheet parsing, dense mode, 100k+ rows, canvas vs DOM

### Takeaway
- Parse in a Web Worker and transfer the ArrayBuffer in.
- Use SheetJS `dense: true` for large sheets, plus `sheets:`/`bookSheets:` to parse lazily.
- Return compact, viewport-friendly structures rather than full JSON.
- For rendering 100k+ rows with rich formatting, canvas grids (Glide, Univer) beat DOM virtualization.

### Cited Findings
- **SheetJS worker pattern:**
  - Load via `importScripts` or an ES module worker, then fetch, parse and convert inside the worker and `postMessage` only the result.
  - Use `FileReaderSync` in workers.
  - `XLSX.writeFile` doesn't work in workers.
  - Examples use `XLSX.read(ab, {dense: true})`.
  - Source: [SheetJS docs: Web Workers](https://docs.sheetjs.com/docs/demos/bigdata/worker)
- **Example sizes and batching:**
  - A 300,000-row XLSX is about 20 MB, and its CSV about 10 MB.
  - A `large_strings.xls` is about 56 MB.
  - Stream batching defaults to 1000 rows. Batch output under 500 MB to avoid browser string-length limits.
  - Source: [SheetJS docs: Web Workers](https://docs.sheetjs.com/docs/demos/bigdata/worker)
- **Dense vs sparse:** dense mode stores `sheet["!data"][R][C]`. Sparse is better for small sheets in old environments, and dense uses less memory for very large sheets in modern browsers. — [SheetJS docs: Sheet objects](https://docs.sheetjs.com/docs/csf/sheet)
- **Canvas vs DOM:** Glide moved from DOM virtualization to canvas for scroll performance, claiming millions of rows. — [GitHub glideapps/glide-data-grid](https://github.com/glideapps/glide-data-grid). Univer also uses a canvas rendering engine. — [GitHub dream-num/univer](https://github.com/dream-num/univer)

### Inferences
- **Transfer the input:** call `worker.postMessage({buf}, [buf])` to move the input bytes at zero copy. The output (cell objects) isn't transferable. Either:
  - serialize to columnar typed arrays plus a shared-string table and transfer those, or
  - keep the workbook in the worker and answer `getRange(r0, r1, c0, c1)` requests (RPC via Comlink).
- **Lazy parse:** SheetJS `XLSX.read(data, {bookSheets: true})` lists sheets cheaply, and `{sheets: ["Name"]}` parses one sheet. The zip is still inflated, but cell parsing is per sheet. These options exist in the SheetJS parse options (background knowledge, unverified this session). Also use `sheetRows` for previews.
- **Memory:** SheetJS cell objects (`{t, v, w, z}`) cost roughly 100+ bytes each, so 100k rows × 20 columns means several hundred MB in sparse mode. Dense mode plus omitting `cellText`/`cellNF` when unneeded cuts this. These are estimates, not measured.
- **Style-deduplication model:** keep a style table indexed by XF id, not per-cell style objects. This mirrors Excel's styles.xml and keeps memory flat.
- **Rendering:** DOM virtualization (react-window, react-data-grid, AG Grid Community) is fine up to moderate column counts with simple styles. Per-cell borders, merges and wide sheets favor canvas.
- **Accessibility:** canvas needs an ARIA or hidden-DOM layer for accessibility and text selection.

### Gaps
- No published 2025–2026 benchmark of SheetJS vs ExcelJS vs calamine-wasm parse time and memory on 100k+ row files was found.
- No measured data was found on structured-clone cost for large workbook outputs.
