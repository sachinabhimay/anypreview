---
id: X6C
title: "Excel name box: name the selection, R x C while dragging, ODS named ranges"
status: todo
priority: P3
size: S
area: excel
depends: [X6]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-08
---

Left out of X6: (1) in editing mode, typing a new name into the name box with a selection defines it (written to workbook.xml definedNames, escaped); (2) Excel shows '4R x 2C' in the name box while a range is dragged; (3) ODS named ranges (table:named-expressions) are not read, so ODS workbooks have no defined names; (4) copy with a multi-range selection copies the last range only, where Excel refuses with 'This action won't work on multiple selections'.
