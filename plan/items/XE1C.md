---
id: XE1C
title: "Excel: table edge cases when deleting rows/columns (whole table, total row, structured refs to deleted columns become #REF!)"
status: todo
priority: P2
size: M
area: excel
depends: [XE1]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-08
---

XE1 refuses these with a message: deleting all rows/columns of a table (Excel removes the table part), deleting the total row (Excel turns totals off), leaving a table with no data rows. Structured references (`Table1[Qty]`) to a deleted table column are not turned into `#REF!` yet.
