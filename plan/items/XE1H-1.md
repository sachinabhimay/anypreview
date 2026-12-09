---
id: XE1H-1
title: "Excel: inserting a row at a table's totals row does not extend the table's AutoFilter (Excel repairs the file)"
status: done
priority: P1
size: S
area: excel
depends: [XE1]
spec: docs/specs/excel.spec.md
pr: 63
created: 2026-12-09
updated: 2026-12-09
---

Found by XE1H (tests/xlsx-verify). Inserting a row at a table's totals row grows the table ref (B4:F10 → B4:F11) but leaves the table's <autoFilter ref> at B4:F9; it should become B4:F10, the data area. Excel rebuilds tables whose AutoFilter does not match. Reproduce: demo-tables, s0-insert-row-9x1 and s0-insert-row-47x1. The fix is in shiftTable (packages/core/src/edit/xlsx-structure.ts), which the excel-structure session owns for XE1G/XE1C, so it was left to that code. Remove the matching entry from tests/xlsx-verify/known-issues.ts when it is fixed.

## Log

- 2026-12-09: Fixed in #63: shiftTable writes the table's AutoFilter from the table (header and data rows), so inserting at the totals row grows it; unit test in edit-xlsx-structure.test.ts
- 2026-12-09: done (#63)
