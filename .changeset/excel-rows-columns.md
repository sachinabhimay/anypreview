---
"@anypreview/core": minor
"@anypreview/react": minor
---

Excel editing: insert, delete, hide and unhide rows and columns.

- `@anypreview/react`: in Editing mode, the row and column headers have a menu (right-click, Shift+F10 or the Menu key) to insert above/below or left/right, delete, hide and unhide; Ctrl/⌘+Shift+= inserts and Ctrl/⌘+− deletes. Each change is one undo step, and changes Excel refuses show its reason.
- `@anypreview/core`: the XLSX driver takes `xlsx.insert`, `xlsx.delete`, `xlsx.hide` and `xlsx.unhide` operations. Every reference moves as in Excel (formulas on every sheet, defined names and print areas, merges, conditional formatting and data validation, hyperlinks, tables and AutoFilter, notes, threaded comments, drawings, charts and pivot sources); references to deleted cells become `#REF!`. Only the affected parts are rewritten on save. `openXlsxForEditing(...).viewBytes(model)` gives the restructured file to show.
