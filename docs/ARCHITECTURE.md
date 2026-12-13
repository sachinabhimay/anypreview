# Architecture

How a file becomes a page on screen, where each part lives, and what to touch to add a format or a feature. Editing has its own design notes in [editing/](editing/README.md).

## The path of a file

```
bytes ─► detect ─► pick a renderer ─► parse ─► model ─► draw ─► report back
         core      react/registry     core    core      react   onInfo()
```

1. **Detect** (`packages/core/src/detect`): the kind comes from the bytes first, then the MIME type and the name.
2. **Pick a renderer** (`packages/react/src/registry.ts`): a table of `RendererDefinition`s. Each one is its own chunk, downloaded when a matching file opens.
3. **Parse** (`packages/core/src/<format>`): a pure function from bytes to a model. No DOM, no React, so it runs on the main thread, in the parse worker and in Node.
4. **Draw** (`packages/react/src/renderers/<format>`): React components over the model.
5. **Report back**: the renderer tells the viewer what it knows (page count, outline, thumbnails, search text, pages for citations, the editing session) through `onInfo`. The toolbar, search, sidebar and citations only use those reports. They never ask which format is open.

## One model per family

Formats that show the same kind of document share a model, and the renderer only knows the model:

| Model | Read from | Drawn by |
| --- | --- | --- |
| `DocxDocument` | .docx, .doc, .odt, .rtf | `renderers/docx` |
| `Workbook` | .xlsx, .xls, .ods | `renderers/xlsx` |
| `Presentation` | .pptx, .ppt, .odp | `renderers/pptx` |

So a fix in a renderer fixes every format of the family, and a new format of a family needs a parser and nothing to draw it.

## Rules that keep it simple

- **`core` never imports from `react`**, and never touches the DOM.
- **Values from core come from `@anypreview/core/internal/<module>`** inside `packages/react` (lint enforces it), so a chunk carries only what it uses. Types can come from the package itself.
- **No import cycles and no copied blocks.** `npm run audit:static` lists both, and exports nothing uses.
- **Ask for what a renderer can do, not which one it is.** A difference between formats is a field on `RendererDefinition` or a report through `onInfo`, not an `if (id === …)` in the viewer. One is left: `controller.tsx` asks for the built-in PDF renderer before it opens a URL in pieces, because only pdf.js can read a file that way.
- **A component draws; hooks hold behaviour; plain functions decide.** Selection, windowing, joining paragraphs and the like are pure functions with unit tests. Hooks connect them to React, and the view puts the hooks together.
- **Callbacks that outlive a render read `useLatest(value)`** rather than each keeping a ref by hand.

## Where things are

`packages/react/src`:

| Part | Files |
| --- | --- |
| The viewer's state, one slice per concern | `controller.tsx`, `viewer/` (`commands`, `navigation`, `search`, `editing`, `output`, `citations/`) |
| Citations | `viewer/citations/`: `watch` (the document changed), `results` (resolve), `drawing` (highlights, regions, marks), `navigation` (go to, next, previous). The matching itself is in `citations/` |
| Parsing from React | `parse.ts` (`useParsed`), `useWorkbook.ts` (sheet by sheet), `parsers.ts` (the table the worker uses), `parser-loaders.ts` (the chunk each kind's parser is in) |
| Workers | `worker-client.ts`: one client for start-up, replies, and falling back to the main thread |
| Loading and error messages | `renderers/Message.tsx` |

Renderers, by what each file is for:

| Renderer | Opens the file | The view | Behaviour |
| --- | --- | --- | --- |
| Word | `DocxRenderer` | `DocxView`, `Page`, `blocks`, `CommentsMargin`, `ReviewBar`, `ChangeCard`, `ParagraphEditor` | `measure` and `paginate` (layout), `useParagraphEditing`, `useReview`, `useDocxReport`, `offscreen` |
| Excel | `XlsxRenderer` | `WorkbookView`, `SheetGrid`, `cell` | `geometry`, `windowing`, `selection`, `keyboard`, `resize`, `useCellEditing`, `useSheetCitations`, `search-index` |
| PowerPoint | `PptxRenderer` | `slide`, `Presenter` | `offscreen`, `citation-shapes` |
| PDF | `PdfRenderer` | `PdfDocumentView`, `PdfPage`, `SignatureDialog` | `usePdfPages`, `usePdfEditing`, `destinations`, `drawing` |

## Adding a format

**To a family that exists** (say, a new kind of text document):

1. `core/src/detect`: recognise it, and add the kind to `DocKind` in `core/src/types.ts`.
2. `core/src/<format>/parse.ts`: bytes to the family's model. Put what the parser cannot show in `unsupported`; throw an `Error` with a readable message when the file cannot be read.
3. `react/src/parsers/<format>-parsers.ts`: the parser under its kind. Add it to `PARSERS` in `parsers.ts` and to `GROUP_OF` in `parser-loaders.ts`. The compiler reports a kind that is missing from the second. A spreadsheet also needs an opener (`OPENERS`), so the viewer can read it one sheet at a time.
4. `react/src/registry.ts`: add the kind to the family's renderer, and to the kinds that renderer passes to `parserKind`.
5. `core/src/extract/index.ts`: a case in `extractText`, and the kind in `CORE_TEXT_KINDS`.
6. If the parser is a chunk of its own, it is fetched alongside the renderer (`prefetchParser`); name it in `FORMAT_PARSERS` in `scripts/bundle-size/check.mjs` and run `npm run size:update`.

**A new kind of view**: the same, plus a renderer: a default-exported component taking `RendererProps`, with its line in `registry.ts`. Start from `renderers/CsvRenderer.tsx`, which is the smallest one that uses a parser.

**Tests**: a unit test for the parser, sample files in the corpus, and a browser test of what is drawn.

## Adding a feature

- **To one format**: a hook or a pure module next to the renderer, joined in its view.
- **To the viewer** (works for every format): a slice in `viewer/`, fed by a new optional field in `RendererInfo`. Renderers that do not report it are unaffected.
- **Loaded only when needed**: `import()` it where it is first used, as the citation layers and the editing code are.
