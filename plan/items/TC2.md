---
id: TC2
title: "Tests: Excel editing and data correctness (folds in T1B)"
status: todo
priority: P1
size: M
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

Folds in T1B (complex sheets, more formula edits, multi-sheet saves, 150+ behaviour tests). Each saved file is re-parsed with parseXlsx and, where it changes structure, passes the xlsx-verify package checks.

- Paste a block (TSV and HTML from the clipboard) into the XLSX grid from the active cell; one value fills a selection; copy and cut a range in Editing mode; undo restores it.
- Formulas: a cross-sheet reference updates when the other sheet is edited; a chain A1→B1→C1 recalculates; errors #DIV/0!, #NAME?, #VALUE! show and save as formulas; a circular reference shows its marker and does not hang.
- Typing into formatted cells: a date into a date cell, 12% into a percent cell, a currency amount, text into a number cell; the saved cell type and style are right.
- Edits in a merged cell, a hidden row (via the name box), a filtered table; edits on two sheets then one save patches both.
- Complex sheets (T1B): many styles, merges across frozen edges, conditional formats with overflow, data bars and icon sets drawn (DOM), hidden rows and columns.
- Drafts: row/column inserts and deletes come back from a draft and save the same as live edits.
- Chart sheets and charts in sheets: the chart's title and series are drawn (DOM/SVG), and survive a cell edit and save.
- ODS: Editing is not offered and the reason is shown.
