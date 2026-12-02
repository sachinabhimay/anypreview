# Editing ADRs

Architecture decisions for editing. Status values: Proposed, Accepted, Superseded by ADR-NNNN.
Change a decision with a new ADR that supersedes the old one; do not rewrite accepted ADRs.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-document-session-owns-the-model.md) | A framework-free `EditSession` owns the model; renderers only draw it | Proposed |
| [0002](0002-operations-and-history.md) | Edits are serialisable operations with inverses; history is an op log | Proposed |
| [0003](0003-pdf-delegates-to-pdfjs.md) | PDF editing delegates to pdf.js behind one bridge module | Proposed |
| [0004](0004-patch-not-rewrite.md) | Writers patch the original bytes; a ZIP patcher copies untouched entries raw | Proposed |
| [0005](0005-pluggable-draft-store.md) | Drafts go through an optional, app-supplied `DraftStore` | Proposed |
| [0006](0006-saving-and-autosave.md) | Saving is host-owned (`onSave`); autosave and save status in the library | Proposed |
| [0007](0007-packaging-subpath-entries.md) | Editing ships as subpath entries and lazy chunks, not a new package | Proposed |
| [0008](0008-modes-tools-and-commands.md) | Explicit modes, one-shot tools, and a command registry for keys and toolbar | Proposed |
