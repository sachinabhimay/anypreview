# Editing

Opt-in editing with lossless saving for PDF, CSV/TSV, XLSX and DOCX. Status: proposal (December
2026); nothing is built yet.

| Document | What it covers |
| --- | --- |
| [architecture.md](architecture.md) | Requirements, storage layers, components, session API, save flow, refactors, failure modes, security, testing |
| [ux.md](ux.md) | Modes, toolbar, keys and behaviour per format, copy, what we do not copy |
| [plan.md](plan.md) | Refactor and editing phases, sizes, order, definition of done, risks, open decisions |
| [adr/](adr/) | Architecture decision records |

In short: a framework-free `EditSession` owns each open document's model and an operation log
(undo, dirty state, drafts). Format drivers apply operations and patch the original file on save,
so untouched content stays byte-identical. PDF delegates to pdf.js. Storage beyond memory belongs
to the host app: `onSave` for the file, and an optional `DraftStore` for crash recovery.
