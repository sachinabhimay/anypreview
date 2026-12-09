---
id: X2B
title: "Excel tables: table-level dxfs (header/data/totals row and column formats) and an exact 'set on the cell' test"
status: todo
priority: P1
rank: 11
size: S
area: excel
depends: [X2]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-09
---

Known limits left by X2: (1) the parser ignores a table's own differential formats: headerRowDxfId, dataDxfId, totalsRowDxfId, the *BorderDxfId attributes, and tableColumn dataDxfId / headerRowDxfId / totalsRowDxfId. Excel lays these between the table style and the cell's own format. (2) 'Formatting set on the cell wins' is decided per font property by comparing with the workbook's default font. A cell explicitly given the default colour or weight (black, not bold) therefore still shows the table style's colour or weight. An exact test needs the cell xf's applyFont/fontId, compared against the Normal style's. Both are in packages/core/src/xlsx/tables.ts and packages/react/src/renderers/xlsx/tables.ts.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 11
