---
id: XE1J
title: "Excel: deleting rows/columns holding a whole PivotTable, or all of its source, removes it as Excel does (refused today)"
status: todo
priority: P1
size: M
area: excel
created: 2026-12-09
updated: 2026-12-09
---

XE1G refuses these instead of guessing (`shiftPivotTable` and the `worksheetSource` check in `packages/core/src/edit/xlsx-structure.ts`):
- deleting rows or columns that hold a whole PivotTable (Excel removes it);
- deleting all of a PivotTable's source data (Excel keeps the cache and shows the source as `#REF!`).

Why not done: removing a PivotTable means removing its part, its relationship and content type, and maybe its cache. A cache with no table, or a `worksheetSource ref="#REF!"`, may make Excel repair the file, and neither can be checked without Excel or LibreOffice (XE1H). Do it once XE1H's LibreOffice check can open the result. Spec: XL-25a.
