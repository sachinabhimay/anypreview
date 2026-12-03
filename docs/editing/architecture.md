# Editing: architecture

Status: proposal (December 2026). Nothing here is built yet. Decisions are recorded as ADRs in
[`adr/`](adr/); the UX is specified in [`ux.md`](ux.md) and the delivery order in [`plan.md`](plan.md).

## 1. Requirements

### Functional

| ID | Requirement |
| --- | --- |
| F1 | Editing is opt-in per viewer (`edit` option). Without it, behaviour, bundle and API are unchanged. |
| F2 | PDF: fill AcroForm fields; add, change and delete highlight, free text, ink, stamp/image, signature and comment annotations. |
| F3 | CSV/TSV: edit cells, add and delete rows and columns, paste blocks. |
| F4 | XLSX: edit cell values and formulas; clear cells. |
| F5 | DOCX: edit text in paragraphs, basic run formatting, optionally as tracked changes. |
| F6 | Undo and redo for every edit, per document, across tools. |
| F7 | Save to the same format (`save()` → bytes, `onSave` callback, or download). |
| F8 | Know whether there are unsaved changes; warn before they are lost (app decides how). |
| F9 | Optional autosave (`'off'` default, `'debounced'`, `'immediate'`): hand bytes to the app. |
| F10 | Optional draft recovery: unsaved edits survive a reload or crash when the app enables a draft store. |
| F11 | A headless API for all of the above, and a default UI built on it. |
| F12 | Edits are observable as serialisable operations (`onChange`). |

### Non-functional

| ID | Requirement | Target |
| --- | --- | --- |
| N1 | Lossless | Saving without edits returns the original bytes. Untouched parts and nodes are byte-identical. |
| N2 | Cost for viewer-only apps | Only the editing wiring and toolbar items in the main chunk (budget 3 kB gzip; used: E0 2.2 kB, E5 0.8 kB, E1b tools 0.5 kB, so 0.5 kB over: the editing toolbar items should move to a lazy chunk); sessions, drivers, writers and edit layers in `@anypreview/core/edit` and lazy chunks. |
| N3 | Responsiveness | Typing and cell commits ≤ 50 ms on the main thread for the large-file samples; long work (DOCX reflow, XLSX serialisation of big sheets) in workers. |
| N4 | Scale | Editing keeps windowing: 1 M-row CSV, 100 k-row XLSX, 500-page PDF. |
| N5 | Accessibility | WCAG 2.2 AA in edit mode; every tool usable by keyboard; ARIA grid editing pattern for tables. |
| N6 | Security | No network access while editing; ZIP-bomb limits apply; PDF JavaScript never runs; links through `safeHref`; drafts hold document content, so they are off by default. |
| N7 | Privacy | Nothing is stored or sent unless the app configures it (no implicit IndexedDB or localStorage). |
| N8 | Maintainability | One edit model for all formats; format code isolated behind a driver interface; pure writers tested in Node; pdf.js internals touched in one module only. |
| N9 | Compatibility | Saved files open without repair in Microsoft Office, LibreOffice and Acrobat; PDFs pass `qpdf --check`. |
| N10 | Stability of API | Additive changes only to existing public types; new APIs marked experimental until 1.0 of editing. |

### Constraints

- Client-side only, MIT licence, no new dependencies with deprecated or non-permissive licences.
- PDF editing uses pdf.js (pinned 6.5.438) rather than a second PDF engine.
- React 19 package; core stays framework-free and DOM-free.

## 2. Do we need a storage layer?

Yes, but three small layers with clear owners, not a database:

| Layer | What it holds | Owner | Required |
| --- | --- | --- | --- |
| **L1. Session** (memory) | Original bytes, current model, operation history (undo/redo), dirty flag, revision | Library (`EditSession` in core) | Always, when editing |
| **L2. Drafts** (browser storage) | Pending operations since the last save, keyed by document fingerprint | App opts in with a `DraftStore`; library ships memory and IndexedDB adapters | Optional |
| **L3. Persistence** (the real file) | Saved bytes in the original format | App (`onSave`, autosave); library falls back to a download | Always for saving |

The library never talks to a server and never writes browser storage on its own (N7). Apps that
already persist elsewhere (their own backend, OPFS, a CRDT) plug in at L2 or L3 through
interfaces; see [ADR-0005](adr/0005-pluggable-draft-store.md) and
[ADR-0006](adr/0006-saving-and-autosave.md).

## 3. Architecture

### Components

```mermaid
graph TD
  subgraph App
    Host["Host app"]
    Store[("DraftStore\n(optional)")]
  end

  subgraph React["@anypreview/react"]
    DV["DocViewer / useDocViewer\n(controller)"]
    UE["useEditing\n(edit slice of controller)"]
    TB["Toolbar + edit tools\n(command registry)"]
    R["Renderer\n(view of the model)"]
    EL["Edit layer per format\n(lazy chunk)"]
    PDFE["PdfEditorBridge\n(only module touching pdf.js editor APIs)"]
  end

  subgraph Core["@anypreview/core"]
    S["EditSession\n(model, history, dirty, revision)"]
    D["FormatDriver\n(csv | xlsx | docx | pdf)"]
    W["Writers\nwriteCsv / patchXlsx / patchDocx"]
    Z["ZipPatcher\n(copies untouched entries raw)"]
    P["Parsers (existing)"]
  end

  Host -- "edit, onSave, draftStore" --> DV
  DV --> UE
  UE --> S
  TB --> UE
  R -- "reads model" --> S
  EL -- "dispatch(op)" --> S
  S --> D
  D --> P
  D --> W
  W --> Z
  EL --> PDFE
  D -. "pdf driver delegates" .-> PDFE
  S -- "pending ops" --> Store
  UE -- "bytes" --> Host
```

### Core: `EditSession` and drivers (`@anypreview/core/edit`)

The session is framework-free so it can be tested in Node, run in a worker later, and reused by a
non-React UI ([ADR-0001](adr/0001-document-session-owns-the-model.md)).

```ts
interface EditSession<M, Op extends BaseOp> {
  readonly model: M;              // immutable snapshot; a new object after every change
  readonly revision: number;      // +1 per applied op, undo or redo
  readonly dirty: boolean;        // revision differs from the last saved revision
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  dispatch(op: Op | Op[]): void;  // an array is one undo step
  undo(): void;
  redo(): void;
  save(): Promise<Uint8Array>;    // driver serialises; marks saved revision
  discard(): void;                // back to the original model
  pending(): Op[];                // ops since the last save (drafts)
  restore(ops: Op[]): void;       // replay a draft
  subscribe(listener: (e: SessionEvent<Op>) => void): () => void;
}

interface FormatDriver<M, Op extends BaseOp> {
  format: 'csv' | 'xlsx' | 'docx' | 'pdf';
  open(bytes: Uint8Array): Promise<M> | M;
  apply(model: M, op: Op): { model: M; inverse: Op };   // pure
  serialize(original: Uint8Array, model: M, ops: readonly Op[]): Promise<Uint8Array>;
  history?: 'session' | 'driver';                       // pdf: 'driver' (pdf.js keeps its own)
}

interface BaseOp { type: string; id: string; at: number; author?: string }
```

- **Operations** are plain JSON ([ADR-0002](adr/0002-operations-and-history.md)): `csv.setCell`,
  `csv.insertRows`, `xlsx.setCell`, `xlsx.clearRange`, `docx.replaceText`, `docx.setRunFormat`,
  `pdf.annotation` (opaque, see below). `apply` returns the inverse, so undo is just applying it.
  Edits to the same target less than 500 ms apart are grouped into one history entry; history keeps
  100 entries by default (`edit.historyLimit`). The dirty flag is derived from the history (current
  revision ≠ saved revision), never tracked separately, so undoing back to the saved state is clean.
- **Models** are immutable at the edges, with structural sharing inside (only the touched row,
  sheet block or paragraph is copied). The existing packed `CellStore` gets a copy-on-write
  overlay: edited cells live in a small `Map`, the packed arrays stay shared.
- **Serialisation** is patching, never rewriting from the model
  ([ADR-0004](adr/0004-patch-not-rewrite.md)): the writer gets the original bytes plus the ops (or
  the set of touched targets) and replaces only those spans.

### PDF: delegate to pdf.js ([ADR-0003](adr/0003-pdf-delegates-to-pdfjs.md))

pdf.js already owns form values (`annotationStorage`), annotation editors and their undo history
(`AnnotationEditorUIManager`), and writes incremental updates (`saveDocument()`). The PDF driver
does not duplicate any of that:

- `history: 'driver'`: the session forwards `undo`/`redo` to pdf.js and mirrors `canUndo`,
  `canRedo` and `dirty` from pdf.js events, so the controller API is the same for every format.
- Each pdf.js change is reported as an opaque `pdf.annotation` op (`{ editorId, kind }`) for
  `onChange`; it is informative, not replayable.
- Drafts for PDF store `annotationStorage.serializable` (values and editor data), restored on open.
- `PdfEditorBridge` is the only module importing pdf.js editor classes. A browser test per tool
  pins its behaviour, so a pdf.js upgrade breaks one place, loudly.

### React: the edit slice of the controller

```ts
interface DocViewerController {
  // …existing members…
  can: { …; edit: boolean };
  editing?: EditingState;   // present only when `edit` is on and the format supports it
}

interface EditingState {
  mode: 'view' | 'edit' | 'suggest';     // explicit; 'suggest' = DOCX tracked changes (ux.md §2)
  setMode(mode: 'view' | 'edit' | 'suggest'): void;
  tool: ToolId; tools: ToolId[]; setTool(tool: ToolId, opts?: { sticky?: boolean }): void;
  toolOptions: ToolOptions; setToolOptions(o: Partial<ToolOptions>): void; // colour, width, font size
  dirty: boolean; canUndo: boolean; canRedo: boolean; undo(): void; redo(): void;
  save(): Promise<Uint8Array>; discard(): void;
  exportFlattened?(): Promise<Uint8Array>; // PDF: annotations burned in; labelled "Export"
  exportChanges(): BaseOp[]; applyChanges(ops: BaseOp[]): void; // the JSON operation log
  saveStatus: SaveStatus;                // see ADR-0006
  draft?: { available: boolean; restore(): void; dismiss(): void };
}
```

Renderers open the document as today and, when editing turns on, hand the parsed model to the
session and draw the session's model from then on ([R2](#5-refactors)). An edit layer per format (lazy) handles input and dispatches ops; the renderer
redraws from the new model, so what is shown is what will be saved.

### Save flow

```mermaid
sequenceDiagram
  actor U as User
  participant T as Toolbar / shortcut
  participant C as Controller (useEditing)
  participant S as EditSession
  participant D as Driver + writer
  participant A as App (onSave)
  participant DS as DraftStore

  U->>T: Ctrl/Cmd+S
  T->>C: save()
  C->>C: saveStatus = saving
  C->>S: save()
  S->>D: serialize(original, model, ops)
  D-->>S: bytes (patched)
  S-->>C: bytes, savedRevision = revision
  C->>A: onSave(bytes, info)
  alt onSave resolves
    A-->>C: ok
    C->>C: saveStatus = saved
    C->>DS: delete(draftKey)
  else onSave rejects
    A-->>C: error
    C->>C: saveStatus = error (keeps dirty, draft kept)
  end
  Note over C,A: Without onSave, save() downloads the file instead.
```

### Save status

```mermaid
stateDiagram-v2
  [*] --> clean
  clean --> unsaved: edit
  unsaved --> saving: save() / autosave timer
  saving --> saved: onSave resolved, no edits meanwhile
  saving --> unsaved: onSave resolved, edits meanwhile
  saving --> error: onSave rejected
  error --> saving: retry
  saved --> unsaved: edit
  unsaved --> clean: undo back to saved revision
```

`clean` and `saved` both mean "nothing to lose"; the UI only says "Saved" after a save happened.

### Workers and large files

- CSV and XLSX models already come from the parse worker. Editing works on the main-thread model
  (edits are small); serialisation of large sheets runs in the parse worker
  (`serialize` is pure and transferable: original bytes + ops in, bytes out).
- DOCX reflow after an edit runs pagination in a worker (the remaining Phase 3 item); only the
  edited section is re-measured.
- Windowing is unchanged: the edit layer works on the cells and paragraphs that are mounted, and
  keyboard moves to unmounted cells scroll them in first (as search does today).

## 4. Packaging ([ADR-0007](adr/0007-packaging-subpath-entries.md))

- `@anypreview/core/edit`: session, drivers, writers, ZIP patcher. Not imported by the viewer
  entry, so tree-shaken away for viewer-only apps.
- `@anypreview/react`: `edit` option and `editing` slice on the controller (types and a few hundred
  bytes of wiring); the edit layers, tool UI and pdf.js editor bridge are lazy chunks loaded only
  when `edit` is on.
- `@anypreview/react/drafts-indexeddb`: the IndexedDB `DraftStore`, separate so no app gets
  storage code it did not ask for.

## 5. Refactors

Done before or with E0, each as its own small PR with tests, no behaviour change for viewers.

| ID | Refactor | Why | Size |
| --- | --- | --- | --- |
| R1 | **Typed renderer capabilities.** Replace `RendererInfo`'s `[key: string]: unknown` with explicit fields; add `editor?: EditorHandle`. | The bag hides contracts; editing adds the largest one. | S |
| R2 | **Hand-over of the model.** Renderers keep parsing (their parse settings are theirs: CSV delimiter, XLSX sheets read on demand); when editing turns on they create the session from the parsed model and draw `session.model` (ADR-0001 amendment). Done inside E0/E2, not as a separate refactor. | The session must own the model the renderer draws. | — |
| R3 | **Split `controller.tsx` (775 lines)** into hooks composed by `useDocViewer`: `useView` (zoom, rotation, fit), `useSearchState`, `useSidebarState`, `useOutput` (print, download), `useKeyboard`, and later `useEditing`. | Room for the edit slice without growing one file; each part testable. | M |
| R4 | **Command registry and keyboard map.** Commands have ids, labels, shortcuts and `enabled`; the toolbar and `onKeyDown` read from it. Shortcut scopes: viewer, grid, text input, tool. | Edit shortcuts (Ctrl+Z, Ctrl+S, F2, Delete) must not fight viewer and grid keys; also makes the toolbar configurable. | M |
| R5 | **Configurable toolbar.** `toolbar` accepts an item list (built-ins by id, separators, custom items); the edit tools are items. | The default edit UI and app-specific UIs share one mechanism. | S |
| R6 | **PDF annotation layer.** Draw pdf.js `AnnotationLayer` on each page (links, form widgets), keeping windowing. | Prerequisite for forms; makes PDF links clickable for viewers too. | M |
| R7 | **Raw ZIP entry access.** `zip/archive.ts` exposes each entry's raw compressed bytes and header data; add `zip/patch.ts` that writes a new archive copying untouched entries without recompressing. | Byte-identical untouched parts, fast saves. | S |
| R8 | **CSV source spans.** The CSV parser records each row's byte span, delimiter, quoting, line ending and BOM. | Lossless CSV save rewrites only edited rows. | S |

## 6. Failure modes

| Failure | Handling |
| --- | --- |
| Writer throws (unexpected XML) | `save()` rejects with a typed `SaveError`; status `error`; session and draft kept; "Download original" stays available. |
| `onSave` rejects (network) | Status `error` with retry; edits and draft kept; autosave backs off (2 s, 4 s … 60 s). |
| Draft from another version of the file | Draft key includes the core fingerprint of the original bytes; mismatches are ignored and removed. |
| Draft ops fail to replay (library upgrade) | Drafts carry a schema version; replay stops at the first failing op and offers the partial result or discard. |
| Tab closed with unsaved edits | `editing.dirty` is exposed; `DocViewer` adds a `beforeunload` guard only when `edit.confirmLeave` is on (apps with routers handle this themselves). |
| pdf.js editor API changed on upgrade | Bridge isolated (ADR-0003); per-tool browser tests fail in CI before release. |
| Huge paste (100 k cells) | One op with a compact payload; applied in a worker for big sheets; a single undo step. |
| Formula edits with stale cached values | XLSX writer drops `calcChain.xml` and sets `fullCalcOnLoad`. |

## 7. Security and privacy

- Edit chunks add no network calls. Images for stamps come from a file picker or paste, are
  decoded locally and size-limited.
- Drafts contain document content: off unless the app passes a `DraftStore`; the IndexedDB adapter
  namespaces its database by app-supplied key and clears drafts after save or discard.
- Typed links in annotations go through `safeHref`; DOCX/XLSX writers escape text with the same
  XML escaping as tests prove round-trip safe; no raw HTML is ever written into OOXML.
- Saved PDFs keep the original file's JavaScript actions untouched; they are never executed.

## 8. Testing

- **Core (Node, Vitest):** driver `apply`/inverse property tests (apply then inverse = original);
  writers: no-op round trip byte-identical for every editable corpus file; each op type on fixtures;
  untouched ZIP entries byte-identical.
- **Outside check (CI, Docker):** saved XLSX/DOCX opened by headless LibreOffice without repair;
  saved PDFs through `qpdf --check`.
- **Browser (Playwright, three engines):** each tool by mouse and keyboard, undo/redo, save,
  autosave status, draft restore after reload; axe in edit mode; visual snapshots of the edit UI in
  light, dark and RTL.
- **Performance budgets:** cell commit and keystroke latency measured on the large samples in CI.
