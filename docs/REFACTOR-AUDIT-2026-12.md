# Refactor and efficiency audit — December 2026

Scope:
- `packages/core`: 23.0k lines in 87 files (15.5k in November);
- `packages/react`: 24.2k lines in 144 files (11.2k);
- the bundle a consumer downloads, and the cost of opening big files.

This repeats [the November audit](REFACTOR-AUDIT.md) now that the code has doubled. It is a write-up with numbers and a plan. The refactors are plan items; only small fixes with tests are in this change.

Status: ✅ fixed in this change · ➖ left as is (reason given) · → plan item.

## How it was measured

Every number here can be re-run:

| What | Command | Notes |
| --- | --- | --- |
| Lint, every category | `npx oxlint packages -A all -D correctness -D suspicious -D perf -D pedantic` | oxlint 1.96. The CI config (correctness plus the hook rules) stays clean. |
| Stricter compiler flags | `npx tsc -p packages/<pkg> --exactOptionalPropertyTypes true` (and the other flags) | TypeScript 7.0.2. |
| Size, duplication, imports, exports | `npm run audit:static` (`--loose` also finds renamed copies; `--json`) | New: [`scripts/audit/static.mjs`](../scripts/audit/static.mjs), plain Node, no dependencies. jscpd, madge and knip would have been fetched through `npx`, which this environment does not allow, so the scanner is our own. |
| What the bundle is made of | `npm run audit:bundle` (`--why core/dist/pptx/parse` prints the import chain to a module; `--dump dir` writes the chunks; it also reports what the lazy chunks' names cost in `base`) | New: [`scripts/audit/bundle.mjs`](../scripts/audit/bundle.mjs). It bundles the same consumer app as `npm run size` and splits each chunk by source through the source maps. |
| Bundle sizes | `npm run size` | Each unit gzip-9 and brotli-11, as CI checks them. |
| Cost of opening big files | `npm run bench:efficiency` | New: [`benchmarks/efficiency.mjs`](../benchmarks/efficiency.mjs). Playwright with Chromium: paint timing, first content, idle, peak heap, long tasks, bytes loaded. See [benchmarks](benchmarks.md#efficiency-baseline). |

The machine was an Apple M5 laptop (10 cores, 16 GB). Another session ran a SonarQube scan in Docker during the browser runs (load average 3–4). Each figure is the median of 3 runs after a warm-up, and benchmarks.md lists the spread. The spread was within 5% except where noted.

**Overall:** the code is still in good shape for its size. Duplication is low:
- exact copies are 0.3% of significant lines;
- copies with renamed identifiers are 1.5%.

The import graph has no cycles. There are no `any`, no `@ts-ignore` and no TODOs. The hot spots are three:
- **Efficiency.** The `base` bundle carries every core parser through the `@anypreview/core` barrel. Fixing that halves it, and it sits exactly at its budget today. Separately, the viewer joined the whole text of big documents on every load.
- **Hook hazards.** A class of update loops behind IMG-ROT can still happen.
- **Three components that keep growing.**

## Efficiency

### What opening a big file costs

The efficiency baseline, after this change's fix (M2). Code loaded is uncompressed, from a local server.

| File | First content | Total load | Peak JS heap | Long tasks (longest) | Code loaded |
| --- | ---: | ---: | ---: | --- | ---: |
| Excel, 100,000 rows (4.8 MB) | 1,148 ms | 1,149 ms | 56 MB | 0 | 1.1 MB, of it the parse worker 284 KB |
| PDF, 500 pages (2.3 MB) | 414 ms | 414 ms | 11 MB | 0 | 2.3 MB, of it the pdf.js worker 1.1 MB |
| Word, 343 pages (34 KB) | 671 ms | 671 ms | 55 MB | 1 (102 ms) | 828 KB |
| PowerPoint, 300 slides (278 KB) | 354 ms | 354 ms | 13 MB | 0 | 775 KB |
| CSV, 1,000,000 rows (49.6 MB) | 1,229 ms | 1,235 ms | 251 MB | 2 (116 ms) | 1.0 MB, of it the parse worker 284 KB |
| JSON, 100,000 records (15.1 MB) | 714 ms | 715 ms | 108 MB | 1 (161 ms) | 1.0 MB, of it the parse worker 284 KB |

Before M2, the same build without the fix measured:
- CSV: 1.5–1.6 s to first content, 1.9–2.0 s total, **1,219 MB** peak heap, a 400–430 ms task;
- Excel: 1.7 s to first content, 188–196 MB heap, a 451 ms task.

The suite's 7 December baseline had 253 MB for this CSV, so the regression came with the citations work: the paint effect is from C1 (#36), the re-measure effect from C5C (#59).

What the numbers say:
- Paged formats (PDF, Word, PowerPoint) are flat with size.
- Spreadsheets and big data files are bound by the parse and by copying the model to the page.
- Main-thread heap is the data itself: 6,000,000 CSV cells are about 250 MB of strings.
- React rendering is not where the time goes. Scrolling stays at 60 Hz in every format: the suite's p95 frame is 17 ms. This is PF4's evidence.

Row and column changes (XE1E): the restructured workbook is re-read in place on the main thread. `openXlsx` plus the first sheet of the 100,000-row file takes **0.68–0.74 s** in Node on this machine, 5 runs. Each insert or delete at that size therefore blocks for about 0.7 s, 3.5 times the spec's 200 ms.

### What the bundle is made of

`npm run size`, gzip, on main at `d4a3b62`:

| Unit | gzip | What is in it |
| --- | ---: | --- |
| `base` | **127.8 kB** (130,899 B of a 130,900 B budget) | `<DocViewer>`, toolbar, controller, detection. Also every core parser: PowerPoint, Excel, DrawingML shape presets, metafiles, charts, conditional formats, formulas, Word and Excel editing. See M1. |
| `pdf` | 494.9 kB | pdf.js: the worker (366 kB) and the page library (132 kB). Our code is 8 kB. |
| `code` | 117.7 kB | The Shiki highlighter (66 kB: TextMate engine, Oniguruma-to-ES, hast) and its worker (54 kB). Grammars load per language and are not counted. |
| `markdown` / `notebook` | 115.0 / 116.9 kB | markdown-it, DOMPurify and entities (53 kB), plus the Shiki highlighter (66 kB), loaded even when no fenced code block exists. |
| `parse.worker` | 98.9 kB | Every parser: RTF 29k, Word 21k, shape presets 21k, PowerPoint 17k, ODT 12k, metafiles 12k… (minified bytes). A CSV opened in it uses about 2 kB of that. See PF2. |
| `docx` | 64.0 kB | The renderer (21 kB). Its parser chunk always holds the Word, RTF and ODT parsers (25 kB, of which RTF and ODT are 54%). See PF3. |
| `xlsx` | 40.9 kB | The renderer (22 kB, of which `XlsxRenderer.tsx` is 32 kB minified). The spreadsheet parsers are in `base` today. |

**`base` today, by area (minified):**

| Area | Size |
| --- | ---: |
| core parsers and helpers | 190.8 kB |
| viewer UI | 32.5 kB |
| core editing | 23.2 kB |
| controller | 19.7 kB |
| other react | 17.7 kB |
| core detection | 16.0 kB |
| fflate | 14.9 kB |
| messages | 9.9 kB |
| citations | 4.5 kB |

**Why the parsers are in `base`** (`npm run audit:bundle -- --why core/dist/pptx/parse`):

```
scripts/bundle-size/entry.js → react/dist/index.js → react/dist/DocViewer.js
  → @anypreview/core (index.js, the barrel) → core/src/pptx/parse.ts
```

`DocViewer` needs only `detect`, `fingerprint`, `loadSource` and the decryption checks, and it imports them from the barrel. The barrel statically reaches every parser. A bundler places a module that is statically reachable from the entry in the entry chunk, and the lazily loaded renderers then import it from there. `sideEffects: false` does not help: tree-shaking only removes code nobody uses, and the parsers are used, by the lazy chunks.

**The experiment.** Rewriting react's dist so each import names the core module that defines it, then running `npm run size`, gives:

| Opening… | Today: `base` + format, gzip | With narrow imports |
| --- | ---: | ---: |
| `base` alone | 127.8 kB | **62.0 kB** |
| CSV | 134.3 kB | 68.5 kB |
| JSON | 134.4 kB | 68.7 kB |
| Picture | 133.6 kB | 78.9 kB |
| PowerPoint | 154.2 kB | 128.7 kB |
| Excel | 168.7 kB | 162.5 kB |
| Word | 191.8 kB | 167.6 kB |
| Markdown | 242.8 kB | 177.3 kB |
| Code | 245.5 kB | 180.0 kB |
| PDF | 622.7 kB | 557.2 kB |

Every format gets smaller, and editing code (`@anypreview/core/edit`) leaves `base` too. The per-format units grow because the parsers they use move out of `base` into them; the size budgets need regenerating once. `base` after the experiment is mostly:
- the viewer UI (31 kB minified);
- the controller (21 kB);
- detection (16 kB);
- fflate, for looking inside zip files (15 kB);
- decryption (12 kB, needed only for protected files);
- messages (10 kB).

## Findings

### Major

| # | Finding | Fix | Status |
| --- | --- | --- | --- |
| M1 | **`base` carries every core parser** (see above), and is at its budget to the byte: any change that touches `base` fails CI. | Core gets subpath entries per area (`@anypreview/core/detect`, `/xlsx`, `/docx`, …), and react imports only from them, with a lint rule against the root barrel inside `packages/react`. Measured: `base` 127.8 → 62.0 kB gzip, and every format smaller to open. | → PF5 (P1, M) |
| M2 | **The viewer joined the whole text of indexed documents on every load, with no citations.** Two effects in `viewer/citations.ts` called `source()` before checking for citations. For renderers that report a search index (CSV, code and logs, sheets), `source()` reads every block and joins them. A 1,000,000-row CSV made about 1 GB of garbage, peaked at 1.2 GB of heap and blocked for 400 ms. | The effects check for citations first. New browser test `tests/visual/index-text.spec.ts` (CSV and log, all three browsers) records the longest string any `join` makes. It fails without the fix: the whole 8 MB file was joined. Measured: CSV heap 1,219 → 251 MB and total load 1.9 → 1.2 s; Excel 100k rows heap 188 → 56 MB with no long task. | ✅ |
| M3 | **With citations, the joined text is rebuilt on every paint.** The paint effect runs on each scroll-driven `version`, active change and zoom, and `indexText` builds the document's text each time: 50 MB for the large CSV. | Cache the text per search index (a `WeakMap` keyed by the index, dropped when the renderer reports a new one), or let `SearchIndex` say when its text changed. | → PF8 (P1, S) |
| M4 | **Update loops through `onInfo` (the IMG-ROT class).** Renderers report to the shell with `onInfo({ … })` in effects; there are 68 calls. The shell merges with `setInfo((prev) => ({ ...prev, ...next }))`, which always makes a new object, even when every value is the same. So any renderer effect that reports on each render loops. #73 fixed the picture case; the pattern remains in every renderer. | Return `prev` when every reported value is `Object.is`-equal (a pure `mergeInfo`, unit tested). Also add a browser check that no format logs "Maximum update depth" while opening, zooming and turning. It touches `base`, so it comes after PF5. | → RA3 (P1, S) |
| M5 | **Three components keep growing.** `SheetGrid` in `XlsxRenderer.tsx` is one 1,073-line function. The file has 1,699 lines and 48 hook lines, up from the 840-line component in November. `DocxRenderer` is a 476-line function and `useCitationsState` a 450-line hook. Most effect-dependency findings (below) are in these three. | Split `SheetGrid` into hooks the way M3 of November split the file: selection and keyboard, in-cell editing, scrolling and windows, drawings and comments, header menus. Each becomes a module with unit tests where it is pure. No behaviour change. Then the same for `useCitationsState`: resolve, paint, regions, keyboard. | → RA5 (P2, L) |
| M6 | **One parse worker holds every parser** (98.9 kB gzip). A CSV or JSON file of 512 KB or more downloads the RTF, Word, PowerPoint and ODF parsers to use about 2 kB of them. | One worker per parser group (`csv`, `json`, `sheet`, `word`, `slides`), each self-contained, so consumer bundlers need not follow dynamic imports inside a pre-built worker. Shared helpers (XML, zip) repeat across workers, but only one loads per document. | → PF2 (P1, S-M; numbers added) |

### Minor

| # | Finding | Fix | Status |
| --- | --- | --- | --- |
| m1 | The Word renderer's parser chunk always holds the RTF and ODT parsers (54% of the 25 kB chunk). The reason is that `PARSERS.docx` sniffs `{\rtf` instead of the renderer asking by kind. | Ask by kind; one parser group per kind. Saves about 13 kB gzip when opening `.docx`. | → PF3 (P1, S; numbers added) |
| m2 | Markdown and notebooks load the 66 kB (gzip) Shiki highlighter even when the document has no fenced code. | Load the highlighter the first time a code block needs it, as the code renderer does for grammars. | → PF7 (P2, S) |
| m3 | Decryption code is in `base` (`office/decrypt`, `crypto/hash`, `cfb/reader`: 11.5 kB minified), although only protected files use it. `isEncryptedOffice` is cheap; `decryptOffice` is not. | Load decryption with the password form. | → PF6 (P2, S) |
| m4 | Four worker clients repeat the same start-up, pending-map and fall-back-in-place code: parse, highlight, citation matching and pdf.js. In November there were two, so n8's "not simpler yet" no longer holds. | One small `workerClient(create, onMessage)` helper; the protocols stay their own. | → RA4 (P2, S) |
| m5 | `EditSession<…>` is cast through `unknown` three times to fit `RendererInfo.editor` (CSV, PDF, `useEditingSession`). `as unknown as` appears 14 times in all; 2 are the worker `self` casts (n1). | Give `RendererInfo.editor` a non-generic `AnyEditSession` interface that every session satisfies. | → RA7 (P2, S) |
| m6 | Three `console.error` calls in `viewer/citations.ts` bypass the one `warn` helper (November's m3). | Use `warn`. It is in `base`, so it goes with RA3. | → RA3 |
| m7 | The core root entry exports 153 values and 62 types, including internals: `parseXml`, `OpcPackage`, `xmlPath`, `presetNames`, `MAX_ROWS`, the XLSX table helpers. It also renames on export (`resolveDrawingColor`, `jsonSearchText`, `FormulaScalar`). Each of these is API to keep stable after 1.0. | Decide the public surface before REL1, alongside PF5's subpath entries: the root keeps what applications use, and renderer helpers move to subpaths marked internal. | → RA6 (P2, M) |
| m8 | 18 exported values are used only inside their own file (for example `formatRef`, `shiftRef`, `translateRef`, `DEFAULT_SHORTCUTS`, `editOptions`, `paintRegions`). 56 exported types are unused elsewhere, mostly props types. 18 exports are used only by tests, which is fine. | Drop `export` from the 18 values. One alias, `formulaToNumber`, was dead outright and is removed here. | ✅ alias; rest → RA7 |
| m9 | Duplicated blocks found by `audit:static --loose`:<br>• `HeaderMenu` and `StatusBar` share 27 lines of popup placement and dismissal;<br>• the two shifts in `xlsx/refs.ts` repeat 17 lines;<br>• the Word and PowerPoint renderer prologues share 13 lines;<br>• `parse.ts` and `citations/resolve.ts` share their worker set-up (m4). | A `usePopover` hook for the two Excel menus; one shift with an axis parameter. The rest is covered by m4. | → RA7 |
| m10 | The React Compiler's `exhaustive-effect-dependencies` rule (advisory; not enabled) flags 71 effects. 39 have only extra dependencies, mostly deliberate re-run triggers (`version`, `scale`). 21 have missing ones and 11 both; the 39 `exhaustive-deps` suppressions sit on many of the same lines. The suppressions and a sample of the rest were read. The risky shapes are an effect that calls a function hiding a whole-document cost (M2, M3), and one that reports to the shell on every render (M4). The sample showed no other stale-closure bug. Read-only to editable switches (`if (!writable) commit()`) use the same render's closure and are safe. | ➖ Covered by M2–M5. Enabling the rule needs the React Compiler's model. | ➖ |
| m11 | **`base`'s size moves when a lazy chunk changes.** The entry chunk names every lazy chunk it can load (the renderers, parser groups and editing chunks) by content-hashed file name. Measured with `npm run audit:bundle`: 28 names, 1.0 kB raw. The hashes alone are **454 B** of `base`'s gzip, and the names whole are 662 B. A change to any renderer or parser changes its hash, so `base` moves by 10–20 B gzip with no change of its own. That is why #77 failed the check with 1 B of headroom. Options: (a) the size check compresses with each hash replaced by a fixed placeholder of the same length, so name lengths still count but their randomness does not; (b) a separate manifest chunk, which `base` would still load at start, so it saves nothing and adds a request; (c) shorter or stable names, which a consumer's bundler decides, not us, so this would only change what we measure. Recommended: (a). PF5 does not change the number of names much (the parser groups stay lazy). | → SIZE2 (P1, from #77) |

### Nits

| # | Finding | Status |
| --- | --- | --- |
| n1 | `exactOptionalPropertyTypes` now gives 225 errors in core and 363 in react (406 together in November); `noPropertyAccessFromIndexSignature` gives 115 and 322. `noUncheckedSideEffectImports`, `allowUnreachableCode: false` and `allowUnusedLabels: false` are clean. | ➖ As in November: worth it file by file as code is touched, not as a sweep. |
| n2 | `no-unmodified-loop-condition` flags 8 loops (`while (alive)` in the PDF and TIFF renderers, zip and TIFF readers). The variables change in cleanup closures or in the loop's callee. | ➖ False positives. |
| n3 | 3,399 diagnostics with every oxlint category on. Most are style rules the project does not follow: `react-in-jsx-scope` 953, unicode regex flags 454, explicit length checks 252, function length 201. | ➖ Not adopted. Function length is tracked through M5. |
| n4 | Non-null assertions: 409 in core and 362 in react, almost all bounded array reads under `noUncheckedIndexedAccess`. Type assertions (`as T`): 285 in core and 380 in react, mostly XML and DOM narrowing. | ➖ As in November. |

## Recommendations, ranked

Impact first, then effort and risk. P1 items are correctness, stability or CI hazards; the rest are P2.

| Rank | Item | What | Impact | Effort | Risk |
| ---: | --- | --- | --- | --- | --- |
| 1 | **PF5** (P1, M) | Narrow core imports from react; subpath entries in core; regenerate budgets; a CI check that `base` holds no parser. Pair with SIZE2 (m11), so the new budget is not at the mercy of lazy chunks' hashes | `base` −66 kB gzip (−51%); every format smaller to open; budget headroom for every other P1 | 1–2 days | Low: no behaviour change; the size check and browser tests cover it |
| 2 | M2 ✅ | Viewer stops joining indexed text without citations | CSV heap 1.2 GB → 251 MB; Excel 188 → 56 MB; no 400 ms task | Done | — |
| 3 | **RA3** (P1, S) | `onInfo` merges that change nothing do not re-render; `console.error` → `warn` | Removes the IMG-ROT class of update loops | Hours | Low |
| 4 | **PF8** (P1, S) | Cache the indexed text while citations are on | No 50 MB rebuild per scroll or click with citations on a big CSV or log | Hours | Low |
| 5 | **PF2** (P1, S-M) | One worker per parser group | CSV or JSON in a worker: 99 kB gzip of worker → a few kB | 1 day | Medium: worker URLs in consumer bundlers (keep the portable-URL check) |
| 6 | **PF3** (P1, S) | Word renderer asks for its parser by kind | `.docx` −13 kB gzip | Hours | Low |
| 7 | **XE1E** (P1, M) | Transform the parsed model, or re-parse in the worker | Row or column change on 100k rows 0.7 s → < 200 ms | Days | Medium |
| 8 | **PF6** (P2, S) | Load decryption only for protected files | `base` about −4 kB gzip after PF5 | Hours | Low |
| 9 | **PF7** (P2, S) | Markdown and notebooks load Shiki only for code blocks | −66 kB gzip for documents without code | Hours | Low |
| 10 | **RA4** (P2, S) | One worker-client helper | Four copies → one; fewer fallback bugs | Hours | Low |
| 11 | **RA5** (P2, L) | Split `SheetGrid` and `useCitationsState` into hooks | Smaller units, unit tests, fewer effect hazards | Days | Medium: no behaviour change, but wide |
| 12 | **RA6** (P2, M) | Decide the public core API before REL1 | A smaller API to keep stable after 1.0 | 1 day plus review | Low |
| 13 | **RA7** (P2, S) | Unused exports, `AnyEditSession`, `usePopover`, one ref shift | Tidiness | Hours | Low |

**PF4** (React or direct DOM and canvas for the heaviest views): the numbers do not support a rewrite.
- Scrolling holds 60 Hz in every format, with a p95 frame of 17 ms.
- The heavy costs are parsing (0.7 s for 100k rows, already in a worker) and copying the model across.
- Main-thread heap is the data itself.

Canvas would not change any of these. The next gains come from:
- PF2 (smaller workers);
- XE1E (no full re-parse);
- a packed cell store transferred instead of cloned, for large sheets and CSV, if first content must drop below a second.

WebAssembly is not indicated anywhere measured. PF4 can close as "no" with these numbers, and reopen if a profile shows React's own render or commit work above 16 ms in a view.

## Small fixes in this change

- M2: `viewer/citations.ts`, with `tests/visual/index-text.spec.ts` (fails without the fix in Chromium; passes in Chromium, Firefox and WebKit) and a changeset.
- m8: the dead `formulaToNumber` alias.
- Tools to re-run all of this:
  - `npm run audit:static` and `npm run audit:bundle`;
  - `npm run bench:efficiency` (new JSON benchmark file; probe shared with `npm run bench` in `benchmarks/probe.mjs`).
- The efficiency baseline and "How AnyPreview stays fast" in [benchmarks.md](benchmarks.md).

## Afterwards

- Largest files:
  - `XlsxRenderer.tsx` 1,699 lines;
  - `rtf/parse.ts` 1,489;
  - `docx/parse.ts` 1,118;
  - `edit/xlsx-structure.ts` 1,077;
  - `DocxRenderer.tsx` 906.

  25 files are over 500 lines.
- PF5 first: with `base` at its budget to the byte, every other change to the viewer waits on it. RA3 and PF8 follow, since they touch `base`.
- The docs-site pages (DOC1, DOC2) can use the tables above.
