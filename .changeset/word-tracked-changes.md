---
"@anypreview/core": minor
"@anypreview/react": minor
---

Word tracked changes. `parseDocx(bytes, { revisions: true })` reads insertions, deletions, moves, formatting changes, paragraph marks and table rows with their author and date (`DocxDocument.revisions`), and `revisionView(doc, mode)` gives the document as Word's All Markup, Simple Markup, No Markup or Original shows it. The viewer has a markup selector, draws insertions, deletions, moves and change bars in a colour per author, and lays pages out for the mode. With `edit` on, changes can be accepted or rejected one at a time or all at once (undoable); saving rewrites only what holds them (`docx.resolveRevision` operations, `resolveRevisions` in `@anypreview/core/edit`). `extractText` takes `markup: 'final' | 'original' | 'all'` (default `final`).
