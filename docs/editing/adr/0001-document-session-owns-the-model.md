# ADR-0001: A document session owns the model

## Status
Proposed

## Context
Renderers parse their own documents today (`useParsed` / `useWorkbook` inside the CSV, XLSX, DOCX,
PPTX and JSON renderers). For editing, the thing that is shown, undone and saved must be one
model. If each renderer keeps its own parsed copy, undo, dirty state and save can disagree with
the screen (Nutrient's `hasUnsavedChanges` drift is the public example).

## Decision
Add `EditSession` to `@anypreview/core/edit`: a framework-free object holding the original bytes,
the current immutable model, the operation history, the saved revision and listeners. Renderers
receive the model as a prop (refactor R2) and draw it; edit layers dispatch operations to the
session. The React controller exposes the session's state as `controller.editing`.

**Amendment (R2, December 2026):** renderers keep opening their documents, because the parse
settings are theirs (the CSV renderer re-reads with a delimiter the reader picks; the XLSX renderer
reads sheets as their tabs open). When editing turns on, the renderer hands the parsed model to a
new session through its `editor` handle, and from then on draws `session.model`; sheets read later
are added to the session's model as they arrive. The session still owns the model being edited;
only the moment it is created moves into the renderer.

## Alternatives Considered
- **Keep models in renderers; add an editor handle to each** — least refactoring, but every format
  reimplements history and dirty tracking, and the controller cannot reason about them uniformly.
- **A global store library (Redux, Zustand)** — adds a dependency and couples core to a state
  library; our needs are one object per document.
- **Mutable model with change events** — cheaper per edit, but undo, React rendering and
  worker hand-off all get harder; structural sharing gives most of the cost benefit.

## Consequences
- Positive: one source of truth; core-testable in Node; the same session can back a future
  non-React UI or run in a worker.
- Negative: each editable renderer must switch to drawing the session's model when editing; models
  must support cheap copy-on-write (overlay on the packed `CellStore`, per-paragraph copies for DOCX).

## Trade-offs
Some up-front refactoring in exchange for one consistent edit model across all formats.
