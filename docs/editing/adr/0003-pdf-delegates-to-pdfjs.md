# ADR-0003: PDF editing delegates to pdf.js

## Status
Accepted (spike done, E1a and E1b built)

## Context
pdf.js 6.5 (already a pinned dependency) provides form storage (`annotationStorage`), annotation
editors (free text, highlight, ink, stamp, signature, comment) with their own undo manager, and
`saveDocument()` writing incremental updates. Its editor manager is semi-internal (a 17-argument
constructor) and changes between majors. Our PDF renderer draws pages itself and does not render
the annotation layer yet.

## Decision
The PDF driver uses `history: 'driver'`: the session forwards undo/redo to pdf.js and mirrors
`canUndo`, `canRedo` and `dirty` from its events; pdf.js changes appear as opaque `pdf.annotation`
ops for `onChange`. All pdf.js editor imports live in one `PdfEditorBridge` module. A one-day spike
picks between wiring `AnnotationEditorUIManager` into our renderer and using pdf.js's `PDFViewer`
in edit mode; the result is recorded by amending this ADR. Saving uses `saveDocument()`;
"Export flattened" is a separate action.

**Spike outcome and amendment (E1b, December 2026):** pdf.js's editors work in our own page
renderer (option A); `PDFViewer` (option B) would bring a second page renderer and its 320 kB viewer
bundle, and lose our windowing, search and printing. Everything needed is a public export of
`pdfjs-dist` (`AnnotationEditorUIManager`, `AnnotationEditorLayer`, `DrawLayer`). The stand-ins for
pdf.js's viewer are small (`renderers/pdf/editors.ts`): the "viewer" is our container element, an
event bus with `on`/`off`/`dispatch`, labels for the editors' controls (pdf.js leaves them as
`data-l10n-id`), and the editors' stylesheet, generated from pdf.js's CSS by
`scripts/build-pdf-editor-css.mjs` and adopted only while editing.

**One history:** pdf.js's own. Annotation editors add their commands to it, and form changes are
added as commands too (`addCommands`, grouped per field), so undo goes back through both in order.
The session (`renderers/pdf/editing.ts`) wraps the manager's public `addCommands`, `undo` and
`redo` to mirror the history's position, which gives an exact unsaved state. This replaces the E1a
approach (forms on the session's own history). Drafts keep form values; annotations are not in
drafts yet. Ink drawings take two undo steps (the stroke, then the finished drawing), as in pdf.js.

## Alternatives Considered
- **Our own PDF writer and annotation model** — full control; months of work and a second PDF
  engine to secure.
- **pdf-lib for writing** — mature but without a release since 2021 (fails our dependency policy) and
  would duplicate pdf.js's model.
- **Commercial SDKs** — not MIT, not client-side-only friendly.

## Consequences
- Positive: forms and annotations at a fraction of the cost; incremental saves keep signatures in
  the original bytes valid.
- Negative: PDF history cannot be replayed from our ops; upgrades need care (pinned version,
  per-tool browser tests).

## Trade-offs
We accept a dependency on semi-internal pdf.js APIs, contained in one module, instead of building
a PDF editor.
