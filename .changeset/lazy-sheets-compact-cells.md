---
"@anypreview/core": minor
"@anypreview/react": minor
---

Spreadsheets open faster and use less memory.

- Large workbooks open on their first sheet; other sheets are read in the parse worker when their tab is first opened. New `openXlsx(bytes)` returns a reader that reads one sheet at a time; sheets not read yet have `pending: true`.
- **Breaking (core):** `Sheet.cells` is now a packed `CellStore` instead of a `Map` of `Map`s. Read cells with `cellAt(sheet.cells, row, col)`, `textAt(...)` or `allCells(...)`. A 100,000-row sheet copies from the worker in 28 ms instead of 148 ms, and the page heap after opening it is 41 MB instead of 96 MB.
- Office files are unzipped part by part, on demand, instead of all at once.
