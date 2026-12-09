---
id: XE1K
title: "Excel: deleting all data rows of a table that keeps its total row (or whose next row is another table) is refused; match Excel"
status: todo
priority: P1
size: S
area: excel
created: 2026-12-09
updated: 2026-12-09
---

XE1C keeps one data row (the row under the header) when all of a table's data rows are deleted, but refuses two cases:
- the total row stays, so the only row left to become data would be the total row;
- the row under the header belongs to another table.

Why not done: what Excel does here is not documented, and the obvious fixes (turn totals off, or clear the total row into a data row) would change or lose the user's cells. Find out what Excel does (XE1H can check in LibreOffice), then match it. Spec: XL-25b.
