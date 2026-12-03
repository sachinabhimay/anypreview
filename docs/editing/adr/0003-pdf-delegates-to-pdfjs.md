# ADR-0003: PDF editing delegates to pdf.js

## Status
Proposed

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

**Amendment (E1a, December 2026):** pdf.js has no undo history for form fields (only its
annotation editors have one), so form filling uses the session's own history: `renderers/pdf/forms.ts`
records what pdf.js stores in `annotationStorage` before and after each change the reader makes
(as an opaque `pdf.field` operation), writes the model back into the storage on undo and redo,
and redraws the page. Saving still uses `saveDocument()`. Delegating history to pdf.js remains the
plan for the annotation tools (E1b).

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
